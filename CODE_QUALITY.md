# Types and lint

The validation command remains **`pnpm test`**, locally as in CI.
It includes TypeScript and ESLint; no extra manual step.
`pnpm lint:fix` applies the automatic fixes during development.

## TypeScript

`strict` turns on, among others, the checks on nullability, parameters, and untyped
functions and variables. The project adds:

- `noUncheckedIndexedAccess`: an access to an array or a dictionary may be missing;
- `exactOptionalPropertyTypes`: leaving out a property differs from giving it `undefined`;
- `noPropertyAccessFromIndexSignature`: known properties and dynamic keys stay distinct;
- `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noImplicitOverride`;
- `noUnusedLocals`, `noUnusedParameters`, `forceConsistentCasingInFileNames`;
- `verbatimModuleSyntax`: type dependencies use `import type`.

Tests follow the same tsconfig as the application code. The Payload generated types
stay checked by TypeScript and are regenerated in the suite. `skipLibCheck`
keeps the checks on our code while avoiding re-checking the internal declarations
of dependencies. `allowJs` allows in particular the Next/Payload integration files
in JavaScript; the type-aware rules apply to TS/TSX.

## ESLint

The Next presets (Core Web Vitals and TypeScript) are completed by
`strictTypeChecked` and `stylisticTypeChecked` from typescript-eslint. The version of
the latter is pinned exactly, because these presets can change outside a major version.
The project service reads the same tsconfig as TypeScript and the editor.

The rules forbid in particular explicit `any` and its unsafe uses, unhandled
promises, `!` non-null assertions, needless conversions and needless async
functions. Type imports/exports are explicit, `switch` statements on
unions must be exhaustive. **Zero warnings tolerated**, including ESLint disable
directives that have become unnecessary.

Targeted exceptions:

- generated files (`payload-types.ts`, import map and `next-env.d.ts`) and caches
  are not linted; migrations stay linted and compiled;
- test doubles may be `async` without `await`, to match the asynchronous
  in-memory ports; the other rules stay active in tests;
- numbers are allowed in interpolations, without allowing objects or
  missing values;
- `||` stays allowed for strings: an empty editorial text or an empty environment
  variable must sometimes trigger its fallback value. Numbers and
  objects use `??` when absence is the criterion.

## At the boundaries

A JSON response is `unknown` until validated by the Zod schemas of
`src/modules/*/contracts.ts` (for example `src/modules/orders/contracts.ts`). The type of a response is inferred from its schema, with no second
manual definition. Collection hooks use the matching generated types
rather than Payload's implicit generic `any` type.

In the domain and the use cases, keep inference when it is precise,
use unions for states and validate invariants at the entry points.
Do not work around an error with `as any`, `!`, `@ts-ignore` or by weakening the
contract of a port. In tests, a required piece of data is obtained through a real
assertion (`assert.ok` or the `present` helper) so that a missing fixture makes
the test fail at that point.

References: [typescript-eslint presets](https://typescript-eslint.io/users/configs/),
[TypeScript options](https://www.typescriptlang.org/tsconfig/),
[exact optional properties](https://www.typescriptlang.org/tsconfig/exactOptionalPropertyTypes.html).

## Formatting with Prettier

Prettier is integrated into ESLint through `eslint-plugin-prettier/recommended`, placed at
the end of the configuration. `prettier/prettier` reports deviations as **errors**;
`eslint-config-prettier` turns off the style rules that would conflict.
The checks on types, promises, type safety and import structure
stay active.

The shared configuration is `.prettierrc.json`: a target of 100 columns,
two-space indentation, single quotes, no superfluous semicolons and
LF line endings. Prettier spreads objects, calls and JSX over several lines.
`printWidth` is a layout target, not a hard limit: a URL, a
regular expression or an unbreakable string can go past this width.

- `pnpm format`: reformat the supported code and configuration files.
- `pnpm format:check`: check without changing the files.
- `pnpm lint`: includes Prettier errors on the linted JS/TS files.
- `pnpm lint:fix`: fix the fixable ESLint and Prettier deviations.
- `pnpm test`: keeps all existing checks and adds `format:check`;
  the CI uses this same command.

`.prettierignore` excludes generated files (Payload types, import map, JSON
migration snapshots, lockfile), dependencies, secrets, media and
build/test outputs. TypeScript migrations stay checked. Markdown
documents and public assets are left untouched.

**Set up in two stages on 8 November 2026:** configuration and commands
prepared first without touching the code, then global formatting applied after
Nayan's explicit validation. The new formatting checks are active
on the code and the configurations, locally as in CI.

### Format on save

`.vscode/settings.json` turns on Prettier on every save for JS/TS/JSX/TSX,
JSON/JSONC, CSS and YAML, in VS Code and compatible editors such as Cursor.
Each language has its own configuration block. The whole file
is formatted with the local version and `.prettierrc.json`; `.prettierignore` is still
respected. Other languages keep their editor configuration.

The `esbenp.prettier-vscode` extension is required. It is recommended along with
ESLint in `.vscode/extensions.json`. Adding these settings runs no
global formatting: only the saved files will be reformatted by the editor.
