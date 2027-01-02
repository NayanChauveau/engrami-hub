# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# Two runtime targets from one build:
# - `production`: the web server only. Next.js standalone output (traced server files), static
#   assets and public files. No pnpm, npm, tsx, TypeScript sources or build tooling.
# - `ops`: one-off jobs (Payload migrations, bootstrap and CI scripts run with tsx). Production
#   dependencies and sources, no Next.js build; never serves traffic.
FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
ENV PNPM_HOME=/pnpm
ENV COREPACK_HOME=/pnpm/corepack
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@11.28.2 --activate
WORKDIR /app

# The manifests of the workspaces a site added (mobile/, packages/*): the lockfile names them, so a
# frozen install refuses to run without them. Only package.json files go to the install below, so a
# change elsewhere in the repository does not invalidate it. The sources of the shared packages
# (packages/*, code the site imports) go apart, to the build and the one-off jobs only; a site
# without packages gets an empty folder.
FROM base AS workspace-manifests
WORKDIR /context
COPY . .
RUN mkdir -p /manifests /workspace-packages \
    && for file in mobile/package.json packages/*/package.json; do \
         if [ -f "$file" ]; then mkdir -p "/manifests/$(dirname "$file")" && cp "$file" "/manifests/$file"; fi; \
       done \
    && if [ -d packages ]; then cp -R packages /workspace-packages/; fi

FROM base AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --from=workspace-manifests /manifests/ ./
# The site and its shared packages; the app (mobile/) never runs in the image.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prefer-offline --store-dir /pnpm/store --filter '!{mobile}'

FROM dependencies AS builder
# Only application inputs invalidate compilation; docs and deployment scripts do not.
COPY --from=workspace-manifests /workspace-packages/ ./
COPY src ./src
COPY public ./public
COPY next.config.mjs tsconfig.json postcss.config.mjs site.config.json ./
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT=standalone
# Deliberately unreachable database and dummy values: no production secret at build time.
# The trace also picks up the project's own sources and settings (src/, tests/, tsconfig.json…,
# at the root and in the workspace packages): the server runs the compiled chunks, so they leave
# the output here, outside node_modules, .next and public. next.config.mjs cannot exclude them: Next.js matches
# its patterns anywhere in a path, and would drop the same names inside packages.
# The image's release (its git commit, given by the CI) names its source maps; Sentry's token is a
# build secret, read only by this step, never in a layer (src/core/errors/source-maps.mjs). Without
# them (a local build, a site without `errorTracking.sourceMaps`), nothing is sent.
ARG SENTRY_RELEASE=
RUN --mount=type=secret,id=sentry_auth_token,required=false \
    SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry_auth_token 2>/dev/null || true)" \
    PAYLOAD_SECRET=build-only-placeholder-not-a-runtime-secret-000000 \
    DATABASE_URL=postgresql://build:build@127.0.0.1:1/build \
    APP_URL=http://localhost pnpm build \
    && cd .next/standalone \
    && find . \( -path ./node_modules -o -path ./.next -o -path ./public \) -prune -o \( -type d \( -name src -o -name tests \) -prune -exec rm -rf {} + \) \
    && find . \( -path ./node_modules -o -path ./.next -o -path ./public \) -prune -o -type f \( -name tsconfig.json -o -name pnpm-lock.yaml \
         -o -name pnpm-workspace.yaml -o -name postcss.config.mjs \) -exec rm -f {} +

FROM dependencies AS runtime-dependencies
# Reuse the same store; pruning without it can download dependencies again. The Next.js compiler
# (@next/swc) is only used by `next build`/`next dev`; the one-off jobs never load it.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    CI=true pnpm install --prod --frozen-lockfile --prefer-offline --store-dir /pnpm/store --filter '!{mobile}' \
    && rm -rf node_modules/.pnpm/@next+swc-*

# Shared by both runtime targets: Node.js without its bundled package managers, user 1001.
# The code belongs to root and is only readable by user 1001: a compromised process cannot
# change it. User 1001 owns only what it must write (the media volume, and Next.js caches below).
# Debian's security fixes come in before the Node.js image is rebuilt with them: the system
# packages are upgraded here (Trivy checks the result in CI, scripts/security-scan.mjs). CI passes
# the week (SYSTEM_UPDATES): the layer cache keeps this step a week at most.
FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runtime
ARG SYSTEM_UPDATES=local
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 MEDIA_DIR=/app/storage/media
RUN echo "System updates: ${SYSTEM_UPDATES}" \
    && apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/* \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
        /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
        /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
    && groupadd --gid 1001 app && useradd --uid 1001 --gid app --no-create-home app \
    && mkdir -p /app/storage/media && chown app:app /app/storage/media
WORKDIR /app

FROM runtime AS ops
COPY --from=runtime-dependencies /app/node_modules ./node_modules
COPY --from=workspace-manifests /workspace-packages/ ./
COPY src ./src
COPY package.json tsconfig.json site.config.json ./
USER app
CMD ["node", "--import", "tsx", "node_modules/payload/bin.js", "--disable-transpile", "migrate"]

# Last stage: the default target is the web image.
FROM runtime AS production
# The port comes from compose (PORT, site.config.json). The release, the one the build's source maps
# carry: the server and the pages report their errors under it (src/core/errors/tracking.ts).
ARG SENTRY_RELEASE=
ENV HOSTNAME=0.0.0.0 SENTRY_RELEASE=${SENTRY_RELEASE}
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
# Next.js writes its page cache at run time (docker-compose.prod.yml mounts both in memory).
RUN mkdir -p .next/cache .next/server/route-cache \
    && chown app:app .next/cache .next/server/route-cache
USER app
CMD ["node", "server.js"]
