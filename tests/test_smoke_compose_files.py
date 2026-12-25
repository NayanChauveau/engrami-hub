"""Point 4 of the sites going up to prochaine: the smoke run renders the site's own Compose files
(deploy.composeFiles) as production does (deploy/release.py), after the kit's."""
import dataclasses
import sys
import unittest
from pathlib import Path

DEPLOY = Path(__file__).resolve().parent.parent / 'deploy'
sys.path.insert(0, str(DEPLOY))

import smoke  # noqa: E402
import site_config  # noqa: E402


class SiteComposeFiles(unittest.TestCase):
    def test_none_without_compose_files(self):
        site = dataclasses.replace(site_config.load(), compose_files=())
        self.assertEqual(smoke.site_compose_args(site), [])

    def test_each_file_in_order(self):
        site = dataclasses.replace(site_config.load(), compose_files=('deploy/hub.yml', 'deploy/worker.yml'))
        self.assertEqual(smoke.site_compose_args(site), ['-f', 'deploy/hub.yml', '-f', 'deploy/worker.yml'])


if __name__ == '__main__':
    unittest.main()
