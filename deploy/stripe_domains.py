#!/usr/bin/env python3
"""Register the site's domains at Stripe for Apple Pay and Google Pay (the express payment).

The express payment's button shows only on a domain Stripe knows (payment method domains). Run by
the deploy, after the release, with the Stripe secret key the deploy already has: no other secret.
Idempotent: a domain already registered is left as it is. Without a Stripe key (simulation, a site
without payments), nothing to do. A refusal stops the deploy: the button would not show.
"""
import json
import os
import urllib.error
import urllib.parse
import urllib.request

API = 'https://api.stripe.com/v1/payment_method_domains'


def domains(env):
    """The production host and its aliases (TRAEFIK_HOST, TRAEFIK_ALIASES), each once."""
    names = [env.get('TRAEFIK_HOST', '')] + env.get('TRAEFIK_ALIASES', '').split(',')
    seen = []
    for name in (one.strip().lower() for one in names):
        if name and name not in seen:
            seen.append(name)
    return seen


def secret_key(env):
    mode = (env.get('STRIPE_MODE') or 'test').strip()
    if mode not in ('test', 'live'):
        raise ValueError('STRIPE_MODE doit être test ou live.')
    return env.get(f'STRIPE_{mode.upper()}_SECRET_KEY', '').strip()


def call(key, method, url, data=None):
    body = urllib.parse.urlencode(data).encode() if data else None
    request = urllib.request.Request(url, data=body, method=method)
    request.add_header('Authorization', f'Bearer {key}')
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.load(response)


def register(key, domain):
    """`created`, or `known` when Stripe has it already."""
    found = call(key, 'GET', f'{API}?{urllib.parse.urlencode({"domain_name": domain})}')
    if found.get('data'):
        return 'known'
    call(key, 'POST', API, {'domain_name': domain})
    return 'created'


def main():
    key = secret_key(os.environ)
    if not key:
        print('Paiement express : pas de clé Stripe, aucun domaine à enregistrer.')
        return
    for domain in domains(os.environ):
        try:
            print(f'Paiement express : {domain} {register(key, domain)}.')
        except urllib.error.HTTPError as error:
            # The key never appears: only the status and the domain.
            raise SystemExit(f'Paiement express : Stripe refuse {domain} ({error.code}).') from None


if __name__ == '__main__':
    main()
