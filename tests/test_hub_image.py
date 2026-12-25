"""Engrami hub: what the web image adds to the starter's (README, « Écarts avec l'image du starter »).

The engrami checker (Python 3.13 without pip, the vendored library in /opt/engrami) and the
hub-files volume, the only disk path the web container writes besides the media. The volume, its
HUB_DATA_DIR and the publish route's rate limit are the site's compose file (deploy/compose.hub.yml,
site.config.json deploy.composeFiles), added after the kit's docker-compose.prod.yml; these checks
read the files only. The image's additions are the site's Dockerfile.site, built by the CI on the
kit's production image (BASE); the kit's Dockerfile and its ops image stay as they are.
"""
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KIT_COMPOSE = (ROOT / 'docker-compose.prod.yml').read_text(encoding='utf-8')
COMPOSE = (ROOT / 'deploy' / 'compose.hub.yml').read_text(encoding='utf-8')
SITE_CONFIG = json.loads((ROOT / 'site.config.json').read_text(encoding='utf-8'))
DOCKERFILE = (ROOT / 'Dockerfile.site').read_text(encoding='utf-8')
KIT_DOCKERFILE = (ROOT / 'Dockerfile').read_text(encoding='utf-8')
VENDOR = ROOT / 'vendor' / 'engrami'


def stage(name, dockerfile=None):
    match = re.search(rf'^FROM \S+ AS {name}\n(.*?)(?=^FROM |\Z)', dockerfile or DOCKERFILE, re.M | re.S)
    assert match, name
    return match.group(1)


def service(name, compose=None):
    match = re.search(rf'^  {name}:\n((?:(?:    .*)?\n)*)', compose or COMPOSE, re.M)
    assert match, name
    return match.group(1)


class HubImageTest(unittest.TestCase):
    def test_python_comes_pinned_and_without_pip(self):
        self.assertRegex(DOCKERFILE, r'(?m)^FROM python:3\.13\.\d+-slim-bookworm@sha256:[0-9a-f]{64} AS python$')
        self.assertNotRegex(DOCKERFILE, r'pip install|apt-get install')
        self.assertIn('site-packages/pip*', stage('python'))
        self.assertIn('ensurepip', stage('python'))

    def test_python_keeps_only_extensions_it_can_load(self):
        python = stage('python')
        # Their shared libraries (OpenSSL, SQLite, ncurses, readline, gdbm) are not in the runtime.
        for extension in ('_ssl.', '_hashlib.', '_sqlite3.', '_curses', 'readline.', '_gdbm.', '_test'):
            self.assertIn(f'lib-dynload/{extension}', python, extension)
        self.assertIn('compileall -q --invalidation-mode unchecked-hash /usr/local/lib/python3.13 /opt/engrami/engrami', python)
        # The build fails on an extension whose library is missing.
        self.assertIn("if ldd \"$file\" | grep -q 'not found'", stage('production'))

    def test_web_image_runs_the_vendored_checker(self):
        production = stage('production')
        self.assertIn('COPY vendor/engrami/engrami /opt/engrami/engrami', stage('python'))
        self.assertIn('COPY --from=python /opt/engrami /opt/engrami', production)
        self.assertIn('PYTHONPATH=/opt/engrami', production)
        self.assertIn('HUB_DATA_DIR=/data/hub', production)
        self.assertIn('COPY content ./content', production)
        self.assertIn('chown app:app /data/hub', production)
        # Built on the kit's production image, back to its user at the end.
        self.assertRegex(DOCKERFILE, r'(?m)^ARG BASE$')
        self.assertRegex(DOCKERFILE, r'(?m)^FROM \$\{BASE\} AS production$')
        self.assertTrue(DOCKERFILE.rstrip().endswith('USER app'))
        # The ops image (the kit's) never needs Python.
        self.assertNotIn('python', stage('ops', KIT_DOCKERFILE))

    def test_vendored_library_is_complete_and_traced(self):
        source = (VENDOR / 'SOURCE').read_text(encoding='utf-8')
        self.assertRegex(source, r'^NayanChauveau/engrami [0-9a-f]{40} cli/src/engrami\n$')
        for name in ('__init__.py', '__main__.py', 'cli.py', 'py.typed', 'format/check.py'):
            self.assertTrue((VENDOR / 'engrami' / name).is_file(), name)
        ignored = (ROOT / '.dockerignore').read_text(encoding='utf-8').split()
        self.assertFalse(any(entry.strip('/') in ('vendor', 'vendor/engrami') for entry in ignored))

    def test_web_writes_only_the_hub_volume_besides_the_media(self):
        # The kit keeps the web container read-only; the site's file only adds the hub's volume.
        self.assertIn('    read_only: true\n', service('web', KIT_COMPOSE))
        self.assertEqual(SITE_CONFIG['deploy']['composeFiles'], ['deploy/compose.hub.yml'])
        web = service('web')
        self.assertIn('      HUB_DATA_DIR: /data/hub\n', web)
        self.assertIn('    volumes:\n      - media:/app/storage/media\n      - hub-files:/data/hub\n', web)
        self.assertRegex(COMPOSE, r'(?m)^  hub-files:\n')
        self.assertNotIn('read_only', web)

    def label(self, key):
        match = re.search(re.escape('traefik.http.' + key + '=') + r"(.+)'", COMPOSE)
        self.assertIsNotNone(match, key)
        return match.group(1)

    def test_publish_router_has_its_own_rate_limit(self):
        # Deck publishing has its own router and per-IP bucket, never the auth one.
        router = 'routers.${SITE_TRAEFIK_NAME}-publish'
        self.assertIn('PathPrefix(`/api/publish/`)', self.label(f'{router}.rule'))
        self.assertIn('Host(`${TRAEFIK_HOST', self.label(f'{router}.rule'))
        self.assertEqual(self.label(f'{router}.priority'), '1000')
        self.assertEqual(self.label(f'{router}.entrypoints'), 'websecure')
        self.assertEqual(self.label(f'{router}.tls.certresolver'), 'le')
        self.assertEqual(
            self.label(f'{router}.middlewares'),
            '${SITE_TRAEFIK_NAME}-noindex,${SITE_TRAEFIK_NAME}-publish-ratelimit,${SITE_TRAEFIK_NAME}-stream-path',
        )
        # Rewritten to the route read as a stream (the kit's middleware, requests.streamRoutes).
        self.assertIn('stream-path.replacepathregex.regex=', KIT_COMPOSE)
        limit = 'middlewares.${SITE_TRAEFIK_NAME}-publish-ratelimit.ratelimit'
        self.assertEqual(self.label(f'{limit}.average'), '30')
        self.assertEqual(self.label(f'{limit}.period'), '1m')
        self.assertEqual(self.label(f'{limit}.burst'), '10')

    def test_publish_is_not_in_the_auth_bucket(self):
        auth_rule = re.search(r'routers\.\$\{SITE_TRAEFIK_NAME\}-auth\.rule=(.+)', KIT_COMPOSE).group(1)
        self.assertNotIn('/api/publish', auth_rule)

if __name__ == '__main__':
    unittest.main()
