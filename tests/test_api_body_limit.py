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


def site_with(data):
    """This repository's site with its requests section replaced by `data`'s: every value these
    tests read comes from the test, never from the site's own site.config.json (a site that declares
    its own routes, such as a site with a public route /api/publish, runs the same tests)."""
    return dataclasses.replace(
        site_config.load(),
        body_limit_paths=site_config._body_limit_paths(data),
        stream_public_paths=site_config._stream_public_paths(data),
        stream_paths=site_config._stream_paths(data),
        stream_middlewares=site_config._stream_middlewares(data),
    )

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
        site = site_with({})
        excepted = site_config.compose_env(site)['API_BODY_EXCEPT']
        self.assertEqual(excepted, ' && !PathPrefix(`/api/envois/`) && !(Path(`/api/media`) || PathPrefix(`/api/media/`))')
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
        site = site_with(data)
        values = site_config.compose_env(site)
        # Both addresses: the public one, rewritten, and the route's own, so that nothing skips the
        # router's middlewares.
        self.assertEqual(values['STREAM_RULE'], '(Path(`/api/publish`) || PathPrefix(`/api/publish/`))'
                         ' || (Path(`/api/envois/publish`) || PathPrefix(`/api/envois/publish/`))')
        self.assertEqual(values['STREAM_PUBLIC_REGEX'], '^/api/(publish)(/.*)?$')
        self.assertIn('!(Path(`/api/publish`) || PathPrefix(`/api/publish/`))', values['API_BODY_EXCEPT'])

    def test_without_a_public_address_no_rule_is_written(self):
        site = site_with({})
        self.assertNotIn('STREAM_RULE', site_config.compose_env(site))

    def test_a_public_address_that_is_not_its_route_s_is_refused(self):
        for route in ({'path': '/api/envois/publish', 'maxBytes': 1, 'public': '/api/other'},
                      {'path': '/api/envois/publish', 'maxBytes': 1, 'public': '/api/envois/publish'},
                      {'path': '/api/envois/publish', 'maxBytes': 1, 'public': '/api/p`) || Host(`x'}):
            with self.assertRaises(ValueError):
                site_config._stream_public_paths({'requests': {'streamRoutes': [route]}})


class SegmentedPaths(unittest.TestCase):
    """A route with a segment (/api/publish/<edition>): its public address and what is under it."""

    def test_the_rewrite_keeps_the_segment_and_takes_no_neighbour(self):
        site = site_with({'requests': {'streamRoutes': [
            {'path': '/api/envois/publish', 'maxBytes': 1, 'public': '/api/publish'}]}})
        regex = re.compile(site_config.compose_env(site)['STREAM_PUBLIC_REGEX'])
        rewrite = lambda path: regex.sub(lambda m: f'/api/envois/{m[1]}{m[2] or ""}', path)
        self.assertEqual(rewrite('/api/publish'), '/api/envois/publish')
        self.assertEqual(rewrite('/api/publish/fr'), '/api/envois/publish/fr')
        self.assertEqual(rewrite('/api/publish/fr/2'), '/api/envois/publish/fr/2')
        self.assertIsNone(regex.match('/api/publisher'))

    def test_a_rule_is_the_path_and_under_it_never_a_neighbour(self):
        self.assertEqual(site_config._path_rule('/api/publish'), '(Path(`/api/publish`) || PathPrefix(`/api/publish/`))')
        self.assertEqual(site_config._path_rule('/api/envois/'), 'PathPrefix(`/api/envois/`)')


class StreamMiddlewares(unittest.TestCase):
    """requests.streamMiddlewares: the site's middlewares (a rate bucket) on its routes read as a stream."""

    def test_they_join_the_stream_router_under_the_site_s_name(self):
        data = {'requests': {'streamRoutes': [{'path': '/api/envois/publish', 'maxBytes': 1}],
                             'streamMiddlewares': ['publish-rate']}}
        site = site_with(data)
        values = site_config.compose_env(site)
        self.assertEqual(values['STREAM_MIDDLEWARES'], f',{site.traefik_name}-publish-rate')
        self.assertEqual(values['STREAM_RULE'], '(Path(`/api/envois/publish`) || PathPrefix(`/api/envois/publish/`))')
        compose = (ROOT / 'docker-compose.prod.yml').read_text()
        self.assertIn('-noindex${STREAM_MIDDLEWARES-},${SITE_TRAEFIK_NAME}-stream-path', compose)

    def test_a_name_that_could_reach_another_rule_or_no_route_is_refused(self):
        route = [{'path': '/api/envois/publish', 'maxBytes': 1}]
        for names, routes in ((['Publish'], route), (['a,b'], route), (['x`) || Host(`y'], route),
                              (['a'] * 6, route), (['publish-rate'], [])):
            with self.subTest(names=names), self.assertRaises(ValueError):
                site_config._stream_middlewares({'requests': {'streamRoutes': routes, 'streamMiddlewares': names}})
