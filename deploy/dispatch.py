#!/usr/bin/env python3
"""Runner-side deployment transport. No remote Git checkout and no shell secrets."""
import io
import json
import os
from pathlib import Path
import re
import shlex
import stat
import subprocess
import sys
import tarfile
from ssh_connection import connection
import site_config

SITE = site_config.load()
# Everything release.py needs on the VPS: it reads the site configuration next to itself. The
# archive holds exactly these regular files (allow-list) and the deploy input.
BUNDLE = site_config.bundle_files(SITE)
# A release that outlives this is cut: the job then fails instead of hanging until its own limit.
REMOTE_TIMEOUT_SECONDS = 900
# Longer than a scheduled task may run (TimeoutStartSec, release.py schedule_units): the job, and the
# concurrency group it holds, never ends before the task.
TASK_TIMEOUT_SECONDS = 1860


def archive(root, payload, files=BUNDLE):
    """The release archive: allow-listed regular files of `root`, then deploy-input.json (mode 600).

    A symlink, a directory or a path outside the allow-list is refused before anything is sent.
    """
    bundle = io.BytesIO()
    with tarfile.open(fileobj=bundle, mode='w:gz') as tar:
        for file in files:
            if file not in BUNDLE:
                raise ValueError('Fichier hors de la liste autorisée du déploiement.')
            if not stat.S_ISREG(os.lstat(Path(root) / file).st_mode):
                raise ValueError('Fichier de déploiement qui n’est pas un fichier ordinaire.')
            tar.add(Path(root) / file, arcname=file, recursive=False)
        info = tarfile.TarInfo('deploy-input.json')
        info.size = len(payload)
        info.mode = 0o600
        tar.addfile(info, io.BytesIO(payload))
    return bundle.getvalue()


def run_task(argv):
    """`dispatch.py <service>`: runs a scheduled task of the stage now, on the release already deployed.

    It starts the systemd unit of the task's own timer (release.py, schedule_units), so the same
    command (scheduled.py, with its refusals), and never twice at once: systemd joins a run already
    going. Production has no schedule and no unit. Only scheduled.py's own lines are shown.
    """
    if SITE.stage == site_config.PRODUCTION:
        raise RuntimeError('Aucune tâche planifiée en production.')
    if len(argv) != 1 or argv[0] not in {schedule['service'] for schedule in SITE.schedules}:
        raise ValueError('Tâche planifiée inconnue de cet étage : rien n’est lancé.')
    unit = shlex.quote(f'{SITE.project}-{argv[0]}.service')
    command = (f'start=$(date +%s); systemctl start {unit}; code=$?; journalctl --sync; '
               f'journalctl -u {unit} --since "@$start" -o cat --no-pager | grep -a \'^Tâche planifiée\'; exit $code')
    with connection() as execute:
        try:
            execute(command, timeout=TASK_TIMEOUT_SECONDS)
        except subprocess.SubprocessError:
            raise SystemExit(f'Tâche {argv[0]} en échec sur l’étage {SITE.stage}. Détail sur le serveur : journalctl -u {unit}') from None
    print(f'Tâche {argv[0]} réussie sur l’étage {SITE.stage}, sans déploiement.')


def main(argv=()):
    if os.environ.get('GITHUB_ACTIONS') != 'true' or not site_config.deploy_ref_allowed(os.environ.get('GITHUB_REF', ''), SITE):
        raise RuntimeError('Déploiement autorisé uniquement depuis la CI de main (production) ou des branches de l’étage.')
    if argv:
        return run_task(argv)
    sha = os.environ['GITHUB_SHA']
    if not re.fullmatch('[0-9a-f]{40}', sha):
        raise ValueError('SHA invalide.')
    with connection() as execute:
        environ = site_config.deploy_environ(os.environ, SITE)
        inputs = {key: environ.get(key, '') for key in site_config.input_keys(SITE)}
        inputs['TRAEFIK_HOST'] = site_config.public_host(environ, SITE)
        if SITE.realtime:
            inputs['REALTIME_TOKEN_PRIVATE_KEY'], inputs['REALTIME_TOKEN_PUBLIC_KEY'] = site_config.realtime_keys(inputs['REALTIME_TOKEN_PRIVATE_KEY'])
        bundle = archive('.', json.dumps(inputs).encode())
        directory = f'{SITE.directory}/releases/{sha}'
        # Only validated paths enter the command; secrets travel as tar stdin bytes. A dropped SSH
        # session must not stop the release halfway: the remote shell ignores SIGPIPE and SIGHUP.
        command = f"trap '' PIPE HUP; umask 077; mkdir -p {shlex.quote(directory)} && trap {shlex.quote('rm -f ' + directory + '/deploy-input.json')} EXIT; tar -xzf - -C {shlex.quote(directory)} && DEPLOY_STAGE={shlex.quote(SITE.stage)} python3 {shlex.quote(directory + '/deploy/release.py')}"
        execute(command, input=bundle, timeout=REMOTE_TIMEOUT_SECONDS)


if __name__ == '__main__':
    main(sys.argv[1:])
