"""Audit of 23 December 2026, B9: Traefik caps the body of every /api/ request (buffering, 1 MB),
before the web; the routes that receive files stay out of it: the kit's (/api/envois/, the
administration's uploads to media) and the paths a site names in requests.bodyLimits, which the web
limits itself. Built at deploy time by site_config.compose_env, never written by hand."""
import dataclasses
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'deploy'))
import site_config  # noqa: E402

COMPOSE = (ROOT / 'docker-compose.prod.yml').read_text(encoding='utf-8')


class ApiBodyLimit(unittest.TestCase):
    def label(self, name):
        found = re.search(rf"'traefik\.http\.{re.escape(name)}=([^']+)'", COMPOSE)
        self.assertIsNotNone(found, name)
        return found.group(1)

    def test_the_api_router_buffers_1_mb_at_most(self):
        rule = self.label('routers.${SITE_TRAEFIK_NAME}-api.rule')
        self.assertIn('PathPrefix(`/api/`)', rule)
        self.assertIn('${API_BODY_EXCEPT-}', rule)
        middlewares = self.label('routers.${SITE_TRAEFIK_NAME}-api.middlewares')
        self.assertIn('${SITE_TRAEFIK_NAME}-api-body', middlewares)
        self.assertEqual(self.label('middlewares.${SITE_TRAEFIK_NAME}-api-body.buffering.maxRequestBodyBytes'), '1048576')
        # Below the authentication router, which carries the same cap.
        self.assertLess(int(self.label('routers.${SITE_TRAEFIK_NAME}-api.priority')),
                        int(self.label('routers.${SITE_TRAEFIK_NAME}-auth.priority')))
        self.assertIn('${SITE_TRAEFIK_NAME}-api-body', self.label('routers.${SITE_TRAEFIK_NAME}-auth.middlewares'))

    def test_the_routes_that_receive_files_stay_out_of_it(self):
        site = dataclasses.replace(site_config.load(), body_limit_paths=())
        excepted = site_config.compose_env(site)['API_BODY_EXCEPT']
        self.assertIn('!PathPrefix(`/api/envois/`)', excepted)
        self.assertIn('!(Path(`/api/media`) || PathPrefix(`/api/media/`))', excepted)
        named = dataclasses.replace(site, body_limit_paths=('/api/publish',))
        self.assertIn('!(Path(`/api/publish`) || PathPrefix(`/api/publish/`))', site_config.compose_env(named)['API_BODY_EXCEPT'])

    def test_a_site_s_paths_are_read_from_requests_body_limits(self):
        data = {'requests': {'bodyLimits': [{'path': '/api/publish', 'maxBytes': 20971520}]}}
        self.assertEqual(site_config._body_limit_paths(data), ('/api/publish',))
        self.assertEqual(site_config._body_limit_paths({}), ())
        with self.assertRaises(ValueError):
            site_config._body_limit_paths({'requests': {'bodyLimits': [{'path': '/x`) || Host(`y', 'maxBytes': 1}]}})


if __name__ == '__main__':
    unittest.main()


class StreamRoutes(unittest.TestCase):
    """requests.streamRoutes: a route read as a stream keeps its public address through Traefik."""

    def test_a_public_address_is_rewritten_to_its_route_and_left_out_of_the_cap(self):
        data = {'requests': {'streamRoutes': [
            {'path': '/api/envois/publish', 'maxBytes': 104857600, 'public': '/api/publish'}]}}
        publics = site_config._stream_public_paths(data)
        self.assertEqual(publics, ('/api/publish',))
        site = dataclasses.replace(site_config.load(), stream_public_paths=publics)
        values = site_config.compose_env(site)
        self.assertEqual(values['STREAM_PUBLIC_RULE'], '(Path(`/api/publish`) || PathPrefix(`/api/publish/`))')
        self.assertEqual(values['STREAM_PUBLIC_REGEX'], '^/api/(publish)(/.*)?$')
        self.assertIn('!(Path(`/api/publish`) || PathPrefix(`/api/publish/`))', values['API_BODY_EXCEPT'])

    def test_without_a_public_address_no_rule_is_written(self):
        site = dataclasses.replace(site_config.load(), stream_public_paths=())
        self.assertNotIn('STREAM_PUBLIC_RULE', site_config.compose_env(site))

    def test_a_public_address_that_is_not_its_route_s_is_refused(self):
        for route in ({'path': '/api/envois/publish', 'maxBytes': 1, 'public': '/api/other'},
                      {'path': '/api/envois/publish', 'maxBytes': 1, 'public': '/api/envois/publish'},
                      {'path': '/api/envois/publish', 'maxBytes': 1, 'public': '/api/p`) || Host(`x'}):
            with self.assertRaises(ValueError):
                site_config._stream_public_paths({'requests': {'streamRoutes': [route]}})


class SegmentedPaths(unittest.TestCase):
    """A route with a segment (/api/publish/<edition>): its public address and what is under it."""

    def test_the_rewrite_keeps_the_segment_and_takes_no_neighbour(self):
        site = dataclasses.replace(site_config.load(), stream_public_paths=('/api/publish',))
        regex = re.compile(site_config.compose_env(site)['STREAM_PUBLIC_REGEX'])
        rewrite = lambda path: regex.sub(lambda m: f'/api/envois/{m[1]}{m[2] or ""}', path)
        self.assertEqual(rewrite('/api/publish'), '/api/envois/publish')
        self.assertEqual(rewrite('/api/publish/fr'), '/api/envois/publish/fr')
        self.assertEqual(rewrite('/api/publish/fr/2'), '/api/envois/publish/fr/2')
        self.assertIsNone(regex.match('/api/publisher'))

    def test_a_rule_is_the_path_and_under_it_never_a_neighbour(self):
        self.assertEqual(site_config._path_rule('/api/publish'), '(Path(`/api/publish`) || PathPrefix(`/api/publish/`))')
        self.assertEqual(site_config._path_rule('/api/envois/'), 'PathPrefix(`/api/envois/`)')
