# Orders and payments: generic modules

The starter provides the generic order with nothing to sell: the module that sells (a catalogue,
a custom-made work...) is added as a module that extends `orders` (see
[ARCHITECTURE.md](ARCHITECTURE.md), « The orders extension point »). Delivery to France
or Belgium, in EUR, without a customer account.

## Trying it locally

```sh
pnpm db:migrate
pnpm commerce:demo
pnpm dev
```

In `.env.local`, use `COMMERCE_PAYMENT_MODE=simulated` and `EMAIL_MODE=simulated`.
`commerce:demo` (local `_dev` or `_test` database only, refused in production) opens orders for
France and Belgium, takes the site out of maintenance and creates a demo order awaiting payment.
Its private link is displayed: it opens the tracking page, where the local simulation button
confirms the payment. This button is never available in production.

Simulated emails appear in **Technique → Emails de commande** with their subject and their text.
No email is sent. The Payload automatic processing runs every 5 minutes with
`pnpm dev`/`pnpm start`; immediate run locally: `pnpm commerce:maintenance`.

## Terms of sale and legal pages

An order requires accepting the terms of sale (`terms`); the server records the acceptance date
and the **terms of sale version** entered in **Pages légales**: change this version every time
the terms of sale change. The legal pages (`/fr/mentions-legales`,
`/fr/conditions-generales-de-vente`, `/fr/confidentialite` and their English equivalents) are
editable as rich text; `pnpm db:seed` loads sample texts into them, to be replaced and
validated. The **tax notice for prices** is set in **Informations publiques**.

## Administration

- **Réglages des commandes**: opening orders, countries delivered to and the internal email
  notified of each paid order.
- **Commandes**: contact details, frozen amounts, history, payment, fulfilment, customer comment
  (read-only), internal note and tracking number.
- **Photos clients privées** (`customer-uploads` module): read access reserved for
  administrators.

Fulfilment follows `queued → in_progress → ready → shipped`, with cancellation possible before
shipping. A confirmed payment is required. The payment status and the prices cannot be changed
manually. A cancellation does not refund implicitly: make the refund in Stripe. Webhooks sync
full/partial refunds. A payment received after cancellation is flagged for manual refund.

## Stripe test and live

To test the real hosted Checkout, replace the local simulation with:

```dotenv
COMMERCE_PAYMENT_MODE=stripe
STRIPE_MODE=test
STRIPE_TEST_SECRET_KEY=sk_test_...
STRIPE_TEST_WEBHOOK_SECRET=whsec_...
# À remplir uniquement pour préparer le mode réel :
STRIPE_LIVE_SECRET_KEY=
STRIPE_LIVE_WEBHOOK_SECRET=
EMAIL_MODE=simulated
```

Configure the `/api/commerce/webhook` webhook for:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `checkout.session.expired`
- `charge.refunded`

Locally, use the Stripe CLI to forward events to
`http://localhost:3300/api/commerce/webhook` and get its signing secret.
The raw body is verified before processing. The browser return never confirms
a payment. The Stripe session is re-read on the server side and its amount,
currency and identifiers are checked. Events whose `livemode` does not
match the active mode are refused.

In production, add the secrets named `STRIPE_TEST_*` and/or `STRIPE_LIVE_*`
to the `production` GitHub environment, then select `STRIPE_MODE=test`
or `live`. The pair for the active mode is required as soon as a key is set;
live mode is always explicit. The secrets are passed by the CI and kept in
the server's private configuration. The local simulation is disabled by the
production code. Without test keys, the site stays browsable and payment
stays unavailable. Enable orders in the administration after choosing
the settings.

## Payments and privacy

The price and fees are frozen at order time. Retries of session creation use an idempotency
key. Stripe events are deduplicated in the database; a late event does not roll back a
confirmed payment. Maintenance reconciles paid sessions whose webhook was delayed.

Tracking requires a signed HttpOnly cookie or the personal link included in the email. The link
token stays in the browser fragment, is erased then exchanged by POST; it does not travel in
the HTTP URLs of access logs. Knowing the reference alone grants no access. Order data is not
exposed by the public Payload APIs. Requests have a size limit, an origin check and persistent
quotas per network address.

Customer photos (`customer-uploads` module) are validated by their bytes, decoded then
normalised to JPEG without metadata, with a random name, a limit of 10 MB and 20 million
pixels, stored in `MEDIA_DIR/private`.

## Emails and automatic tasks

The email queue and its retries are persisted in PostgreSQL. A unique key
prevents the same notification from being created repeatedly. Payload uses its built-in
jobs queue for maintenance: no new VPS service, Python worker
or extra deployment workflow. Only the web container enables automatic
tasks; the migration containers stay without a scheduler.

SMTP stays optional: `EMAIL_MODE=smtp`, `SMTP_URL` and `EMAIL_FROM`. The SMTP
secret is passed on the server side only. Errors stay generic and
contact details, files and tokens are not written to the business logs.
A stable message identifier goes with the retries. SMTP does not guarantee
exactly-once delivery if a shutdown happens right after sending.
The Payload authentication email adapter stays independent of these order
emails.

## Checks

`pnpm test` automates the business, React, PostgreSQL, HTTP and browser tests, with isolated
databases and servers, then cleanup. See [TESTING.md](TESTING.md).

References: [Stripe sessions](https://docs.stripe.com/api/checkout/sessions),
[Stripe webhooks](https://docs.stripe.com/events/manage-webhook-endpoints),
[Payload transactions](https://payloadcms.com/docs/database/transactions),
[Payload jobs queue](https://payloadcms.com/docs/jobs-queue/overview).

## Address suggestions

The address field suggests results after three characters and 400 ms without typing. Selecting one fills in the street, the postcode and the city; each field stays editable. The chosen country limits the suggestions: IGN/Géoplateforme (BAN) in France, Photon/OpenStreetMap in Belgium. No API key is needed.

Requests go through `POST /api/addresses` (origin checked, bounded body, response without HTTP cache), without recording the searches in the application logs. The characters typed are sent to the provider for the chosen country. A debounce, a rate limit per provider and a bounded 60-second in-memory cache reduce the calls. This limit is per process, suited to the current single-instance deployment. Public providers offer no availability guarantee: on failure or rate limiting, manual entry stays available and ordering stays possible. Search states are announced to screen readers, with no visible help line under the field.

The `addresses` module isolates the use case, the search port and the external adapters. The Combobox, InputGroup and Textarea components come from the shadcn CLI; an order form uses it with React Hook Form and its Zod validation.
