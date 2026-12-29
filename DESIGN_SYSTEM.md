# Design system

The public site uses **shadcn/ui**, Tailwind CSS 4 and React 19, with the
`radix-nova` preset and the Radix primitives. Components are copied from the registry
with the official CLI, then versioned in the project. They stay adaptable and
subject to the same TypeScript/ESLint rules as the rest of the code.

## Layout

```text
components.json                  registry and path configuration
src/styles/
  globals.css                    entry point, imports and Tailwind sources
  theme.css                      semantic tokens and Tailwind mappings
  base.css                       base HTML styles, focus and reduced motion
  site.css                       page frame (header, menus, footer), legal pages,
                                 states (404, error, maintenance), guide pages
src/site/                        shared frame (SiteChrome, PublicShell), home, guide
src/core/ui/                     shadcn primitives, without business logic (core)
  utils.ts                       shared entry point for cn
  forms/TextField.tsx            accessible label, field, help and error
  feedback/Notice.tsx            information or error, status/alert roles
src/core/admin/components/       extensions of the native Payload theme (core)
src/modules/<module>/ui/         a module's interface (order, addresses...)
src/modules/<module>/admin/      a module's administration components
```

Public styles are imported only in the localised public layout.
The Payload admin keeps its native theme and controls; its styles are
not replaced by the public site's reset or tokens.

## Adding a component: always through the CLI

Installation done for this pass:

```sh
pnpm dlx shadcn@latest init --preset nova --base radix --yes --no-monorepo --no-reinstall --no-rtl
pnpm exec shadcn add button input label native-select field alert card --yes
```

The registry also installed `separator`, a dependency of `field`. The CLI is
now pinned to `4.22.1`, in the development dependencies.
For the next components:

```sh
pnpm ui:add button
pnpm ui:add dialog
pnpm ui:add select
```

Install only the components you need. If the file already exists,
review the proposed changes; do not use `--overwrite` without a review.
Do not rebuild by hand a copy of a component available in the registry.
Keep the diff and the local adaptations during an update.

The downloaded sources received the fixes required by our strict lint
(type imports and strict equality), use `@/lib/utils` for `cn`, and
heights suited to forms: Input/SelectTrigger 44 px, Button 40 px by default
and 44 px in `lg`. Their variants stay defined in their `cva` recipes.

## Tokens and styles

Colours are defined in `theme.css`, with roles: `background`,
`foreground`, `card`, `primary`, `secondary`, `muted`, `accent`, `destructive`,
`border`, `border-strong`, `input`, `ring`, `selection`.

### The Engrami palette

| Role | Light | Dark | Use |
| --- | --- | --- | --- |
| `background` | `#fbfaff` | `#0f0e1a` | page background, slightly tinted with violet |
| `card` | `#ffffff` | `#17162a` | cards |
| `primary` | `#4f46e5` | `#5c5ff0` | button fill (white text) |
| `brand` | `#4f46e5` | `#a5b4fc` | the indigo accent used as text (links, « Publié » badge) |
| `ring` | `#4f46e5` | `#6366f1` | focus ring |
| `gradient-from` → `gradient-to` | `#4f46e5` → `#db2777` | `#818cf8` → `#f472b6` | keyword in the home page title (`.text-gradient`) |
| `shadow-card` | soft shadow | thin border (`0 0 0 1px`) | card relief |
| `code`, `code-foreground` | dark | dark | workflow excerpt on the home page, dark in both themes |
| `initial-1` … `initial-8`, `initial-foreground` | | | initial badge of a deck without an icon (white on 8 colours) |

The spec's accent is `#6366f1` in dark mode: white only reaches
4.47:1 on it, hence a slightly deeper dark `primary` (`#5c5ff0`); `#6366f1`
stays the focus ring. Controls and cards have a 14 px radius
(`--radius: 0.875rem`, `rounded-lg`): see « The design rule » below.
The font is the system stack (`ui-sans-serif, system-ui, …`):
no font is loaded. `tests/theme-contrast.test.ts` pins these values and
checks each text/background pair (AA) and each border or focus (3:1) in both
themes.

### The hub components

- **Frame** (`src/site/SiteChrome.tsx`): `SiteFrame` (skip link, header,
  `<main>`, footer), `SiteHeader` (« ● Engrami », Catalogue, Publier un deck, Guide,
  FR · EN, `ThemeToggle`, Connexion or the account menu; below 768 px, the mobile
  menu) and `SiteFooter`. `src/site/HeaderMenus.tsx`: `AccountMenu`, `MobileMenu`,
  `SignOutButton` (client components). `src/site/PublicShell.tsx` reads the visitor on
  the server and draws the frame; `shellPage` wraps the module pages.
- **Decks** (`src/modules/decks/ui/components/`): `DeckIcon` (the edition's icon or
  an initial on a stable colour derived from the identifier), `DeckCard` (catalogue
  and home page card, a single link stretched over the whole card), `StatusBadge`
  (« En attente de validation », « Publié », « Masqué » badges), `CopyField` (read-only value
  and Copy button), `Section` (titled card of the author space). Pages: `CatalogueView`,
  `DeckView` and `PreviewCarousel` (preview in isolated frames), `AuthorShell` (sidebar
  of the author space, tabs below 768 px).
- **Accounts**: `AccountCard` (`src/modules/accounts/ui/`), the centred card of the
  sign-in and deletion pages.
- **Guide** (`src/site/guide/`): `GuidePage` (table of contents, page), `GuideCopy` (Copy
  button for code blocks), `.guide-prose` styles in `site.css`.

### The design rule

A single look for the whole site, from the frame to the module pages:

- **A single button**: the kit's `Button` (`@/site/ui/primitives/button`), or
  `buttonVariants` on a link, always merged with `cn` (`@ds/primitives/utils`)
  so that an added class replaces the recipe's class instead of adding to it.
  Only the frame controls (`.header-button`, `.theme-toggle`, `.account-button`,
  `.menu-button` in the header) and the link on the kit's 404 page (`.state-screen
  .text-link`) are drawn in `site.css`, with the same measurements: 44 px,
  `--radius`, the focus ring.
- **Rounded corners, no pills**: `rounded-lg` (`--radius`, 14 px) for
  controls and cards; `rounded-label` (`--label-radius`, 6 px) for small
  labels (tags, badges, step numbers, inline code). An element placed in a
  menu with inner padding takes `--inset-radius`, concentric with the menu.
- **44 px** high for every control you touch (`size="lg"` on `Button`,
  `--control` in CSS); 32 px (`--control-sm`) only for a small control
  placed inside a block, like the guide's Copy button.
- **A single focus indicator**, the kit's ring:
  `outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50`,
  and in CSS `box-shadow: 0 0 0 3px color-mix(in oklch, var(--ring) 50%, transparent)`.
  `base.css` keeps an outline (`--focus-width`, `--focus-offset`) for anything that
  has no ring.
- **Shadows on cards only** (`--shadow-card`): not on buttons,
  fields or labels.

### The site tokens

No measurement is written by hand: `site.css`, `base.css` and the screens
(`src/site`, `src/app`, the modules' `ui/` and `site/` layers) take their
sizes from the scales in `theme.css` (`:root`), never in px, rem or em.

| Family | Tokens | Values |
| --- | --- | --- |
| Spacing | `--space-px`, `--space-0-5` … `--space-24` | `--space-N` is N × 4 px (Tailwind step) |
| Text | `--type-micro`, `--type-caption`, `--type-small`, `--type-ui`, `--type-body-sm`, `--type-body`, `--type-lead`, `--type-h3`, `--type-h2`, `--type-display-min`, `--type-display` | 10, 12, 13, 14, 15, 16, 18, 20, 24, 30, 36 px |
| Letter spacing | `--letter-snug`, `--letter-tight`, `--letter-display`, `--letter-caps` | −0.01, −0.015, −0.025, 0.16 em |
| Corners | `--radius`, `--label-radius`, `--inset-radius`, `--inline-radius` | 14, 6, 8, 4 px |
| Strokes and focus | `--border-hairline`, `--border-thick`, `--border-accent`, `--focus-width`, `--focus-offset`, `--underline-offset` | 1, 3, 4, 2, 3, 3 px |
| Heights and widths | `--control`, `--control-sm`, `--header-height`, `--header-height-sm`, `--page-max`, `--measure-legal`, `--measure-state`, `--menu-min`, `--account-name-max`, `--account-name-max-sm` | 44, 32, 64, 60, 1120, 760, 650, 200, 200, 140 px |

On the Tailwind side, the kit's scales are enough (`gap-6`, `text-sm`, `h-11`...);
`max-w-page` gives the page width (`--container-page`) and `rounded-label` the
corner of labels. A new measurement is first added as a token in
`theme.css`, then used.

The kit's counter checks this: `site.config.json` turns on the design
system tools (`designSystem`), and the static step of `pnpm test` runs
`scripts/design-system/hand-values.mjs`, which counts the hand-written values
per file. Its baseline, `tests/fixtures/ds-hand-values.json`, can only
go down: the only file left in it is the kit's `button.tsx` primitive, shipped as is.
A value that must stay outside the scales is justified by a comment right
above it, with "(reported)".

## Light and dark

The public site has two themes. By default it follows the system setting
(`prefers-color-scheme`); the header button (`ThemeToggle`) goes from
« système » to « clair » then « sombre », and the choice is kept in the browser
(`localStorage['site-theme']`). The theme is the `dark` class on `<html>`, the one
that the `dark:` variants of the shadcn primitives expect.

- **The mechanism is in the core** (`src/core/ui/theme/`): the preference, the
  `ThemeScript` script placed in the `<head>` of the public layout (it applies the
  theme before the first paint, so without a flash, and carries the CSP nonce),
  and the button. The script only runs from the server HTML: in the
  browser (`InlineScript`), it is rendered as `type="text/plain"`, so that a
  client-side navigation (language change) does not produce a `<script>` that
  React would flag; `ThemeSync` then reapplies the theme before paint
  (`useLayoutEffect`), with no light frame during the change. A site does not touch it.
- **The palette belongs to the site**: `theme.css` defines each colour twice, in
  `:root` (light) and `.dark` (dark). Changing a site's look means changing these
  two blocks. `tests/theme-contrast.test.ts` checks that each light colour has its
  dark value, the AA contrasts of both themes, and that no colour is hard-coded
  in the public styles and components.
- The Payload administration keeps its own theme; emails keep their
  fixed colours.

Use the semantic classes (`bg-primary`, `text-muted-foreground`,
`border-input`, etc.) rather than colours copied into the pages: that is what
makes dark mode work everywhere. Page
styles live in `@layer components` so that utilities and variants
can override them without a specificity race. The old styles
that redrew every `input`, `select` and button have been removed.

## Compositions

A link stays a link, even when it looks like a button:

```tsx
<Button asChild size="lg">
  <Link href="/fr/commande">Commander</Link>
</Button>
```

An action states its type explicitly (`button` or `submit`). Reuse
`TextField` for labelled fields; provide a unique identifier, the field's native
name and the HTML constraints. It links the help and error texts
through `aria-describedby`, and passes on `aria-invalid`, `required`, `disabled` and refs.
The Checkout fields use `useId` to avoid duplicate identifiers.

The format/country menus now use the registry's Radix `Select`, downloaded
with `pnpm ui:add select --yes`: custom menu, keyboard navigation and a hidden
native control for FormData serialisation. Triggers and options have a pointer
cursor, and visible hover and focus. The file button also uses
an explicit background and cursor; disabled controls keep their dedicated state. Groups
use `FieldSet`/`FieldLegend`. Messages go through `Notice`; errors
are not distinguished by colour alone.

Avoid wrappers that only rename a component. Create a composition
when it carries a reusable rule, like the label/help/error association.
Currency formatting, network requests and order rules stay in
the business components or their dedicated layers.

## Guardrails and validation

ESLint forbids raw controls (`button`, `input`, `select`, `label`, `textarea`)
in the public pages and components concerned, and reserves direct imports
of Radix/CVA for the primitives. UI, form and message components must
not import the domain, the collections, Payload or Stripe.
The ratchet on hand-written values (« The site tokens ») runs in
the static step of `pnpm test`.

```sh
pnpm test
```

The suite covers disabled states, button links, accessible
associations, errors, class merges, the FR/EN customer journey,
HTTP exchanges and the real Tailwind/Next build. The primitives are linted, without
excluding the downloaded files. Visual checks and browser tests
stay deferred, in line with the project's testing strategy.

Official references: [Next.js installation](https://ui.shadcn.com/docs/installation/next),
[CLI](https://ui.shadcn.com/docs/cli), [Tailwind v4](https://ui.shadcn.com/docs/tailwind-v4).

## Form validation

The order configurator uses React Hook Form and `@hookform/resolvers/zod`.
The interface rules are in `src/modules/commerce/ui/checkout-schema.ts`, with a
type inferred from the schema and translated messages. The domain keeps its own
validations, independent of Zod; client checks do not replace the server's.

- Text fields use `register` with the shared `TextField` and its ref.
- The shadcn Selects and the file field use `Controller`.
- The form carries `noValidate` and turns off RHF's native validation: no
  HTML bubble; the `required` attributes stay present for semantics.
- Validation on first blur, then during correction; after submission, the
  errors are shown under the fields and the first invalid field gets focus
  in visual order (the `Controller` and `register` fields do not mount in that order).
- The postcode depends on the country and is revalidated when the country changes.
- Identifiable server errors are attached to the fields; unavailability,
  quota and quote changes use the global message. The input is kept.
- The multipart is built from the validated values, with the chosen file.
  Protection against double submissions and the quote check are kept.

### Address with suggestions

`pnpm ui:add combobox --yes` installed the official Combobox and its dependencies
`input-group` and `textarea`. The shadcn registry uses Base UI here, even with the
Radix preset; this import stays limited to `src/core/ui`. The already adapted Button
and Input components were not overwritten. `addresses/ui/AddressField` composes these
primitives with suggestion loading, FR/EN messages and form
errors. Keyboard navigation and ARIA roles are provided by Combobox.
