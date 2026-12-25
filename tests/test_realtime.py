"""deploy.realtime: the realtime server, off by default (src/core/realtime/README.md).

A site without the option deploys exactly as before (tests/test_release_plan.py compares its whole
plan with its fixture); these tests check the option itself: what release.py asks for, starts and
gives the web, what dispatch.py sends, the rendered compose service, and (with Docker) the attacks
against the real server pinned in docker-compose.prod.yml (deploy/smoke_realtime.py).
"""
import base64
import contextlib
import dataclasses
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_release_plan as plan  # noqa: E402

ROOT = plan.ROOT
sys.path.insert(0, str(ROOT / 'deploy'))
import smoke_realtime  # noqa: E402

site_config = plan.site_config


def keys():
    """(private, public) as dispatch.py sends them: base64 of each PEM."""
    with tempfile.TemporaryDirectory() as directory:
        private, public = smoke_realtime.generate_keys(directory)
        return base64.b64encode(private.read_bytes()).decode(), public


PRIVATE, PUBLIC = keys()
REALTIME_INPUTS = {**plan.SAMPLE_INPUTS, 'REALTIME_API_KEY': 'k' * 40, 'REALTIME_TOKEN_PRIVATE_KEY': PRIVATE,
                   'REALTIME_TOKEN_PUBLIC_KEY': PUBLIC}


class WithoutRealtime(unittest.TestCase):
    """The default: nothing of the realtime server anywhere."""

    def setUp(self):
        self.kit = plan.kit_for(plan.sample_config())
        self.release = self.kit['release']

    def test_no_input_no_service_no_override(self):
        self.assertFalse(self.release.SITE.realtime)
        self.assertFalse(set(site_config.REALTIME_INPUTS) & set(site_config.input_keys(self.release.SITE)))
        steps, env = plan.release_steps(first=False, release=self.release, inputs=plan.SAMPLE_INPUTS)
        text = json.dumps(steps)
        self.assertNotIn('realtime', text)
        self.assertFalse([key for key in env if key.startswith('REALTIME')])

    def test_the_default_compose_renders_no_realtime_service(self):
        if shutil.which('docker') is None:
            self.skipTest('docker absent')
        env = {**plan.INPUTS, **site_config.compose_env(plan.SITE), 'DATABASE_URL': 'x', 'APP_URL': 'https://x.test'}
        compose = plan.rendered_compose(env)
        self.assertIsNotNone(compose)
        self.assertNotIn('realtime', compose)
        self.assertFalse([key for key in compose['web']['environment'] if key.startswith('REALTIME')])


class WithRealtime(unittest.TestCase):
    def setUp(self):
        self.kit = plan.kit_for(plan.sample_config(realtime=True))
        self.release = self.kit['release']

    def test_the_option_is_a_boolean(self):
        with self.assertRaises(ValueError):
            plan.kit_for(plan.sample_config(realtime='yes'))

    def test_its_inputs_are_sent_and_accepted(self):
        keys = site_config.input_keys(self.release.SITE)
        for key in site_config.REALTIME_INPUTS:
            self.assertIn(key, keys)
        values = self.release.runtime_config(REALTIME_INPUTS)
        self.assertEqual(values['REALTIME_API_KEY'], 'k' * 40)

    def test_a_missing_short_or_unreadable_value_is_refused_by_name(self):
        for key, value, words in [
            ('REALTIME_API_KEY', '', 'REALTIME_API_KEY'), ('REALTIME_API_KEY', 'court', 'REALTIME_API_KEY'),
            ('REALTIME_API_KEY', 'k' * 39 + '"', 'REALTIME_API_KEY'),
            ('REALTIME_TOKEN_PRIVATE_KEY', '', 'REALTIME_TOKEN_PRIVATE_KEY'),
            ('REALTIME_TOKEN_PRIVATE_KEY', PUBLIC, 'REALTIME_TOKEN_PRIVATE_KEY'),
            ('REALTIME_TOKEN_PUBLIC_KEY', 'pas du base64 !', 'REALTIME_TOKEN_PUBLIC_KEY'),
            ('REALTIME_TOKEN_PUBLIC_KEY', PRIVATE, 'REALTIME_TOKEN_PUBLIC_KEY'),
        ]:
            with self.subTest(key=key, value=value[:12]), self.assertRaises(ValueError) as caught:
                self.release.runtime_config({**REALTIME_INPUTS, key: value})
            self.assertIn(words, str(caught.exception))
            self.assertNotIn(value or '§', str(caught.exception))

    def test_the_server_is_pulled_then_started_after_postgres_and_before_the_backup(self):
        steps, env = plan.release_steps(first=False, release=self.release, inputs=REALTIME_INPUTS)
        text = plan.commands(steps)
        self.assertIn('compose pull web migrate postgres realtime', text)
        start = text.index('compose up -d --wait --wait-timeout 120 realtime')
        self.assertLess(text.index('compose up -d --wait --wait-timeout 120 postgres'), start)
        self.assertLess(start, next(i for i, step in enumerate(text) if 'pg_dump' in step))
        self.assertTrue(env['REALTIME_TOKEN_PUBLIC_KEY_PEM'].startswith('-----BEGIN PUBLIC KEY-----'))
        self.assertIn('/realtime.compose.json', json.dumps(steps))

    def test_the_web_gets_the_internal_api_and_the_public_address_never_a_secret_in_the_file(self):
        values = self.release.runtime_config(REALTIME_INPUTS)
        override = self.release.realtime_override(values)
        environment = json.loads(override)['services']['web']['environment']
        self.assertEqual(environment['REALTIME_API_URL'], 'http://realtime:9000')
        self.assertEqual(environment['REALTIME_PUBLIC_URL'], 'wss://sample.example.org/connection/websocket')
        self.assertEqual(environment['REALTIME_API_KEY'], '${REALTIME_API_KEY:?REALTIME_API_KEY requis}')
        self.assertNotIn('k' * 40, override)
        self.assertNotIn(PRIVATE[:40], override)

    def test_the_rendered_service_is_hardened_and_routes_the_websocket_path_only(self):
        if shutil.which('docker') is None:
            self.skipTest('docker absent')
        values = self.release.runtime_config(REALTIME_INPUTS)
        # The sample site has only POSTGRES_PASSWORD; the kit's compose file names two more.
        env = {**values, **site_config.compose_env(self.release.SITE), 'PAYLOAD_SECRET': 's' * 48, 'SITE_VOLUME_MEDIA': 'm',
               'REALTIME_TOKEN_PUBLIC_KEY_PEM': self.release.pem(values['REALTIME_TOKEN_PUBLIC_KEY'], 'PUBLIC KEY')}
        with tempfile.TemporaryDirectory() as directory:
            override = Path(directory) / 'realtime.compose.json'
            override.write_text(self.release.realtime_override(values))
            result = subprocess.run(
                ['docker', 'compose', '--env-file', '/dev/null', '--project-name', 'sample-prod', '-f', str(ROOT / 'docker-compose.prod.yml'),
                 '-f', str(override), '--profile', 'realtime', 'config', '--format', 'json'],
                env={'PATH': os.environ.get('PATH', ''), **env}, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        services = json.loads(result.stdout)['services']
        realtime = services['realtime']
        self.assertIn('@sha256:', realtime['image'])
        self.assertTrue(realtime['read_only'])
        self.assertEqual(realtime['cap_drop'], ['ALL'])
        self.assertFalse(realtime.get('ports'))
        self.assertNotIn('volumes', realtime)
        self.assertEqual(set(realtime['networks']), {'internal', 'traefik'})
        labels = realtime['labels']
        self.assertEqual(labels['traefik.http.routers.sample-realtime.rule'],
                         'Host(`sample.example.org`) && PathPrefix(`/connection/websocket`)')
        self.assertEqual([value for key, value in labels.items() if key.endswith('.server.port')], ['8000'])
        environment = realtime['environment']
        self.assertTrue(environment['CENTRIFUGO_CLIENT_TOKEN_ECDSA_PUBLIC_KEY'].startswith('-----BEGIN PUBLIC KEY-----'))
        self.assertEqual(environment['CENTRIFUGO_CLIENT_ALLOWED_ORIGINS'], 'https://sample.example.org')
        self.assertEqual(environment['CENTRIFUGO_ADMIN_ENABLED'], 'false')
        self.assertNotIn('HMAC', json.dumps(environment))
        self.assertEqual(services['web']['environment']['REALTIME_API_URL'], 'http://realtime:9000')


class SentFromTheRunner(unittest.TestCase):
    """The secret holds the PEM as generated (several lines): the checks and the deploy input agree."""

    def setUp(self):
        self.kit = plan.kit_for(plan.sample_config(realtime=True))
        self.secrets = {**plan.SAMPLE_INPUTS, 'REALTIME_API_KEY': 'k' * 40,
                        'REALTIME_TOKEN_PRIVATE_KEY': base64.b64decode(PRIVATE).decode()}

    def test_preflight_accepts_the_pem_as_pasted(self):
        env = {**self.secrets, 'GITHUB_REPOSITORY': 'example/sample', 'SSH_HOST': 'vps.example.org', 'SSH_USER': 'deploy',
               'SSH_KNOWN_HOSTS': 'x', 'SSH_KEY': 'x', 'PATH': os.environ.get('PATH', '')}
        preflight = self.kit['preflight']
        with mock.patch.dict(os.environ, env, clear=True), contextlib.redirect_stdout(io.StringIO()), \
                mock.patch.object(preflight.site_config, 'load', lambda: self.kit['release'].SITE):
            preflight.main()

    def test_dispatch_sends_both_keys_on_one_line(self):
        sent = {}
        with mock.patch.object(self.kit['dispatch'], 'SITE', self.kit['release'].SITE):
            plan.dispatch_input(dispatch=self.kit['dispatch'], inputs=self.secrets, sent=sent, derive_keys=True)
        with tarfile.open(fileobj=io.BytesIO(sent['input']), mode='r:gz') as archive:
            data = json.loads(archive.extractfile('deploy-input.json').read())
        self.assertEqual(self.kit['release'].pem(data['REALTIME_TOKEN_PUBLIC_KEY'], 'PUBLIC KEY'), base64.b64decode(PUBLIC).decode())
        self.kit['release'].runtime_config({**plan.SAMPLE_INPUTS, **data})


class DispatchKeys(unittest.TestCase):
    def test_a_pem_or_its_base64_gives_both_keys_on_one_line(self):
        pem = base64.b64decode(PRIVATE).decode()
        for given in (pem, PRIVATE, '\n' + pem + '\n'):
            private, public = site_config.realtime_keys(given)
            self.assertNotIn('\n', private + public)
            self.assertTrue(base64.b64decode(private).decode().startswith('-----BEGIN PRIVATE KEY-----'))  # gitleaks:allow (fausse valeur de test)
            self.assertEqual(base64.b64decode(public).decode().strip(), base64.b64decode(PUBLIC).decode().strip())

    def test_empty_stays_empty_and_garbage_is_refused_without_its_value(self):
        self.assertEqual(site_config.realtime_keys(''), ('', ''))
        for garbage in ('pas une clé', base64.b64encode(b'-----BEGIN PRIVATE KEY-----\nxx\n-----END PRIVATE KEY-----').decode()):  # gitleaks:allow (fausse valeur de test)
            with self.assertRaises(ValueError) as caught:
                site_config.realtime_keys(garbage)
            self.assertNotIn(garbage, str(caught.exception))


@unittest.skipUnless(shutil.which('docker') is not None, 'docker absent')
class SmokeOfARealtimeSite(unittest.TestCase):
    """deploy/smoke.py with the option on (Docker and HTTP replaced by tests/smoke_harness.py)."""

    def test_the_server_starts_isolated_the_attacks_run_and_the_web_reaches_its_api(self):
        import smoke_harness
        site = dataclasses.replace(plan.SITE, realtime=True)
        steps, compose_file, _ = smoke_harness.trace(pages=site.smoke_pages, site=site)
        commands = [step['compose'] for step in steps if 'compose' in step]
        start = commands.index(['up', '-d', '--wait', '--wait-timeout', '120', 'realtime'])
        self.assertLess(commands.index(['up', '-d', '--wait', '--wait-timeout', str(site.timings.health_timeout_seconds), 'web']), start)
        self.assertIn({'realtime': 'check'}, steps)
        reach = [command for command in commands[start:] if command[:4] == ['exec', '-T', 'web', 'node']]
        self.assertTrue(reach and 'REALTIME_API_URL' in reach[0][-1], reach)
        realtime = compose_file['services']['realtime']
        self.assertEqual(realtime['labels'], {'traefik.enable': 'false'})
        self.assertEqual({port['host_ip'] for port in realtime['ports']}, {'127.0.0.1'})
        self.assertEqual(compose_file['services']['web']['environment']['REALTIME_API_URL'], 'http://realtime:9000')


def docker_running():
    return shutil.which('docker') is not None and subprocess.run(['docker', 'info'], capture_output=True).returncode == 0


@unittest.skipUnless(docker_running() and shutil.which('openssl'), 'docker ou openssl absent')
class RealServer(unittest.TestCase):
    def test_every_attack_is_refused_by_the_pinned_server(self):
        # Every line of the table (deploy/smoke_realtime.py, check): fails on the first one let through.
        smoke_realtime.standalone()


if __name__ == '__main__':
    unittest.main()
