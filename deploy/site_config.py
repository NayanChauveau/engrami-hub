"""Per-site values for the deploy scripts, read from site.config.json (repository root).

Standard library only: this runs on the VPS. The consistency rules are the same as parseSite
(src/core/site.ts): a configuration edited only in part, still pointing at another site's
directory, compose project, volumes, routers or image, is refused before any deploy step.
"""
from __future__ import annotations

import base64
from dataclasses import dataclass, replace
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import quote

DEFAULT_PATH = Path(__file__).resolve().parents[1] / 'site.config.json'
SLUG = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*')
IMAGE_REPOSITORY = re.compile(r'ghcr\.io/[a-z0-9_.-]+/[a-z0-9_.-]+')
OWNER_LABEL = re.compile(r'[a-z0-9-]+\.owner')
SHA = re.compile(r'[0-9a-f]{40}')
SECRET_NAME = re.compile(r'[A-Z][A-Z0-9_]*')
# A real-money secret (STRIPE_LIVE_SECRET_KEY, STRIPE_LIVE_CONNECT_WEBHOOK_SECRET…): production only.
LIVE_SECRET = re.compile(r'(?:^|_)LIVE(?:_|$)')
# Inputs every site sends; the secrets and the optional modules below are chosen by site.config.json.
BASE_INPUTS = ('WEB_IMAGE', 'OPS_IMAGE', 'TRAEFIK_HOST', 'TRAEFIK_ALIASES', 'PUBLIC_INDEXING')
REGISTRY_INPUTS = ('GHCR_USER', 'GHCR_TOKEN')
# The publishable keys (pk_…) are public, for a payment sheet in the site's own app; never required.
PAYMENT_INPUTS = ('STRIPE_MODE', 'STRIPE_TEST_SECRET_KEY', 'STRIPE_TEST_WEBHOOK_SECRET', 'STRIPE_LIVE_SECRET_KEY', 'STRIPE_LIVE_WEBHOOK_SECRET', 'STRIPE_TEST_PUBLISHABLE_KEY', 'STRIPE_LIVE_PUBLISHABLE_KEY')
EMAIL_INPUTS = ('EMAIL_MODE', 'SMTP_URL', 'EMAIL_FROM', 'EMAIL_REPLY_TO', 'EMAIL_ALLOWED_RECIPIENTS')
# The bootstrap-admin ops job reads these; they reach its container only, never runtime.json.
BOOTSTRAP_JOB = 'bootstrap-admin'
BOOTSTRAP_INPUTS = ('BOOTSTRAP_ADMIN_EMAIL', 'BOOTSTRAP_ADMIN_NAME', 'BOOTSTRAP_ADMIN_PASSWORD')
# The realtime server (deploy.realtime, src/modules/realtime): its publish API key, the private key the
# web signs the connection tokens with (a PEM, sent as base64 of the PEM: one line), and its public
# key, which dispatch.py derives from the private one (Centrifugo only ever gets the public key).
REALTIME_INPUTS = ('REALTIME_API_KEY', 'REALTIME_TOKEN_PRIVATE_KEY', 'REALTIME_TOKEN_PUBLIC_KEY')
# Inputs the workflows hold as secrets: the public key is computed, never a secret.
REALTIME_SECRETS = REALTIME_INPUTS[:2]
# A stage's access code (src/core/http/stage-access.ts): sent and kept for a stage only, never production.
STAGE_INPUTS = ('STAGE_ACCESS_CODE',)
# Services the release manages itself: never an ops job.
RESERVED_SERVICES = ('web', 'postgres', 'data-check', 'media-init', 'media-backup')
# The kit's own files (deploy/KIT.sha256): byte-identical in every site, never a smoke extension.
KIT_FILES = ('dispatch.py', 'preflight.py', 'release.py', 'scheduled.py', 'site_config.py', 'smoke.py', 'smoke_realtime.py', 'ssh_connection.py', 'stripe_domains.py')
# A site's own smoke checks (deploy/smoke.py loads it): a module of this repository's deploy/ folder.
SMOKE_EXTENSION = re.compile(r'deploy/[a-z][a-z0-9_]*\.py')
# smoke.routes: a path of this site (no host, no query, no `//` or `..`), called as is.
SMOKE_ROUTE = re.compile(r'(?:/(?!\.\.?(?:/|$))[A-Za-z0-9_.\-]+)+')
# Deploy stages (deploy.stages): `production` always exists and is the default; any other stage is
# a copy of the site next to it (its own directory, compose project, volumes, database, routers and
# host), declared by the site. A site without deploy.stages deploys exactly as before.
PRODUCTION = 'production'
STAGE_NAME = re.compile(r'[a-z][a-z0-9]{1,15}')
# A stage's own compose file (merged after docker-compose.prod.yml): a file of this repository's deploy/ folder.
COMPOSE_FILE = re.compile(r'deploy/[a-z][a-z0-9.-]*\.ya?ml')
# Branches a stage deploys from: a prefix of the branch name (`release/`), never main.
BRANCH_PREFIX = re.compile(r'[a-z0-9][a-z0-9._-]*/')
# systemd OnCalendar, limited: a daily time, optionally with its time zone (« 04:00 Europe/Paris »).
SCHEDULE_AT = re.compile(r'(?:[01]\d|2[0-3]):[0-5]\d(?: [A-Z][A-Za-z_]+/[A-Z][A-Za-z_]+)?')
MEMORY = re.compile(r'[1-9]\d{1,4}m')


@dataclass(frozen=True)
class Timings:
    """Container swap timings (deploy/release.py rollout_web)."""
    settle_seconds: int = 5
    drain_seconds: int = 4
    health_timeout_seconds: int = 150


@dataclass(frozen=True)
class Site:
    slug: str
    port: int
    directory: Path
    project: str
    image_repository: str
    volume_owner_label: str
    database_volume: str
    media_volume: str | None
    legacy_database_volume: str | None
    db_name: str
    db_user: str
    traefik_name: str
    default_host: str
    protected_hosts: tuple
    protected_health_url: str
    ops_jobs: tuple
    required_secrets: tuple
    optional_secrets: tuple
    payments: bool
    email: bool
    quiet_window: bool
    www_redirect: bool
    timings: Timings
    # deploy.realtime: the realtime server (`realtime` service, profile of docker-compose.prod.yml).
    realtime: bool = False
    smoke_pages: tuple = ()
    smoke_extension: str | None = None
    # Paths that must never answer 500, in the image (smoke.py) and after each deploy (release.py).
    smoke_routes: tuple = ()
    # The deploy stage this Site describes (deploy.stages); the fields above are already the stage's own.
    stage: str = PRODUCTION
    # Branch prefixes a stage deploys from; production deploys from main only (deploy/dispatch.py).
    branches: tuple = ()
    compose_files: tuple = ()
    # ({'service': ..., 'at': ...}, ...): systemd timers deploy/release.py installs for a stage, never production.
    schedules: tuple = ()
    # Health URL of this site's production, checked before and after a stage deploy (never touched).
    production_health_url: str | None = None
    # Container memory limits ({'web': '768m', 'postgres': '256m'}), compose defaults otherwise.
    memory: tuple = ()
    # Every compose file a stage may use, all stages together: dispatch.py sends them in the bundle.
    all_compose_files: tuple = ()
    # deploy.productionOnlySecrets: optional secrets a stage never receives, besides every *_LIVE_* one.
    production_only_secrets: tuple = ()
    # requests.bodyLimits: the paths a site lets receive more than 1 MB (the web limits each itself);
    # Traefik's cap on /api/ leaves them out (audit B9).
    body_limit_paths: tuple = ()
    # requests.streamRoutes' public addresses (/api/publish): Traefik rewrites each to its route
    # under /api/envois/, which reads its own body; out of the cap on /api/ too.
    stream_public_paths: tuple = ()
    # requests.streamRoutes' own paths (/api/envois/publish) and requests.streamMiddlewares (the
    # site's Traefik middlewares, a rate bucket): router <site>-stream takes the routes under both
    # addresses, so that a middleware of the site cannot be skipped by the address under /api/envois/.
    stream_paths: tuple = ()
    stream_middlewares: tuple = ()


def _check(ok: bool, key: str) -> None:
    if not ok:
        raise ValueError(f'site.config.json : {key} incohérent')


TIMING_KEYS = {'settleSeconds': 'settle_seconds', 'drainSeconds': 'drain_seconds', 'healthTimeoutSeconds': 'health_timeout_seconds'}


def _timings(value) -> Timings:
    _check(isinstance(value, dict) and set(value) <= set(TIMING_KEYS), 'deploy.timings')
    for seconds in value.values():
        _check(type(seconds) is int and 1 <= seconds <= 900, 'deploy.timings')
    return Timings(**{TIMING_KEYS[key]: seconds for key, seconds in value.items()})


def _names(value, pattern, key) -> tuple:
    _check(isinstance(value, list) and len(set(value)) == len(value), key)
    _check(all(isinstance(name, str) and pattern.fullmatch(name) for name in value), key)
    return tuple(value)


def _deploy_secrets(value, key) -> tuple:
    """Secret names a deploy may carry: never a switch of the suite's local production build
    (*_LOCAL_PRODUCTION, honoured for a loopback APP_URL only; série 62)."""
    names = _names(value, SECRET_NAME, key)
    _check(not any(name.endswith('_LOCAL_PRODUCTION') for name in names), key)
    return names


def _smoke(value) -> dict:
    """smoke: the pages deploy/smoke.py fetches (each must contain its text), the optional extension,
    and the optional routes that must never answer 500 (an API file that fails to load in the image
    answers 500 for all its routes while the pages still work)."""
    _check(isinstance(value, dict) and set(value) <= {'pages', 'extension', 'routes'}, 'smoke')
    pages = value.get('pages')
    _check(isinstance(pages, list) and len(pages) > 0, 'smoke.pages')
    for page in pages:
        _check(isinstance(page, dict) and set(page) == {'path', 'contains'}, 'smoke.pages')
        _check(isinstance(page['path'], str) and page['path'].startswith('/'), 'smoke.pages')
        _check(isinstance(page['contains'], str) and page['contains'] != '', 'smoke.pages')
    extension = value.get('extension')
    _check(extension is None or (isinstance(extension, str) and SMOKE_EXTENSION.fullmatch(extension) is not None
                                 and extension.split('/')[1] not in KIT_FILES), 'smoke.extension')
    routes = value.get('routes', [])
    _check(isinstance(routes, list) and len(set(map(str, routes))) == len(routes), 'smoke.routes')
    _check(all(isinstance(path, str) and SMOKE_ROUTE.fullmatch(path) for path in routes), 'smoke.routes')
    return {'smoke_pages': tuple(dict(page) for page in pages), 'smoke_extension': extension,
            'smoke_routes': tuple(routes)}


def _compose_files(value, where: str) -> tuple:
    """Compose files of the site (deploy/*.yml), added after docker-compose.prod.yml."""
    _check(isinstance(value, list) and all(isinstance(f, str) and COMPOSE_FILE.fullmatch(f) and '..' not in f for f in value), where)
    return tuple(value)


def _stages(value) -> dict:
    """deploy.stages: {name: {defaultHost, branches, composeFiles?, schedules?, memory?}}."""
    _check(isinstance(value, dict), 'deploy.stages')
    stages = {}
    for name, stage in value.items():
        _check(isinstance(name, str) and STAGE_NAME.fullmatch(name) is not None and name != PRODUCTION, 'deploy.stages')
        _check(isinstance(stage, dict) and set(stage) <= {'defaultHost', 'branches', 'composeFiles', 'schedules', 'memory'}, f'deploy.stages.{name}')
        host = stage.get('defaultHost')
        _check(isinstance(host, str) and host != '', f'deploy.stages.{name}.defaultHost')
        branches = stage.get('branches')
        _check(isinstance(branches, list) and branches and all(isinstance(b, str) and BRANCH_PREFIX.fullmatch(b) for b in branches), f'deploy.stages.{name}.branches')
        files = _compose_files(stage.get('composeFiles', []), f'deploy.stages.{name}.composeFiles')
        schedules = stage.get('schedules', [])
        _check(isinstance(schedules, list), f'deploy.stages.{name}.schedules')
        for schedule in schedules:
            _check(isinstance(schedule, dict) and {'service', 'at'} <= set(schedule) <= {'service', 'at', 'firstDeploy'}
                   and isinstance(schedule.get('firstDeploy', False), bool), f'deploy.stages.{name}.schedules')
            _check(isinstance(schedule['service'], str) and SLUG.fullmatch(schedule['service']) is not None
                   and schedule['service'] not in RESERVED_SERVICES, f'deploy.stages.{name}.schedules')
            _check(isinstance(schedule['at'], str) and SCHEDULE_AT.fullmatch(schedule['at']) is not None, f'deploy.stages.{name}.schedules')
        _check(len({s['service'] for s in schedules}) == len(schedules), f'deploy.stages.{name}.schedules')
        memory = stage.get('memory', {})
        _check(isinstance(memory, dict) and set(memory) <= {'web', 'postgres'}
               and all(isinstance(v, str) and MEMORY.fullmatch(v) for v in memory.values()), f'deploy.stages.{name}.memory')
        stages[name] = {'host': host, 'branches': tuple(branches), 'compose_files': files,
                        'schedules': tuple(dict(s) for s in schedules), 'memory': tuple(sorted(memory.items()))}
    return stages


def _for_stage(site: Site, name: str, stages: dict) -> Site:
    """The Site of a stage: every name of the production site, suffixed with the stage, never shared."""
    if name == PRODUCTION:
        return site
    if name not in stages:
        raise ValueError(f'site.config.json : étage de déploiement inconnu {name!r}')
    stage = stages[name]
    _check(stage['host'] != site.default_host and stage['host'] not in site.protected_hosts, f'deploy.stages.{name}.defaultHost')
    own = f'{site.slug}-{name}'
    return replace(
        site,
        stage=name,
        directory=Path(f'/srv/{own}'),
        project=own,
        traefik_name=own,
        database_volume=f'{own}-pgdata',
        media_volume=f'{own}-media' if site.media_volume is not None else None,
        legacy_database_volume=None,
        db_name=f'{site.db_name}_{name}',
        default_host=stage['host'],
        # Production's own host is out of reach of a stage deploy, like the neighbouring sites.
        protected_hosts=(*site.protected_hosts, site.default_host, 'www.' + site.default_host),
        production_health_url=f'https://{site.default_host}/api/health',
        branches=stage['branches'],
        compose_files=stage['compose_files'],
        schedules=stage['schedules'],
        memory=stage['memory'],
    )


def load(path: Path | None = None, stage: str | None = None) -> Site:
    """The site, as the stage `stage` (default: DEPLOY_STAGE, else production) deploys it."""
    data = json.loads((path or DEFAULT_PATH).read_text(encoding='utf-8'))
    try:
        slug = data['slug']
        deploy = data['deploy']
        volumes = deploy['volumes']
        flags = {key: deploy[key] for key in ('quietWindow', 'wwwRedirect')}
        flags.update({key: deploy.get(key, False) for key in ('payments', 'email', 'realtime')})
        for key, value in flags.items():
            _check(isinstance(value, bool), f'deploy.{key}')
        site = Site(
            slug=slug,
            port=data['app']['port'],
            directory=Path(deploy['directory']),
            project=deploy['composeProject'],
            image_repository=deploy['imageRepository'],
            volume_owner_label=deploy['volumeOwnerLabel'],
            database_volume=volumes['database'],
            media_volume=volumes['media'],
            legacy_database_volume=volumes['legacyDatabase'],
            db_name=deploy['database']['name'],
            db_user=deploy['database']['user'],
            traefik_name=deploy['traefikName'],
            default_host=deploy['defaultHost'],
            protected_hosts=tuple(deploy['protectedHosts']),
            protected_health_url=deploy['protectedHealthUrl'],
            ops_jobs=_names(deploy['opsJobs'], SLUG, 'deploy.opsJobs'),
            required_secrets=_names(deploy.get('requiredSecrets', ['POSTGRES_PASSWORD']), SECRET_NAME, 'deploy.requiredSecrets'),
            optional_secrets=_deploy_secrets(deploy.get('optionalSecrets', []), 'deploy.optionalSecrets'),
            production_only_secrets=_names(deploy.get('productionOnlySecrets', []), SECRET_NAME, 'deploy.productionOnlySecrets'),
            payments=flags['payments'],
            email=flags['email'],
            quiet_window=flags['quietWindow'],
            www_redirect=flags['wwwRedirect'],
            realtime=flags['realtime'],
            timings=_timings(deploy.get('timings', {})),
            # Production's own compose files (a router, a limit of the site); a stage lists its own.
            compose_files=_compose_files(deploy.get('composeFiles', []), 'deploy.composeFiles'),
            body_limit_paths=_body_limit_paths(data),
            stream_public_paths=_stream_public_paths(data),
            stream_paths=_stream_paths(data),
            stream_middlewares=_stream_middlewares(data),
            **_smoke(data.get('smoke')),
        )
        stages = _stages(deploy.get('stages', {}))
    except (KeyError, TypeError) as error:
        raise ValueError(f'site.config.json : clé manquante {error}') from None
    _check(isinstance(slug, str) and SLUG.fullmatch(slug) is not None, 'slug')
    _check(isinstance(site.port, int) and 1024 <= site.port <= 65535, 'app.port')
    _check(str(site.directory) == f'/srv/{slug}', 'deploy.directory')
    _check(site.project == f'{slug}-prod', 'deploy.composeProject')
    _check(site.traefik_name == slug, 'deploy.traefikName')
    _check(IMAGE_REPOSITORY.fullmatch(site.image_repository) is not None, 'deploy.imageRepository')
    _check(OWNER_LABEL.fullmatch(site.volume_owner_label) is not None, 'deploy.volumeOwnerLabel')
    _check(isinstance(site.database_volume, str), 'deploy.volumes')
    for volume in (site.database_volume, site.media_volume, site.legacy_database_volume):
        _check(volume is None or volume.startswith(f'{site.project}-'), 'deploy.volumes')
    _check(bool(site.db_name) and bool(site.db_user), 'deploy.database')
    _check(site.default_host not in site.protected_hosts, 'deploy.defaultHost')
    _check(not set(site.ops_jobs) & set(RESERVED_SERVICES), 'deploy.opsJobs')
    # The kit builds DATABASE_URL from POSTGRES_PASSWORD; a secret name never shadows another input.
    _check('POSTGRES_PASSWORD' in site.required_secrets, 'deploy.requiredSecrets')
    others = set(BASE_INPUTS + REGISTRY_INPUTS + PAYMENT_INPUTS + EMAIL_INPUTS + BOOTSTRAP_INPUTS + STAGE_INPUTS + REALTIME_INPUTS)
    _check(not set(site.required_secrets) & others, 'deploy.requiredSecrets')
    _check(not set(site.optional_secrets) & (others | set(site.required_secrets)), 'deploy.optionalSecrets')
    # A stage needs every required secret: only an optional one can be kept for production.
    _check(set(site.production_only_secrets) <= set(site.optional_secrets), 'deploy.productionOnlySecrets')
    site = replace(site, all_compose_files=tuple(sorted({*site.compose_files, *(f for s in stages.values() for f in s['compose_files'])})))
    name = stage or os.environ.get('DEPLOY_STAGE') or PRODUCTION
    _check(name == PRODUCTION or STAGE_NAME.fullmatch(name) is not None, 'DEPLOY_STAGE')
    return _for_stage(site, name, stages)


def production_only(name: str, site: Site) -> bool:
    """A secret no stage receives: every *_LIVE_* one (real money), and deploy.productionOnlySecrets."""
    return LIVE_SECRET.search(name) is not None or name in site.production_only_secrets


def input_keys(site: Site) -> list:
    """Names dispatch.py sends to release.py, the only ones release.py accepts.

    A stage never sends nor accepts a production-only secret (production_only).
    """
    keys = [*BASE_INPUTS, *site.required_secrets, *site.optional_secrets]
    if site.payments:
        keys += PAYMENT_INPUTS
    if site.email:
        keys += EMAIL_INPUTS
    if site.realtime:
        keys += REALTIME_INPUTS
    if BOOTSTRAP_JOB in site.ops_jobs:
        keys += BOOTSTRAP_INPUTS
    if site.stage != PRODUCTION:
        keys += STAGE_INPUTS
        keys = [key for key in keys if not production_only(key, site)]
    return keys + list(REGISTRY_INPUTS)


def realtime_keys(private, openssl=None):
    """(private, public) of the realtime server (deploy.realtime), each as base64 of its PEM: one line.

    The secret REALTIME_TOKEN_PRIVATE_KEY holds the PEM as generated (or already its base64); the
    public key is derived from it here, on the runner (dispatch.py, preflight.py; never on the VPS), so the workflows hold one key, not two.
    Empty in, empty out: release.py then refuses the deploy, by name.
    """
    text = (private or '').strip()
    if not text:
        return '', ''
    if not text.startswith('-----BEGIN'):
        try:
            text = base64.b64decode(text, validate=True).decode().strip()
        except ValueError:
            raise ValueError('REALTIME_TOKEN_PRIVATE_KEY illisible : PEM ou base64 du PEM attendu.') from None
    openssl = openssl or (lambda pem: subprocess.run(['openssl', 'pkey', '-pubout'], input=pem.encode(), check=True, capture_output=True).stdout.decode())
    try:
        public = openssl(text + '\n')
    except subprocess.CalledProcessError:
        raise ValueError('REALTIME_TOKEN_PRIVATE_KEY illisible : PEM ou base64 du PEM attendu.') from None
    encode = lambda pem: base64.b64encode(pem.strip().encode() + b'\n').decode()
    return encode(text), encode(public)


# A path of the site, safe inside a Traefik rule: no backtick, quote, space or parenthesis.
BODY_LIMIT_PATH = re.compile(r'/[A-Za-z0-9/._~-]*')
# The kit's routes that receive files (STARTER.md, « Envois de fichiers »): never capped here.
KIT_UPLOAD_PREFIXES = ('/api/envois/', '/api/media')


def _body_limit_paths(data) -> tuple:
    """requests.bodyLimits' paths (site.config.json), each checked before it enters a rule."""
    limits = (data.get('requests') or {}).get('bodyLimits') or []
    _check(isinstance(limits, list), 'requests.bodyLimits')
    paths = tuple(limit.get('path') if isinstance(limit, dict) else None for limit in limits)
    _check(all(isinstance(path, str) and BODY_LIMIT_PATH.fullmatch(path) for path in paths), 'requests.bodyLimits')
    return paths


# A route's public address under /api/ (never /api/envois/ itself), rewritten to /api/envois/<rest>.
STREAM_PUBLIC_PATH = re.compile(r'/api/(?!envois/)[A-Za-z0-9/._~-]+')


def _stream_public_paths(data) -> tuple:
    """requests.streamRoutes' public addresses, each checked before it enters a rule."""
    routes = (data.get('requests') or {}).get('streamRoutes') or []
    _check(isinstance(routes, list), 'requests.streamRoutes')
    publics = []
    for route in routes:
        _check(isinstance(route, dict) and isinstance(route.get('path'), str), 'requests.streamRoutes')
        public = route.get('public')
        if public is None:
            continue
        _check(isinstance(public, str) and STREAM_PUBLIC_PATH.fullmatch(public)
               and route['path'] == '/api/envois/' + public[len('/api/'):], 'requests.streamRoutes')
        publics.append(public)
    return tuple(publics)


def _path_rule(path: str) -> str:
    """A path and what is under it, never its neighbours: /api/publish takes /api/publish/fr, not
    /api/publisher (Traefik's PathPrefix alone would). A path ending in / is already a folder."""
    if path.endswith('/'):
        return f'PathPrefix(`{path}`)'
    return f'(Path(`{path}`) || PathPrefix(`{path}/`))'


STREAM_PATH = re.compile(r'/api/envois/[A-Za-z0-9/._~-]+')
# A middleware of the site, by its name after `<site>-` (defined in its own compose file).
STREAM_MIDDLEWARE = re.compile(r'[a-z0-9][a-z0-9-]{0,40}')


def _stream_paths(data) -> tuple:
    """requests.streamRoutes' own paths, each checked before it enters a rule."""
    routes = (data.get('requests') or {}).get('streamRoutes') or []
    paths = tuple(route.get('path') for route in routes if isinstance(route, dict))
    for path in paths:
        _check(isinstance(path, str) and STREAM_PATH.fullmatch(path), 'requests.streamRoutes')
    return paths


def _stream_middlewares(data) -> tuple:
    """requests.streamMiddlewares: names of the site's own middlewares, after `<site>-`."""
    names = (data.get('requests') or {}).get('streamMiddlewares') or []
    _check(isinstance(names, list) and len(names) <= 5, 'requests.streamMiddlewares')
    for name in names:
        _check(isinstance(name, str) and STREAM_MIDDLEWARE.fullmatch(name), 'requests.streamMiddlewares')
    _check(not names or _stream_paths(data), 'requests.streamMiddlewares')
    return tuple(names)


def compose_env(site: Site) -> dict:
    """Values docker-compose.prod.yml interpolates."""
    values = {
        'SITE_TRAEFIK_NAME': site.traefik_name,
        'SITE_PORT': str(site.port),
        'SITE_DB_NAME': site.db_name,
        'SITE_DB_USER': site.db_user,
        'SITE_VOLUME_DATABASE': site.database_volume,
        'SITE_STAGE': site.stage,
        # Traefik caps /api/ bodies (1 MB) but on the routes that receive files: the kit's, and the
        # site's own (requests.bodyLimits), which the web limits itself.
        'API_BODY_EXCEPT': ''.join(f' && !{_path_rule(path)}'
                                   for path in (*KIT_UPLOAD_PREFIXES, *site.body_limit_paths, *site.stream_public_paths)),
    }
    # The routes read as a stream (router <site>-stream): their own paths under /api/envois/ and their
    # public addresses, which Traefik rewrites to them; the site's middlewares (a rate bucket) on
    # both. No stream route, no rule.
    if site.stream_paths or site.stream_public_paths:
        values['STREAM_RULE'] = ' || '.join(
            _path_rule(path) for path in (*site.stream_public_paths, *site.stream_paths))
    if site.stream_public_paths:
        names = '|'.join(re.escape(path[len('/api/'):]) for path in site.stream_public_paths)
        values['STREAM_PUBLIC_REGEX'] = f'^/api/({names})(/.*)?$'
    if site.stream_middlewares:
        values['STREAM_MIDDLEWARES'] = ''.join(f',{site.traefik_name}-{name}' for name in site.stream_middlewares)
    # Only a stage that sets them: docker-compose.prod.yml keeps its own limits otherwise.
    for name, value in site.memory:
        values[f'SITE_MEMORY_{name.upper()}'] = value
    # A site without media has no media volume in its compose file.
    if site.media_volume is not None:
        values['SITE_VOLUME_MEDIA'] = site.media_volume
    return values


def image_pattern(site: Site) -> re.Pattern:
    return re.compile(re.escape(site.image_repository) + r':[0-9a-f]{40}')


def bundle_files(site: Site) -> list:
    """The regular files dispatch.py sends to the VPS: the kit's, then every stage's compose files."""
    return ['docker-compose.prod.yml', 'deploy/release.py', 'deploy/scheduled.py', 'deploy/site_config.py',
            'site.config.json', *site.all_compose_files]


def release_name(script: Path, site: Site) -> str:
    """The release (commit) a deploy script runs from: <directory>/releases/<sha>/deploy/<file>."""
    parts = Path(script).parts
    if len(parts) < 4 or parts[-2] != 'deploy':
        raise RuntimeError('Chemin de release invalide.')
    release = Path(*parts[:-2])
    if release.parent != site.directory / 'releases' or not SHA.fullmatch(release.name):
        raise RuntimeError('Chemin de release invalide.')
    return release.name


def database_url(site: Site, password: str) -> str:
    return f'postgresql://{site.db_user}:{quote(password, safe="")}@postgres:5432/{site.db_name}'


def remote_values(site: Site) -> dict:
    """What a function sent over SSH needs to know about the site (JSON-serialisable)."""
    return {
        'directory': str(site.directory),
        'project': site.project,
        'db_name': site.db_name,
        'db_user': site.db_user,
        'media': site.media_volume is not None,
        'compose_env': compose_env(site),
    }


def deploy_environ(environ, site: Site) -> dict:
    """The CI environment the deploy scripts read.

    The workflows name every secret one by one, the site's own included (scripts/workflow-secrets.mjs
    writes them from deploy.requiredSecrets and optionalSecrets): never the whole `secrets` context.
    A SITE_SECRETS left by an older workflow is dropped, never read. Outside production, every
    production-only secret is emptied here too (production_only), whatever the workflow gave.
    """
    merged = {key: value for key, value in environ.items() if key != 'SITE_SECRETS'}
    if site.stage != PRODUCTION:
        for key in merged:
            if production_only(key, site):
                merged[key] = ''
    return merged


def public_host(env, site: Site) -> str:
    if site.stage != PRODUCTION:
        # A stage never falls back to the production host.
        return env.get('TRAEFIK_HOST') or site.default_host
    return env.get('TRAEFIK_HOST') or env.get('PRODUCTION_HOST') or site.default_host


def deploy_ref_allowed(ref: str, site: Site) -> bool:
    """Production deploys from main only; a stage from its own branch prefixes only, never main."""
    if site.stage == PRODUCTION:
        return ref == 'refs/heads/main'
    branch = ref.removeprefix('refs/heads/') if ref.startswith('refs/heads/') else None
    return bool(branch) and any(branch.startswith(prefix) and len(branch) > len(prefix) for prefix in site.branches)


if __name__ == '__main__':
    if sys.argv[1:] == ['host']:
        print(public_host(os.environ, load()))
    else:
        sys.exit('Usage : python3 deploy/site_config.py host')
