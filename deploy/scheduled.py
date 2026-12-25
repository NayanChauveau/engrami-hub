#!/usr/bin/env python3
"""Run on the VPS by a systemd timer that deploy/release.py installs for a stage (deploy.stages).

`python3 deploy/scheduled.py <service>`: runs that ops service of the stage's current release
(`docker compose run --rm`), with the settings the last deploy saved (runtime.json). A service
the stage does not declare in its schedules is refused; production has no schedule at all.
"""
import json
import os
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import release  # noqa: E402
import site_config  # noqa: E402


def plan(site, argv, base):
    """The release directory and service to run, or an error before anything runs."""
    if site.stage == site_config.PRODUCTION:
        raise RuntimeError('Aucune tâche planifiée en production.')
    if len(argv) != 2 or argv[1] not in {schedule['service'] for schedule in site.schedules}:
        raise ValueError('Tâche planifiée inconnue de cet étage.')
    current = json.loads((base / 'current.json').read_text())
    sha = str(current.get('sha'))
    if not release.RELEASE_NAME.fullmatch(sha):
        raise RuntimeError('current.json invalide.')
    return base / 'releases' / sha, argv[1]


def main(argv):
    site = release.SITE
    directory, service = plan(site, argv, release.BASE)
    values = json.loads((release.BASE / 'runtime.json').read_text())
    env = {**os.environ, **values, **site_config.compose_env(site)}
    command = release.compose_command(directory, values)
    subprocess.run([*command, 'run', '--rm', '-T', '--no-deps', service], env=env, check=True)
    print(f'Tâche planifiée {service} terminée.')


if __name__ == '__main__':
    try:
        main(sys.argv)
    except Exception as error:
        # Never print the settings (secrets): the error's type and message only.
        print(f'Tâche planifiée arrêtée ({type(error).__name__}: {error}).', file=sys.stderr)
        sys.exit(1)
