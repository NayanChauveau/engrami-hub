"""Engrami hub's smoke checks, loaded by deploy/smoke.py (site.config.json smoke.extension).

deploy/smoke.py renders the site's Compose files (deploy.composeFiles: deploy/compose.hub.yml, its
hub-files volume and HUB_DATA_DIR), as a deploy does.

The kit's own checks (deploy/smoke_site.py: Payload, purge and email-test scripts, admin login with
the second factor, media upload, persistence, administrator reset) run first, unchanged; this file
adds the hub's: the engrami checker runs in the web image (python3 -m engrami, without pip), on a
deck written to the hub-files volume (/data/hub, the only writable disk path besides the media),
and that deck survives a recreation.
"""
import importlib.util
import json
import subprocess
from pathlib import Path

# The kit's site checks, loaded from their file as deploy/smoke.py loads an extension.
_spec = importlib.util.spec_from_file_location('smoke_site_kit', Path(__file__).resolve().parent / 'smoke_site.py')
kit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kit)

SUMMARY = 'Images web et ops vérifiées : UID non root, runtime minimal, vérificateur engrami (Python sans pip, volume hub-files), migrations, bootstrap idempotent, purge, email de test, cookies Secure, double authentification, upload, sauvegardes, persistance après recréation et réinitialisation administrateur.'
HUB_DATA_DIR = '/data/hub'
# engrami/1 example (engrami spec/examples/valid/minimal.json): one edition, one note.
DECK = {
    'format': 'engrami/1',
    'deck': {'id': 'hello-deck', 'edition': 'en', 'name': 'My first deck', 'language': ['en'], 'version': 'dev'},
    'notetypes': [{'id': 'basic', 'name': 'Engrami Basic', 'kind': 'standard', 'fields': ['Front', 'Back'],
                   'templates': [{'name': 'Card 1', 'front': '{{Front}}', 'back': '{{FrontSide}}<hr id="answer">{{Back}}'}],
                   'css': '.card { font-family: sans-serif; }'}],
    'notes': [{'guid': 'a1B2c3D4e5', 'notetype': 'basic', 'deck': '', 'fields': {'Front': '<p>Hello</p>', 'Back': '<p>World</p>'}, 'tags': []}],
    'media': [],
}
# The interpreter the hub relies on: every module the vendored library imports (sha256 through
# hashlib's built-in code, OpenSSL being absent), and the extensions removed for lack of their
# shared library, which must fail plainly (Dockerfile, python stage).
PYTHON_RUNTIME_CHECK = '''
import argparse, collections.abc, dataclasses, hashlib, html, json, pathlib, re, string, sys, typing
import unicodedata, urllib.parse
import engrami.cli, engrami.compat, engrami.format, engrami.guid, engrami.issues
assert sys.version_info[:2] == (3, 13), sys.version
assert hashlib.sha256(b"engrami").hexdigest() == "a221588ffb230283f7dfc04ff25e9d4ed183a215fe33d6ba5f5fee4be17ade73", "sha256"
assert unicodedata.normalize("NFC", "e\u0301") == "\u00e9"
for name in ("_ssl", "_hashlib", "_sqlite3", "_curses", "readline", "_gdbm", "_testcapi"):
    try:
        __import__(name)
    except ModuleNotFoundError:
        continue
    raise AssertionError(name + " should be absent")
print("python-runtime-ok")
'''
# What a deploy must never bring into the web image with Python.
ABSENT_PYTHON_TOOLS = ['/usr/local/bin/pip', '/usr/local/bin/pip3', '/usr/local/lib/python3.13/site-packages/pip',
                       '/usr/local/lib/python3.13/ensurepip']


def check_config(config, image, ops_image):
    kit.check_config(config, image, ops_image)
    # Engrami hub: read-only web container, writable only on the hub-files volume (and the media).
    web = config['services']['web']
    assert web['read_only'] is True
    assert web['environment']['HUB_DATA_DIR'] == HUB_DATA_DIR
    assert {(mount['source'], mount['target']) for mount in web['volumes']} == {
        ('media', '/app/storage/media'), ('hub-files', HUB_DATA_DIR)}


def before_web(stack):
    kit.before_web(stack)


def write_deck(stack, folder, deck):
    """`deck` as <folder>/en/deck.json under the hub's data directory, written by the web user."""
    target = f'{HUB_DATA_DIR}/{folder}/en'
    subprocess.run([*stack.args, 'exec', '-T', 'web', 'sh', '-c', f'mkdir -p {target} && cat > {target}/deck.json'],
                   input=json.dumps(deck).encode(), check=True)


def engrami_check(stack, folder):
    """Runs the checker the way the hub does; returns (exit code, JSON report)."""
    result = subprocess.run([*stack.args, 'exec', '-T', 'web', 'python3', '-m', 'engrami', 'check', '--non-strict',
                             '--json', f'{HUB_DATA_DIR}/{folder}'], capture_output=True)
    try:
        return result.returncode, json.loads(result.stdout)
    except ValueError:
        raise AssertionError(f'engrami check {folder}: exit {result.returncode}, no JSON report\n'
                             f'stdout: {result.stdout[-2000:]!r}\nstderr: {result.stderr[-2000:]!r}') from None


def check_engrami(stack):
    version = stack.compose('exec', '-T', 'web', 'python3', '-m', 'engrami', '--version', capture=True).stdout
    assert version.startswith(b'engrami '), version
    runtime = subprocess.run([*stack.args, 'exec', '-T', 'web', 'python3', '-c', PYTHON_RUNTIME_CHECK], capture_output=True)
    assert runtime.returncode == 0 and runtime.stdout == b'python-runtime-ok\n', (runtime.returncode, runtime.stderr[-2000:])
    for path in ABSENT_PYTHON_TOOLS:
        stack.compose('exec', '-T', 'web', 'test', '!', '-e', path)
    # The library belongs to root: the web user can read it, never change it.
    stack.compose('exec', '-T', 'web', 'test', '!', '-w', '/opt/engrami/engrami')
    write_deck(stack, 'smoke-valid', DECK)
    assert engrami_check(stack, 'smoke-valid') == (0, {'ok': True, 'issues': []})
    write_deck(stack, 'smoke-invalid', {'format': 'engrami/1'})
    code, report = engrami_check(stack, 'smoke-invalid')
    assert code == 1 and report['ok'] is False and report['issues'], report


def after_pages(stack):
    check_engrami(stack)
    kit.after_pages(stack)


def after_recreate(stack):
    # The hub-files volume keeps the decks.
    stack.compose('exec', '-T', 'web', 'test', '-s', f'{HUB_DATA_DIR}/smoke-valid/en/deck.json')
    kit.after_recreate(stack)


def after_health(stack):
    kit.after_health(stack)


def harness_answer(args):
    """The hub's commands as tests/smoke_harness.py records the smoke plan: what a sound image answers.

    Returns (exit code, stdout, stderr), or None to let the harness answer (a success, no output).
    """
    if args[:4] != ['exec', '-T', 'web', 'python3']:
        return None
    rest = args[4:]
    if rest == ['-m', 'engrami', '--version']:
        return 0, b'engrami 0.0.0\n', b''
    if rest[:1] == ['-c']:
        return 0, b'python-runtime-ok\n', b''
    if rest[:4] == ['-m', 'engrami', 'check', '--non-strict']:
        if rest[-1].endswith('/smoke-invalid'):
            report = {'ok': False, 'issues': [{'code': 'smoke', 'message': 'invalid deck'}]}
            return 1, json.dumps(report).encode(), b''
        return 0, json.dumps({'ok': True, 'issues': []}).encode(), b''
    return None
