import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COMPOSE = ROOT / 'docker-compose.prod.yml'
PASSWORD_AND_TOTP = {
    '/api/users/login', '/api/users/forgot-password', '/api/users/reset-password',
    '/api/verify-totp', '/api/setup-totp', '/api/remove-totp',
}
# Visitor accounts (module accounts): account deletion is limited here. The sign-in codes and links
# are counted by the module per network address and per email (CPT-031): five a minute per address
# here would stop a whole venue behind one wifi.
SIGN_IN_PATHS = {
    '/api/auth/sign-in/magic-link',
    '/api/auth/magic-link/verify',
    '/api/auth/email-otp/send-verification-otp',
    '/api/auth/sign-in/email-otp',
}
VISITOR_PREFIXES = {'/api/auth/delete-user'}


def accounts_kept() -> bool:
    return (ROOT / 'src' / 'modules' / 'accounts' / 'module.ts').exists()


class AuthRateLimitTest(unittest.TestCase):
    def rule(self) -> str:
        text = COMPOSE.read_text(encoding='utf-8')
        rule = re.search(r'traefik\.http\.routers\.\$\{SITE_TRAEFIK_NAME\}-auth\.rule=(.+)', text)
        self.assertIsNotNone(rule)
        return rule.group(1)

    def test_password_and_totp_endpoints_share_the_per_ip_limit(self):
        paths = set(re.findall(r'Path\(`([^`]+)`\)', self.rule()))
        self.assertTrue(PASSWORD_AND_TOTP <= paths)
        # Only these Path rules: the visitor's is a PathPrefix (below).
        self.assertTrue(paths <= PASSWORD_AND_TOTP)
        middlewares = COMPOSE.read_text(encoding='utf-8').split('${SITE_TRAEFIK_NAME}-auth.middlewares=')[1].splitlines()[0]
        self.assertIn('${SITE_TRAEFIK_NAME}-auth-ratelimit', middlewares)

    def test_account_deletion_shares_it_but_not_sign_in_nor_session_reads(self):
        rule = self.rule()
        paths = set(re.findall(r'(?<!Prefix)Path\(`([^`]+)`\)', rule))
        prefixes = set(re.findall(r'PathPrefix\(`([^`]+)`\)', rule))
        # A whole venue behind one wifi signs in (CPT-031): the module counts these itself.
        self.assertFalse(SIGN_IN_PATHS & paths)
        if accounts_kept():
            self.assertEqual(prefixes, VISITOR_PREFIXES)
        else:
            self.assertTrue(prefixes <= VISITOR_PREFIXES)
        # Read on every account page and on sign-out: never rate limited.
        for path in ('get-session', 'sign-out'):
            self.assertNotIn(path, rule)
        self.assertNotIn('PathPrefix(`/api/auth`)', rule)


if __name__ == '__main__':
    unittest.main()
