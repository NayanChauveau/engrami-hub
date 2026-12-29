"""Deploy stages (site.config.json, deploy.stages): a copy of the site next to production.

A site without deploy.stages deploys exactly as before; a stage shares no name with production,
never deploys from main, is never indexed, never takes real money, and is the only place where
scheduled tasks are installed.
"""
import base64
import contextlib
import importlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'deploy'))
import site_config  # noqa: E402

STAGE = {
    'defaultHost': 'preprod.stage.test',
    'branches': ['release/'],
    'composeFiles': ['deploy/compose.preprod.yml'],
    'schedules': [{'service': 'demo-reset', 'at': '04:00 Europe/Paris', 'firstDeploy': True}],
    'memory': {'web': '768m', 'postgres': '256m'},
}


def write_config(directory, stages):
    data = json.loads((ROOT / 'site.config.json').read_text())
    # The stages alone: production's own compose files (deploy.composeFiles) are tested apart.
    data['deploy'].pop('composeFiles', None)
    if stages is None:
        data['deploy'].pop('stages', None)
    else:
        data['deploy']['stages'] = stages
    path = Path(tempfile.mkdtemp(dir=directory)) / 'site.config.json'
    path.write_text(json.dumps(data))
    return path


def load_release(config, stage):
    """deploy/release.py as a stage loads it on the VPS (its SITE read at import)."""
    # release.py imports the site_config of sys.modules (another test may have loaded its own copy).
    loaded = sys.modules.setdefault('site_config', site_config)
    with mock.patch.dict(os.environ, {'DEPLOY_STAGE': stage}), \
            mock.patch.object(loaded, 'DEFAULT_PATH', config):
        spec = importlib.util.spec_from_file_location(f'release_{stage}', ROOT / 'deploy' / 'release.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    return module


class StagesTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.config = write_config(self.temp.name, {'preprod': STAGE})

    def test_without_stages_production_is_unchanged(self):
        plain = site_config.load(write_config(self.temp.name, None), stage='production')
        declared = site_config.load(self.config, stage='production')
        self.assertEqual(plain.stage, 'production')
        for site in (plain, declared):
            self.assertEqual((site.branches, site.compose_files, site.schedules, site.memory), ((), (), (), ()))
            self.assertIsNone(site.production_health_url)
        # Production's own names and values do not depend on the stages a site declares.
        self.assertEqual(
            {k: v for k, v in vars(plain).items() if k != 'all_compose_files'},
            {k: v for k, v in vars(declared).items() if k != 'all_compose_files'})
        self.assertEqual(site_config.compose_env(plain)['SITE_STAGE'], 'production')
        self.assertNotIn('SITE_MEMORY_WEB', site_config.compose_env(plain))

    def test_a_stage_shares_no_name_with_production(self):
        production = site_config.load(self.config, stage='production')
        stage = site_config.load(self.config, stage='preprod')
        self.assertEqual(stage.stage, 'preprod')
        self.assertEqual(str(stage.directory), f'/srv/{production.slug}-preprod')
        self.assertEqual(stage.project, f'{production.slug}-preprod')
        self.assertEqual(stage.traefik_name, f'{production.slug}-preprod')
        self.assertEqual(stage.db_name, f'{production.db_name}_preprod')
        self.assertEqual(stage.default_host, 'preprod.stage.test')
        for name in ('directory', 'project', 'traefik_name', 'database_volume', 'media_volume', 'db_name', 'default_host'):
            self.assertNotEqual(getattr(stage, name), getattr(production, name), name)
        self.assertTrue(stage.database_volume.startswith(stage.project + '-'))
        self.assertIsNone(stage.legacy_database_volume)
        # Production's host is out of reach of a stage deploy, and its health is checked around it.
        self.assertIn(production.default_host, stage.protected_hosts)
        self.assertEqual(stage.production_health_url, f'https://{production.default_host}/api/health')
        self.assertTrue(stage.schedules[0]['firstDeploy'])
        env = site_config.compose_env(stage)
        self.assertEqual((env['SITE_STAGE'], env['SITE_MEMORY_WEB'], env['SITE_MEMORY_POSTGRES']), ('preprod', '768m', '256m'))

    def test_the_stage_comes_from_deploy_stage(self):
        with mock.patch.dict(os.environ, {'DEPLOY_STAGE': 'preprod'}):
            self.assertEqual(site_config.load(self.config).stage, 'preprod')
        with mock.patch.dict(os.environ, {'DEPLOY_STAGE': ''}):
            self.assertEqual(site_config.load(self.config).stage, 'production')
        for unknown in ('staging', 'PREPROD', '../x'):
            with self.subTest(stage=unknown), self.assertRaises(ValueError):
                site_config.load(self.config, stage=unknown)

    def test_invalid_stages_are_refused(self):
        production = site_config.load(self.config, stage='production')
        for stages in [
            [], {'production': STAGE}, {'Pre': STAGE}, {'preprod': {**STAGE, 'unknown': 1}},
            {'preprod': {**STAGE, 'defaultHost': ''}}, {'preprod': {**STAGE, 'branches': []}},
            {'preprod': {**STAGE, 'branches': ['main']}}, {'preprod': {**STAGE, 'branches': ['release']}},
            {'preprod': {**STAGE, 'composeFiles': ['compose.yml']}},
            {'preprod': {**STAGE, 'composeFiles': ['deploy/../x.yml']}},
            {'preprod': {**STAGE, 'schedules': [{'service': 'web', 'at': '04:00'}]}},
            {'preprod': {**STAGE, 'schedules': [{'service': 'demo-reset', 'at': '4h'}]}},
            {'preprod': {**STAGE, 'schedules': [{'service': 'demo-reset', 'at': '04:00; rm -rf /'}]}},
            {'preprod': {**STAGE, 'memory': {'web': '1g'}}},
            {'preprod': {**STAGE, 'schedules': [{'service': 'demo-reset', 'at': '04:00', 'firstDeploy': 'yes'}]}},
            {'preprod': {**STAGE, 'schedules': [{'service': 'demo-reset', 'at': '04:00', 'other': 1}]}},
        ]:
            with self.subTest(stages=stages), self.assertRaises(ValueError):
                site_config.load(write_config(self.temp.name, stages), stage='production')
        for host in (production.default_host, production.protected_hosts[0]):
            config = write_config(self.temp.name, {'preprod': {**STAGE, 'defaultHost': host}})
            with self.subTest(host=host), self.assertRaises(ValueError):
                site_config.load(config, stage='preprod')

    def test_branches_and_host(self):
        production = site_config.load(self.config, stage='production')
        stage = site_config.load(self.config, stage='preprod')
        self.assertTrue(site_config.deploy_ref_allowed('refs/heads/main', production))
        self.assertFalse(site_config.deploy_ref_allowed('refs/heads/release/2026-12-10', production))
        self.assertTrue(site_config.deploy_ref_allowed('refs/heads/release/2026-12-10', stage))
        for ref in ('refs/heads/main', 'refs/heads/release/', 'refs/heads/feature/x', 'refs/tags/release/x', ''):
            with self.subTest(ref=ref):
                self.assertFalse(site_config.deploy_ref_allowed(ref, stage))
        # A stage never falls back to the production host.
        self.assertEqual(site_config.public_host({'PRODUCTION_HOST': 'example.com'}, stage), 'preprod.stage.test')
        self.assertEqual(site_config.public_host({'PRODUCTION_HOST': 'example.com'}, production), 'example.com')

    def test_the_bundle_carries_every_stage_compose_file(self):
        self.assertEqual(site_config.load(write_config(self.temp.name, None)).all_compose_files, ())
        for stage in ('production', 'preprod'):
            files = site_config.bundle_files(site_config.load(self.config, stage=stage))
            self.assertIn('deploy/compose.preprod.yml', files)
            self.assertIn('deploy/scheduled.py', files)


class StageDeployTest(unittest.TestCase):
    """deploy/release.py as each stage runs it."""

    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        config = write_config(cls.temp.name, {'preprod': STAGE})
        cls.production = load_release(config, 'production')
        cls.preprod = load_release(config, 'preprod')

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def inputs(self, release, **changes):
        site = release.SITE
        values = {
            'WEB_IMAGE': f'{site.image_repository}:{"a" * 40}', 'OPS_IMAGE': f'{site.image_repository}:{"a" * 40}-ops',
            'TRAEFIK_HOST': site.default_host, 'POSTGRES_PASSWORD': 'p' * 32,
            **{key: 's' * 40 for key in site.required_secrets if key != 'POSTGRES_PASSWORD'},
            'EMAIL_MODE': 'smtp', 'SMTP_URL': 'smtps://user:pass@smtp.mail.test:465', 'EMAIL_FROM': 'shop@mail.test',
            'EMAIL_ALLOWED_RECIPIENTS': 'owner@mail.test', 'STAGE_ACCESS_CODE': '12345678',
            # deploy.realtime: stand-ins, read only by a site that sets it (PEM header checked only).
            'REALTIME_API_KEY': 'r' * 40,
            'REALTIME_TOKEN_PRIVATE_KEY': base64.b64encode(b'-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n').decode(),  # gitleaks:allow (fausse valeur de test)
            'REALTIME_TOKEN_PUBLIC_KEY': base64.b64encode(b'-----BEGIN PUBLIC KEY-----\nx\n-----END PUBLIC KEY-----\n').decode(),
        }
        values.update(changes)
        return values

    def test_a_stage_is_never_indexed_never_live_and_mails_only_its_list(self):
        config = self.preprod.runtime_config(self.inputs(self.preprod))
        self.assertEqual(config['PUBLIC_INDEXING'], 'false')
        self.assertEqual(config['X_ROBOTS_TAG'], 'noindex, nofollow')
        self.assertEqual(config['EMAIL_ALLOWED_RECIPIENTS'], 'owner@mail.test')
        self.assertEqual(config['STAGE_ACCESS_CODE'], '12345678')
        # The access code is a stage's input only: production never receives one.
        self.assertIn('STAGE_ACCESS_CODE', site_config.input_keys(self.preprod.SITE))
        self.assertNotIn('STAGE_ACCESS_CODE', site_config.input_keys(self.production.SITE))
        for changes in [{'PUBLIC_INDEXING': 'true'}, {'TRAEFIK_ALIASES': 'other.stage.test'},
                        {'EMAIL_ALLOWED_RECIPIENTS': ''}, {'EMAIL_ALLOWED_RECIPIENTS': 'not an address'},
                        {'STRIPE_MODE': 'live', 'STRIPE_LIVE_SECRET_KEY': 'sk_live_' + 'x' * 20, 'STRIPE_LIVE_WEBHOOK_SECRET': 'whsec_x'},
                        {'TRAEFIK_HOST': self.production.SITE.default_host},
                        {'STAGE_ACCESS_CODE': ''}, {'STAGE_ACCESS_CODE': '12a4'}, {'STAGE_ACCESS_CODE': '123'},
                        # Audit of 10 December 2026, B1: 8 digits, no fewer, no more.
                        {'STAGE_ACCESS_CODE': '1234'}, {'STAGE_ACCESS_CODE': '1234567'}, {'STAGE_ACCESS_CODE': '123456789'}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.preprod.runtime_config(self.inputs(self.preprod, **changes))

    def test_a_stage_never_holds_a_production_only_secret(self):
        # Every *_LIVE_* secret, the kit's and the site's own (optionalSecrets), and
        # deploy.productionOnlySecrets: never sent to a stage, emptied if they come anyway.
        # Its own configuration, payments on: the same test after pnpm module:remove payments-stripe
        # (deploy.payments false, no STRIPE_* inputs) or any other module.
        data = json.loads(Path(self.preprod_config()).read_text())
        data['deploy']['payments'] = True
        data['deploy']['optionalSecrets'] = ['STRIPE_LIVE_CONNECT_WEBHOOK_SECRET', 'PUSH_TOKEN', 'SENTRY_DSN']
        data['deploy']['productionOnlySecrets'] = ['PUSH_TOKEN']
        path = Path(tempfile.mkdtemp(dir=self.temp.name)) / 'site.config.json'
        path.write_text(json.dumps(data))
        stage = load_release(path, 'preprod')
        production = load_release(path, 'production')
        live = {'STRIPE_LIVE_SECRET_KEY': 'sk_live_' + 'x' * 20, 'STRIPE_LIVE_WEBHOOK_SECRET': 'whsec_x',
                'STRIPE_LIVE_CONNECT_WEBHOOK_SECRET': 'whsec_c', 'PUSH_TOKEN': 'push', 'SENTRY_DSN': 'dsn'}
        kept = site_config.input_keys(stage.SITE)
        for name in ('STRIPE_LIVE_SECRET_KEY', 'STRIPE_LIVE_WEBHOOK_SECRET', 'STRIPE_LIVE_CONNECT_WEBHOOK_SECRET', 'PUSH_TOKEN'):
            self.assertNotIn(name, kept)
            self.assertIn(name, site_config.input_keys(production.SITE))
        self.assertIn('SENTRY_DSN', kept)
        # release.py empties them whatever its input holds (STRIPE_MODE stays test).
        config = stage.runtime_config(self.inputs(stage, **live))
        for name in ('STRIPE_LIVE_SECRET_KEY', 'STRIPE_LIVE_WEBHOOK_SECRET', 'STRIPE_LIVE_CONNECT_WEBHOOK_SECRET', 'PUSH_TOKEN'):
            self.assertEqual(config[name], '', name)
        self.assertEqual(config['SENTRY_DSN'], 'dsn')
        # A stage refuses them in its deploy input; the CI side drops them before sending.
        with self.assertRaises(ValueError):
            stage.read_inputs(json.dumps({'STRIPE_LIVE_CONNECT_WEBHOOK_SECRET': 'whsec_c'}))
        environ = site_config.deploy_environ({**live, 'SITE_SECRETS': '{"x": "y"}'}, stage.SITE)
        self.assertNotIn('SITE_SECRETS', environ)
        self.assertEqual([environ[name] for name in ('STRIPE_LIVE_CONNECT_WEBHOOK_SECRET', 'PUSH_TOKEN', 'SENTRY_DSN')], ['', '', 'dsn'])
        # Production keeps them all.
        config = production.runtime_config(self.inputs(production, **live))
        self.assertEqual((config['STRIPE_LIVE_CONNECT_WEBHOOK_SECRET'], config['PUSH_TOKEN']), ('whsec_c', 'push'))
        self.assertEqual(site_config.deploy_environ(live, production.SITE), live)

    def test_only_an_optional_secret_can_be_production_only(self):
        data = json.loads(Path(self.preprod_config()).read_text())
        for names in (['POSTGRES_PASSWORD'], ['UNKNOWN'], 'PUSH_TOKEN'):
            data['deploy']['productionOnlySecrets'] = names
            path = Path(tempfile.mkdtemp(dir=self.temp.name)) / 'site.config.json'
            path.write_text(json.dumps(data))
            with self.subTest(names=names), self.assertRaises(ValueError):
                site_config.load(path, stage='production')

    def preprod_config(self):
        return write_config(self.temp.name, {'preprod': STAGE})

    def test_production_settings_are_unchanged(self):
        # Production may index, may go live and may mail anyone (empty list), as before.
        config = self.production.runtime_config(self.inputs(
            self.production, PUBLIC_INDEXING='true', EMAIL_ALLOWED_RECIPIENTS='',
            STRIPE_MODE='live', STRIPE_LIVE_SECRET_KEY='sk_live_' + 'x' * 20, STRIPE_LIVE_WEBHOOK_SECRET='whsec_x'))
        self.assertEqual((config['PUBLIC_INDEXING'], config['EMAIL_ALLOWED_RECIPIENTS']), ('true', ''))

    def test_production_health_is_checked_around_a_stage_deploy(self):
        self.assertEqual(self.production.PROTECTED_URLS, [self.production.PROTECTED_URL])
        self.assertEqual(self.preprod.PROTECTED_URLS, [self.preprod.PROTECTED_URL, self.preprod.SITE.production_health_url])

    def test_the_stage_compose_files_follow_the_kit_file(self):
        with tempfile.TemporaryDirectory() as release:
            # TRAEFIK_HOST: a site with deploy.realtime writes the web's override from it.
            command = self.preprod.compose_command(Path(release), {'TRAEFIK_ALIASES': '', 'TRAEFIK_HOST': self.preprod.SITE.default_host})
            self.assertEqual(command[-2:], ['-f', str(Path(release) / 'deploy/compose.preprod.yml')])
            self.assertIn('--project-name', command)
            self.assertEqual(command[command.index('--project-name') + 1], self.preprod.SITE.project)
            command = self.production.compose_command(Path(release), {'TRAEFIK_ALIASES': '', 'TRAEFIK_HOST': self.production.SITE.default_host})
            self.assertNotIn(str(Path(release) / 'deploy/compose.preprod.yml'), command)

    def test_production_never_gets_a_scheduled_task(self):
        self.assertEqual(self.production.schedule_units(self.production.SITE, Path('/srv/x/releases/' + 'a' * 40)), {})
        with tempfile.TemporaryDirectory() as directory, self.assertRaises(RuntimeError):
            self.production.install_schedules(self.production.SITE, {}, Path(directory), systemctl=self.fail)
        self.assertNotIn('install_schedules(SITE', self.production_main_before_stage_check())

    def production_main_before_stage_check(self):
        # The only call is behind the stage check in main().
        text = (ROOT / 'deploy' / 'release.py').read_text()
        main = text[text.index('def main():'):]
        call = main.index('install_schedules(SITE')
        guard = main.rindex("if SITE.stage != site_config.PRODUCTION:", 0, call)
        return main[:guard]

    def test_a_stage_installs_its_timers_and_removes_only_its_stale_ones(self):
        site = self.preprod.SITE
        release = Path('/srv') / site.project / 'releases' / ('b' * 40)
        units = self.preprod.schedule_units(site, release)
        name = f'{site.project}-demo-reset'
        self.assertEqual(sorted(units), [name + '.service', name + '.timer'])
        self.assertIn('OnCalendar=*-*-* 04:00 Europe/Paris', units[name + '.timer'])
        self.assertIn(f'ExecStart=/usr/bin/python3 {release}/deploy/scheduled.py demo-reset', units[name + '.service'])
        self.assertIn('Environment=DEPLOY_STAGE=preprod', units[name + '.service'])
        with tempfile.TemporaryDirectory() as directory:
            directory = Path(directory)
            marker = self.preprod.SCHEDULE_MARKER + site.project + '\n'
            (directory / f'{site.project}-old.timer').write_text(marker + '[Timer]\n')
            (directory / f'{site.project}-hand-made.timer').write_text('[Timer]\n')
            production_unit = directory / f'{self.production.SITE.project}-backup.timer'
            production_unit.write_text(self.preprod.SCHEDULE_MARKER + self.production.SITE.project + '\n')
            calls = []
            self.preprod.install_schedules(site, units, directory, systemctl=lambda *args: calls.append(args))
            self.assertEqual(sorted(p.name for p in directory.iterdir()), sorted([
                *units, f'{site.project}-hand-made.timer', production_unit.name]))
            self.assertEqual(calls, [('disable', '--now', f'{site.project}-old.timer'), ('daemon-reload',),
                                     ('enable', '--now', name + '.timer')])


class ScheduledTest(unittest.TestCase):
    def test_only_a_declared_service_of_a_stage_runs(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        config = write_config(temp.name, {'preprod': STAGE})
        base = Path(temp.name)
        (base / 'current.json').write_text(json.dumps({'sha': 'c' * 40}))
        for stage in ('production', 'preprod'):
            load_release(config, stage)
        with mock.patch.dict(os.environ, {'DEPLOY_STAGE': 'preprod'}), \
                mock.patch.object(sys.modules['site_config'], 'DEFAULT_PATH', config):
            sys.modules['release'] = load_release(config, 'preprod')
            scheduled = importlib.import_module('scheduled')
            importlib.reload(scheduled)
        site = sys.modules['release'].SITE
        self.assertEqual(scheduled.plan(site, ['scheduled.py', 'demo-reset'], base),
                         (base / 'releases' / ('c' * 40), 'demo-reset'))
        for argv in (['scheduled.py'], ['scheduled.py', 'migrate'], ['scheduled.py', 'demo-reset', 'x']):
            with self.subTest(argv=argv), self.assertRaises(ValueError):
                scheduled.plan(site, argv, base)
        production = site_config.load(config, stage='production')
        with self.assertRaises(RuntimeError):
            scheduled.plan(production, ['scheduled.py', 'demo-reset'], base)
        (base / 'current.json').write_text(json.dumps({'sha': '../x'}))
        with self.assertRaises(RuntimeError):
            scheduled.plan(site, ['scheduled.py', 'demo-reset'], base)
        sys.modules.pop('release', None)


class RunNowTest(unittest.TestCase):
    """`dispatch.py <service>` (deploy-preprod.yml, input tache): the stage's own systemd unit, now."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.config = write_config(temp.name, {'preprod': STAGE})
        self.sent = []

    def run_now(self, stage, ref, *argv, fails=False):
        loaded = sys.modules.setdefault('site_config', site_config)
        with mock.patch.dict(os.environ, {'DEPLOY_STAGE': stage, 'GITHUB_ACTIONS': 'true', 'GITHUB_REF': ref, 'GITHUB_SHA': 'a' * 40}), \
                mock.patch.object(loaded, 'DEFAULT_PATH', self.config):
            spec = importlib.util.spec_from_file_location('dispatch_now', ROOT / 'deploy' / 'dispatch.py')
            dispatch = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(dispatch)

            def execute(command, **kwargs):
                self.sent.append((command, kwargs))
                if fails:
                    raise subprocess.CalledProcessError(1, ['ssh', 'user@host', command])

            @contextlib.contextmanager
            def connection():
                yield execute

            with mock.patch.object(dispatch, 'connection', connection), contextlib.redirect_stdout(io.StringIO()) as output:
                dispatch.main(list(argv))
        return output.getvalue()

    def test_it_starts_the_unit_of_the_nightly_timer_and_nothing_else(self):
        output = self.run_now('preprod', 'refs/heads/release/2026-12-10', 'demo-reset')
        self.assertIn('demo-reset', output)
        [(command, kwargs)] = self.sent
        release = load_release(self.config, 'preprod')
        [unit] = [name for name in release.schedule_units(release.SITE, Path('/srv/x')) if name.endswith('.service')]
        # systemd never runs a unit twice at once: started by hand at 04:00, it is the same run.
        self.assertIn(f'systemctl start {unit}', command)
        # No deploy, no file sent, no second way to run the service, and only the kit's own lines shown.
        self.assertNotIn('input', kwargs)
        for other in ('docker', 'release.py', 'scheduled.py', 'tar ', 'rm '):
            self.assertNotIn(other, command)
        self.assertIn("grep -a '^Tâche planifiée'", command)
        # The job waits at least as long as the unit may run: the concurrency group stays held.
        self.assertGreater(kwargs['timeout'], 1800)

    def test_production_can_never_run_one(self):
        for argv in (['demo-reset'], ['migrate'], ['']):
            with self.subTest(argv=argv), self.assertRaises(RuntimeError):
                self.run_now('production', 'refs/heads/main', *argv)
        self.assertEqual(self.sent, [])

    def test_anything_but_a_declared_service_is_refused_before_any_connection(self):
        # An empty or mistyped name never becomes a deploy.
        for argv in ([''], ['migrate'], ['demo-reset; id'], ['demo-reset', 'x']):
            with self.subTest(argv=argv), self.assertRaises(ValueError):
                self.run_now('preprod', 'refs/heads/release/2026-12-10', *argv)
        with self.assertRaises(RuntimeError):
            self.run_now('preprod', 'refs/heads/main', 'demo-reset')
        self.assertEqual(self.sent, [])

    def test_a_failed_run_fails_the_job_without_showing_the_command(self):
        with self.assertRaises(SystemExit) as stopped:
            self.run_now('preprod', 'refs/heads/release/2026-12-10', 'demo-reset', fails=True)
        self.assertIn('demo-reset', str(stopped.exception.code))
        self.assertNotIn('user@host', str(stopped.exception.code))


if __name__ == '__main__':
    unittest.main()


def write_production_files(directory, files):
    """A configuration whose production adds these compose files (deploy.composeFiles)."""
    path = write_config(directory, {'preprod': STAGE})
    data = json.loads(path.read_text())
    data['deploy']['composeFiles'] = files
    path.write_text(json.dumps(data))
    return path


class ProductionComposeFilesTest(unittest.TestCase):
    """deploy.composeFiles: a site's own compose files for production (a Traefik router of its
    own, a limit on its paths), like a stage's. Absent, production deploys exactly as before."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)

    def test_production_reads_its_own_compose_files(self):
        config = write_production_files(self.temp.name, ['deploy/compose.limits.yml'])
        production = site_config.load(config, stage='production')
        self.assertEqual(production.compose_files, ('deploy/compose.limits.yml',))
        self.assertIn('deploy/compose.limits.yml', site_config.bundle_files(production))
        # A stage lists its own files: production's never reach it by themselves.
        self.assertEqual(site_config.load(config, stage='preprod').compose_files, ('deploy/compose.preprod.yml',))

    def test_release_adds_them_after_the_kit_file(self):
        release_module = load_release(write_production_files(self.temp.name, ['deploy/compose.limits.yml']), 'production')
        with tempfile.TemporaryDirectory() as release:
            command = release_module.compose_command(Path(release), {'TRAEFIK_ALIASES': '', 'TRAEFIK_HOST': release_module.SITE.default_host})
            self.assertEqual(command[-2:], ['-f', str(Path(release) / 'deploy/compose.limits.yml')])

    def test_invalid_production_compose_files_are_refused(self):
        for files in ['deploy/x.yml', ['compose.yml'], ['deploy/../x.yml'], [1]]:
            with self.subTest(files=files), self.assertRaises(ValueError):
                site_config.load(write_production_files(self.temp.name, files), stage='production')
