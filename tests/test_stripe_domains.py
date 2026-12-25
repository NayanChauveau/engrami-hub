import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('stripe_domains', Path(__file__).parents[1] / 'deploy' / 'stripe_domains.py')
domains = importlib.util.module_from_spec(spec)
spec.loader.exec_module(domains)

# Choix 74, VER-097: the deploy registers each domain of the site at Stripe for the express
# payment, once, with the key it already has.


class StripeDomains(unittest.TestCase):
    def test_the_host_and_its_aliases_each_once(self):
        env = {'TRAEFIK_HOST': 'Shop.example.fr', 'TRAEFIK_ALIASES': 'www.shop.example.fr, shop.example.fr,'}
        self.assertEqual(domains.domains(env), ['shop.example.fr', 'www.shop.example.fr'])

    def test_the_key_of_the_mode_and_none_without_one(self):
        self.assertEqual(domains.secret_key({'STRIPE_MODE': 'live', 'STRIPE_LIVE_SECRET_KEY': 'sk_live_1'}), 'sk_live_1')
        self.assertEqual(domains.secret_key({}), '')
        with self.assertRaises(ValueError):
            domains.secret_key({'STRIPE_MODE': 'prod'})

    def test_a_domain_known_is_left_a_new_one_created(self):
        calls = []

        def call(key, method, url, data=None):
            calls.append((method, data))
            return {'data': [{'id': 'pmd_1'}]} if 'known' in url else {'data': []}

        original = domains.call
        domains.call = call
        try:
            self.assertEqual(domains.register('sk_test_1', 'known.example'), 'known')
            self.assertEqual(domains.register('sk_test_1', 'new.example'), 'created')
        finally:
            domains.call = original
        self.assertEqual(calls, [('GET', None), ('GET', None), ('POST', {'domain_name': 'new.example'})])


if __name__ == '__main__':
    unittest.main()
