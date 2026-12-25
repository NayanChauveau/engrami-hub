# The image of `pnpm test --comme-ci` (tests/support/comme-ci.mjs): a GitHub runner, as close as a
# Mac can have it. Playwright's own image at the repository's version (Ubuntu, Chromium and the
# system's libraries and fonts the runners install with `playwright install --with-deps`), then what
# ci.yml sets up: Node of .nvmrc, pnpm of packageManager. The Docker client, for the suite's
# database (the machine's Docker, through its socket). Built by comme-ci.mjs, tagged by the
# fingerprint of this file and of the three versions.
ARG PLAYWRIGHT_VERSION
FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble
ARG NODE_VERSION
ARG PNPM_VERSION
ARG DOCKER_VERSION=28.5.1
ARG COMPOSE_VERSION=2.40.3
RUN set -eux; \
    apt-get update; \
    # The runner's own system tools that Playwright's image lacks (lsof: the Metro probe of
    # scripts/metro.mjs; the first real run stopped on it, 15 December 2026).
    apt-get install -y --no-install-recommends ca-certificates curl git xz-utils \
      lsof procps jq unzip zip rsync file; \
    rm -rf /var/lib/apt/lists/*; \
    arch="$(dpkg --print-architecture)"; \
    case "$arch" in amd64) node=x64; docker=x86_64 ;; arm64) node=arm64; docker=aarch64 ;; *) exit 1 ;; esac; \
    curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${node}.tar.xz" \
      | tar -xJ -C /usr/local --strip-components=1; \
    curl -fsSL "https://download.docker.com/linux/static/stable/${docker}/docker-${DOCKER_VERSION}.tgz" \
      | tar -xz -C /usr/local/bin --strip-components=1 docker/docker; \
    # Docker Compose, as on the runners: the deployment's tests read its configuration
    # (tests/test_preprod_site.py; second real run, 15 December 2026).
    mkdir -p /usr/local/lib/docker/cli-plugins; \
    curl -fsSL -o /usr/local/lib/docker/cli-plugins/docker-compose \
      "https://github.com/docker/compose/releases/download/v${COMPOSE_VERSION}/docker-compose-linux-${docker}"; \
    chmod +x /usr/local/lib/docker/cli-plugins/docker-compose; \
    npm install --global "pnpm@${PNPM_VERSION}"; \
    node --version; pnpm --version; docker --version; docker compose version
# The clone is mounted from the Mac: its owner is not the container's user.
RUN git config --system --add safe.directory '*'
# A user of its own, as on the runners (`runner`, its home in /home/runner), never root (Trivy
# DS-0002, 19 December 2026). It joins the group of the machine's Docker socket at run time
# (comme-ci.mjs, socketGroup); pnpm's store and the runner's work folder are its own.
RUN useradd --create-home --home-dir /home/runner --shell /bin/bash runner \
    && mkdir -p /pnpm-store /home/runner/work \
    && chown runner:runner /pnpm-store /home/runner/work
USER runner
