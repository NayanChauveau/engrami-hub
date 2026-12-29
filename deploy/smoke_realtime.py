#!/usr/bin/env python3
"""The realtime server (deploy.realtime) checked for real: the attacks a client could try.

Kit file (byte-identical in every site), standard library only, plus the openssl command for the
ES256 keys and signatures. deploy/smoke.py runs it against the `realtime` service of the disposable
stack when site.config.json sets deploy.realtime; `python3 deploy/smoke_realtime.py` runs it alone
against a throwaway Centrifugo container (the image of docker-compose.prod.yml), as the kit's tests
do (tests/test_realtime.py).

What must hold (src/modules/realtime/README.md):
- a connection needs a token signed by the site's key: none, another key, `alg: none`, a changed
  `sub` or an expired token are refused;
- a connection listens to its own personal channel only, which the token names: subscribing to
  another one, publishing, reading the history or the presence are refused;
- publishing goes through the HTTP API with its key, on the internal port only: without the key it
  is refused, and the public port has no API;
- a publication reaches the personal channel's connection, and a second one with the same
  idempotency key does not.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
# The namespace of every account's personal channel: `personal:#<account id>` (user-limited: only
# that account's token may name it). Same name in src/modules/realtime/channel.ts.
NAMESPACE = 'personal'
PUBLIC_PORT = 8000
INTERNAL_PORT = 9000
SUMMARY = ('Serveur temps réel vérifié : jeton signé exigé (absent, autre clé, alg none, sub changé, expiré : refusés), '
           'canal personnel seul (abonnement, publication, historique, présence : refusés), API interne avec clé, '
           'publication reçue une seule fois.')


def channel(account):
    return f'{NAMESPACE}:#{account}'


# --- ES256 with openssl ---------------------------------------------------------------------------

def generate_keys(directory):
    """(private PEM path, base64 of the public PEM): a P-256 key pair in `directory`."""
    private = Path(directory) / 'realtime-private.pem'
    subprocess.run(['openssl', 'genpkey', '-algorithm', 'EC', '-pkeyopt', 'ec_paramgen_curve:P-256', '-out', str(private)],
                   check=True, capture_output=True)
    public = subprocess.run(['openssl', 'pkey', '-in', str(private), '-pubout'], check=True, capture_output=True).stdout
    return private, base64.b64encode(public).decode()


def b64url(data):
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode()


def der_to_raw(signature):
    """An ECDSA DER signature (SEQUENCE of two INTEGERs) as JOSE's r || s, 32 bytes each."""
    assert signature[0] == 0x30
    index = 2 if signature[1] < 0x80 else 2 + (signature[1] & 0x7F)
    parts = []
    for _ in range(2):
        assert signature[index] == 0x02
        length = signature[index + 1]
        value = signature[index + 2:index + 2 + length]
        parts.append(value.lstrip(b'\0').rjust(32, b'\0'))
        index += 2 + length
    return b''.join(parts)


def sign(private, claims, header=None):
    """A JWT of `claims`, ES256 with the PEM key at `private`."""
    header = header or {'alg': 'ES256', 'typ': 'JWT'}
    head = b64url(json.dumps(header, separators=(',', ':')).encode())
    body = b64url(json.dumps(claims, separators=(',', ':')).encode())
    signed = f'{head}.{body}'.encode()
    der = subprocess.run(['openssl', 'dgst', '-sha256', '-sign', str(private)], input=signed, check=True, capture_output=True).stdout
    return f'{head}.{body}.{b64url(der_to_raw(der))}'


def connection_claims(account, seconds=600):
    return {'sub': account, 'exp': int(time.time()) + seconds}


# --- A minimal WebSocket client (RFC 6455), JSON protocol of Centrifugo ---------------------------

class Closed(Exception):
    """The server closed the connection (code, reason)."""


class Client:
    def __init__(self, url, origin=None, timeout=5):
        parsed = urllib.parse.urlparse(url)
        self.sock = socket.create_connection((parsed.hostname, parsed.port or 80), timeout=timeout)
        key = base64.b64encode(secrets.token_bytes(16)).decode()
        lines = [f'GET {parsed.path or "/"} HTTP/1.1', f'Host: {parsed.netloc}', 'Upgrade: websocket', 'Connection: Upgrade',
                 f'Sec-WebSocket-Key: {key}', 'Sec-WebSocket-Version: 13', *([f'Origin: {origin}'] if origin else []), '', '']
        self.sock.sendall('\r\n'.join(lines).encode())
        response = b''
        while b'\r\n\r\n' not in response:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise Closed(0, 'handshake')
            response += chunk
        head, _, self.buffer = response.partition(b'\r\n\r\n')
        self.status = int(head.split(b' ', 2)[1])
        if self.status != 101:
            raise Closed(self.status, 'handshake')
        accept = base64.b64encode(hashlib.sha1((key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest())
        assert accept in head, 'Sec-WebSocket-Accept attendu'
        self.next_id = 0
        self.pending = []

    def _read(self, size):
        while len(self.buffer) < size:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise Closed(0, 'eof')
            self.buffer += chunk
        data, self.buffer = self.buffer[:size], self.buffer[size:]
        return data

    def _frame(self):
        first, second = self._read(2)
        opcode, length = first & 0x0F, second & 0x7F
        if length == 126:
            length = int.from_bytes(self._read(2), 'big')
        elif length == 127:
            length = int.from_bytes(self._read(8), 'big')
        payload = self._read(length)
        return opcode, payload

    def _send(self, opcode, payload):
        mask = secrets.token_bytes(4)
        length = len(payload)
        header = bytes([0x80 | opcode])
        if length < 126:
            header += bytes([0x80 | length])
        elif length < 65536:
            header += bytes([0x80 | 126]) + length.to_bytes(2, 'big')
        else:
            header += bytes([0x80 | 127]) + length.to_bytes(8, 'big')
        self.sock.sendall(header + mask + bytes(byte ^ mask[i % 4] for i, byte in enumerate(payload)))

    def receive(self, timeout=5):
        """The next JSON reply or push (Centrifugo may pack several in one frame, one per line)."""
        deadline = time.monotonic() + timeout
        while not self.pending:
            self.sock.settimeout(max(0.05, deadline - time.monotonic()))
            try:
                opcode, payload = self._frame()
            except socket.timeout:
                return None
            if opcode == 0x8:
                code = int.from_bytes(payload[:2], 'big') if len(payload) >= 2 else 0
                raise Closed(code, payload[2:].decode(errors='replace'))
            if opcode == 0x9:
                self._send(0xA, payload)
                continue
            if opcode == 0x1:
                self.pending += [json.loads(line) for line in payload.decode().splitlines() if line.strip()]
        return self.pending.pop(0)

    def command(self, **command):
        """Sends one command and returns its reply (pushes received meanwhile are kept)."""
        self.next_id += 1
        self._send(0x1, json.dumps({'id': self.next_id, **command}).encode())
        kept = []
        while True:
            reply = self.receive()
            if reply is None:
                raise TimeoutError('pas de réponse du serveur temps réel')
            if reply.get('id') == self.next_id:
                self.pending = kept + self.pending
                return reply
            if reply:  # {} is Centrifugo's ping
                kept.append(reply)

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


def connect(ws_url, token, origin=None):
    """('connected', reply, client) or ('refused', detail, None)."""
    client = Client(ws_url, origin)
    try:
        reply = client.command(connect={'token': token, 'name': 'smoke'} if token is not None else {'name': 'smoke'})
    except (Closed, TimeoutError) as error:
        client.close()
        return 'refused', repr(error), None
    if 'error' in reply:
        client.close()
        return 'refused', reply['error'], None
    return 'connected', reply['connect'], client


# --- The checks ------------------------------------------------------------------------------------

def api(api_url, method, params, key):
    request = urllib.request.Request(f'{api_url}/api/{method}', data=json.dumps(params).encode(),
                                     headers={'Content-Type': 'application/json', **({'X-API-Key': key} if key else {})})
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            return response.status, json.loads(response.read() or b'{}')
    except urllib.error.HTTPError as error:
        return error.code, {}


def http_status(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=b'{}', headers={'Content-Type': 'application/json'}), timeout=10) as response:
            return response.status
    except urllib.error.HTTPError as error:
        return error.code


def refused(ws_url, token, what):
    outcome, detail, _ = connect(ws_url, token)
    assert outcome == 'refused', f'{what} : connexion acceptée'
    return detail


def check(ws_url, api_url, public_url, api_key, private, other_private):
    """Every attack of the table, against a running server. Raises AssertionError on the first failure."""
    alice, bob = 'smoke-a-' + secrets.token_hex(4), 'smoke-b-' + secrets.token_hex(4)

    refused(ws_url, None, 'sans jeton')
    refused(ws_url, sign(other_private, connection_claims(alice)), 'jeton signé par une autre clé')
    head = b64url(json.dumps({'alg': 'none', 'typ': 'JWT'}).encode())
    refused(ws_url, f'{head}.{b64url(json.dumps(connection_claims(alice)).encode())}.', 'alg none')
    good = sign(private, connection_claims(alice))
    parts = good.split('.')
    changed = b64url(json.dumps({**connection_claims(alice), 'sub': bob}).encode())
    refused(ws_url, f'{parts[0]}.{changed}.{parts[2]}', 'sub changé après la signature')
    refused(ws_url, sign(private, connection_claims(alice, seconds=-60)), 'jeton expiré')

    outcome, detail, client = connect(ws_url, good)
    assert outcome == 'connected', f'jeton valide refusé : {detail}'
    try:
        assert list((detail.get('subs') or {}).keys()) == [channel(alice)], detail
        for what, command in [
            ('abonnement au canal d’un autre', {'subscribe': {'channel': channel(bob)}}),
            ('abonnement hors du canal personnel', {'subscribe': {'channel': f'{NAMESPACE}:tous'}}),
            ('publication depuis le client', {'publish': {'channel': channel(alice), 'data': {'x': 1}}}),
            ('historique', {'history': {'channel': channel(alice), 'limit': 1}}),
            ('présence', {'presence': {'channel': channel(alice)}}),
        ]:
            try:
                reply = client.command(**command)
            except Closed:
                continue  # refused by closing the connection: also a refusal
            assert 'error' in reply, f'{what} : accepté ({reply})'
        # The HTTP API: never on the public port, and only with its key on the internal one.
        assert http_status(f'{public_url}/api/publish') in (404, 405), 'API de publication joignable sur le port public'
        status, _ = api(api_url, 'publish', {'channel': channel(alice), 'data': {'x': 1}}, None)
        assert status == 401, f'publication sans clé : {status}'
        status, _ = api(api_url, 'publish', {'channel': channel(alice), 'data': {'x': 1}}, 'mauvaise-' + api_key)
        assert status == 401, f'publication avec une mauvaise clé : {status}'
        event = 'evenement-' + secrets.token_hex(4)
        for _ in range(2):
            status, body = api(api_url, 'publish', {'channel': channel(alice), 'data': {'thread': 't1', 'message': 'm1'},
                                                     'idempotency_key': event}, api_key)
            assert status == 200 and 'error' not in body, f'publication refusée : {status} {body}'
        pushes = []
        while (push := client.receive(timeout=2)) is not None:
            if push.get('push', {}).get('pub'):
                pushes.append(push['push'])
        assert [p['channel'] for p in pushes] == [channel(alice)], f'publication reçue {len(pushes)} fois'
        assert pushes[0]['pub']['data'] == {'thread': 't1', 'message': 'm1'}
    finally:
        client.close()


def environment(public_key_b64, api_key, allowed_origins='https://shop.example.test'):
    """The server's settings, as docker-compose.prod.yml gives them to the `realtime` service."""
    return {
        'CENTRIFUGO_CLIENT_TOKEN_ECDSA_PUBLIC_KEY': base64.b64decode(public_key_b64).decode(),
        'CENTRIFUGO_HTTP_API_KEY': api_key,
        'CENTRIFUGO_CLIENT_ALLOWED_ORIGINS': allowed_origins,
    }


def image():
    """The realtime image pinned in docker-compose.prod.yml."""
    for line in (ROOT / 'docker-compose.prod.yml').read_text().splitlines():
        if line.strip().startswith('image: centrifugo/centrifugo:'):
            return line.split('image:', 1)[1].strip()
    raise RuntimeError('Image du serveur temps réel introuvable dans docker-compose.prod.yml.')


def wait_until(url, seconds=30):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2):
                return
        except (OSError, urllib.error.URLError):
            time.sleep(0.3)
    raise RuntimeError('Serveur temps réel jamais prêt.')


def compose_environment():
    """The fixed settings of the `realtime` service, read from docker-compose.prod.yml (the same file
    the deploy uses: a standalone run checks the same server)."""
    rendered = subprocess.run(['docker', 'compose', '--env-file', '/dev/null', '-f', str(ROOT / 'docker-compose.prod.yml'),
                               '--profile', 'realtime', 'config', '--format', 'json', 'realtime'],
                              env={'PATH': os.environ.get('PATH', ''), **PLACEHOLDERS}, capture_output=True, text=True, check=True)
    service = json.loads(rendered.stdout)['services']['realtime']
    return {key: value for key, value in service['environment'].items() if not key.startswith('CENTRIFUGO_CLIENT_TOKEN_')
            and key not in ('CENTRIFUGO_HTTP_API_KEY', 'CENTRIFUGO_CLIENT_ALLOWED_ORIGINS')}


# Required values docker compose needs to render the file; never used by the standalone server.
PLACEHOLDERS = {key: 'x' for key in ('WEB_IMAGE', 'OPS_IMAGE', 'DATABASE_URL', 'PAYLOAD_SECRET', 'APP_URL', 'SITE_PORT',
                                     'TRAEFIK_HOST', 'SITE_TRAEFIK_NAME', 'SITE_DB_NAME', 'SITE_DB_USER', 'POSTGRES_PASSWORD',
                                     'SITE_VOLUME_DATABASE', 'SITE_VOLUME_MEDIA')}


def network(rehearsal):
    """How standalone() reaches the server: its ports published on 127.0.0.1, read back by `docker port`
    (None); in the Linux rehearsal (`rehearsal`, its container's name, TEST_COMME_CI_CONTAINER of
    tests/support/comme-ci.mjs), inside the rehearsal's own network, on the server's own ports. The
    tests run there, beside Docker's host, whose 127.0.0.1 they never reach (série 58, 29 December
    2026, « Serveur temps réel jamais prêt »), as the suite's database does (databaseNetwork)."""
    if rehearsal:
        return ['--network', f'container:{rehearsal}'], {PUBLIC_PORT: str(PUBLIC_PORT), INTERNAL_PORT: str(INTERNAL_PORT)}
    return ['-p', f'127.0.0.1::{PUBLIC_PORT}', '-p', f'127.0.0.1::{INTERNAL_PORT}'], None


def standalone():
    """Starts the pinned image alone (ports on 127.0.0.1), runs check(), removes it."""
    name = 'realtime-smoke-' + secrets.token_hex(6)
    reach, fixed = network(os.environ.get('TEST_COMME_CI_CONTAINER'))
    api_key = secrets.token_hex(24)
    with tempfile.TemporaryDirectory() as directory:
        private, public = generate_keys(directory)
        other_dir = Path(directory) / 'other'
        other_dir.mkdir()
        other, _ = generate_keys(other_dir)
        env = {**compose_environment(), **environment(public, api_key)}
        args = ['docker', 'run', '-d', '--rm', '--name', name, *reach,
                '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true']
        for key, value in env.items():
            args += ['-e', f'{key}={value}']
        subprocess.run([*args, image()], check=True, capture_output=True)
        try:
            ports = dict(fixed or {})
            for port in () if fixed else (PUBLIC_PORT, INTERNAL_PORT):
                out = subprocess.run(['docker', 'port', name, str(port)], check=True, capture_output=True, text=True).stdout
                ports[port] = out.split()[0].rsplit(':', 1)[1]
            public_url, api_url = f'http://127.0.0.1:{ports[PUBLIC_PORT]}', f'http://127.0.0.1:{ports[INTERNAL_PORT]}'
            wait_until(f'{api_url}/health')
            check(f'ws://127.0.0.1:{ports[PUBLIC_PORT]}/connection/websocket', api_url, public_url, api_key, private, other)
        finally:
            subprocess.run(['docker', 'rm', '-f', name], capture_output=True)
    print(SUMMARY)


if __name__ == '__main__':
    try:
        standalone()
    except AssertionError as error:
        sys.exit(f'Serveur temps réel : {error}')
