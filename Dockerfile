# syntax=docker/dockerfile:1.7
# RenderWeld: REST + MCP server with every engine, FFmpeg and Chrome Headless Shell.
#
#   docker build -t reelforge-studio .                                 # release image (the default target)
#   Development builds: see docs/DEVELOPMENT.md.
#   docker build --target dev -t reelforge-studio:src .                # whole repo + dev dependencies (tests, pnpm dev)
#
#   docker run -p 127.0.0.1:4321:4321 -v reelforge-data:/data \
#     --read-only --tmpfs /tmp:size=1g --shm-size=1g --cap-drop ALL --security-opt no-new-privileges \
#     --security-opt seccomp=deployment/seccomp/chrome.json \
#     -e RENDERWELD_SECRET_KEY="$(openssl rand -base64 32)" \
#     -e RENDERWELD_BOOTSTRAP_KEY=rf_$(openssl rand -hex 24) reelforge-studio
#   (the release image does not start without RENDERWELD_SECRET_KEY or RENDERWELD_SECRET_KEY_FILE; keep a copy)
#
# See docs/DEPLOY.md ("Release image" and "Hardening"), docs/security/HARDENING.md,
# D-039..D-043 and D-085..D-089.
#
# Stages: os (runtime OS packages) -> deps (pnpm, all dependencies) -> chrome,
# build (pre-built engine bundles) and prod-deps (production dependencies only,
# pruned) -> bundle (the server compiled into minified JavaScript; no TypeScript
# sources, D-145) -> release (the runtime: no pnpm/npm, no tests, docs or dev tools;
# non-root UID 10001; tini; healthcheck; read-only root filesystem friendly).
#
# The base image is pinned by digest. BASE_IMAGE may name a mirror of the same
# image (e.g. mirror.gcr.io/library/node:22-bookworm-slim); BASE_DIGEST keeps the pin.
# Behind a TLS-intercepting proxy, pass its CA as an optional build secret (never
# stored in a layer):  --secret id=extra_ca,src=/path/to/ca.crt
# Proxy variables passed as --build-arg HTTPS_PROXY=... are Docker's predefined
# proxy args: they are not declared here, so they do not end up in `docker history`.
ARG BASE_IMAGE=node:22-bookworm-slim
ARG BASE_DIGEST=sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee
# Debian packages come from one dated snapshot of the archive (snapshot.debian.org, #305), so the
# same BASE_DIGEST and DEBIAN_SNAPSHOT always install the same package versions. Security fixes
# arrive by moving the date: bump it weekly (docs/DEPLOY.md, "Reproducible image"). The archive
# is signed: apt checks every index against the base image's Debian keyring, over plain HTTP too.
ARG DEBIAN_SNAPSHOT=20261216T060000Z
ARG DEBIAN_SNAPSHOT_URL=http://snapshot.debian.org/archive

# ---- os: what the runtime needs from Debian ------------------------------------------
FROM ${BASE_IMAGE}@${BASE_DIGEST} AS os
ARG DEBIAN_SNAPSHOT
ARG DEBIAN_SNAPSHOT_URL
ENV DEBIAN_FRONTEND=noninteractive
# FFmpeg (system build with libass for burned captions, D-011, D-107), fonts (Chrome and
# libass render text with them; fc-match picks the caption font), tini, and the
# system libraries Chrome Headless Shell needs (Playwright's list for this
# distribution, playwright-core pinned to the version in pnpm-lock.yaml). Every
# package, and the security updates of the base's own packages, come from the
# DEBIAN_SNAPSHOT archive alone (no moving `apt-get upgrade` against today's mirror).
# Snapshot indexes are past their Valid-Until date by design; the signature check stays on.
# The original sources come back afterwards, so the image itself points at the live mirror.
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    set -e; \
    case "$DEBIAN_SNAPSHOT" in [0-9][0-9][0-9][0-9][0-1][0-9][0-3][0-9]T[0-2][0-9][0-5][0-9][0-5][0-9]Z) ;; *) echo "DEBIAN_SNAPSHOT must look like 20261116T000000Z" >&2; exit 1 ;; esac; \
    cp /etc/apt/sources.list.d/debian.sources /tmp/debian.sources.orig; \
    sed -i -e "s|^URIs: http://deb.debian.org/debian-security\$|URIs: ${DEBIAN_SNAPSHOT_URL}/debian-security/${DEBIAN_SNAPSHOT}|" \
           -e "s|^URIs: http://deb.debian.org/debian\$|URIs: ${DEBIAN_SNAPSHOT_URL}/debian/${DEBIAN_SNAPSHOT}|" /etc/apt/sources.list.d/debian.sources; \
    test "$(grep -c "^URIs: ${DEBIAN_SNAPSHOT_URL}/" /etc/apt/sources.list.d/debian.sources)" = 2 || { echo "the base image's apt sources changed; update the snapshot rewrite" >&2; exit 1; }; \
    echo 'Acquire::Check-Valid-Until "false";' > /etc/apt/apt.conf.d/99reelforge-snapshot; \
    apt-get update \
 && apt-get upgrade -y \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates tini fontconfig \
      fonts-dejavu-core fonts-liberation2 fonts-noto-core fonts-noto-color-emoji \
 && npx -y playwright-core@1.65.1 install-deps chromium-headless-shell \
 && mv /tmp/debian.sources.orig /etc/apt/sources.list.d/debian.sources \
 && rm -f /etc/apt/apt.conf.d/99reelforge-snapshot \
 && rm -rf /var/lib/apt/lists/* /root/.npm /root/.cache /tmp/*

# ---- deps: pnpm and every dependency (dev included, for the bundle builds) -------------
FROM os AS deps
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=1
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/dashboard/package.json apps/dashboard/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/project-schema/package.json packages/project-schema/
COPY packages/media-pipeline/package.json packages/media-pipeline/
COPY packages/engine-remotion/package.json packages/engine-remotion/
COPY packages/engine-motion-canvas/package.json packages/engine-motion-canvas/
COPY packages/engine-html/package.json packages/engine-html/
COPY packages/engine-hyperframes/package.json packages/engine-hyperframes/
RUN --mount=type=secret,id=extra_ca,required=false \
    --mount=type=cache,id=reelforge-pnpm-store,target=/pnpm/store \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    pnpm config set store-dir /pnpm/store && pnpm install --frozen-lockfile

# ---- chrome: Chrome Headless Shell ------------------------------------------------------
# Remotion's ensureBrowser() downloads the build pinned for Remotion 4.0.545 (from
# remotion.media, also for linux/arm64); every engine uses it from a fixed path.
# The linux/arm64 build names its binary `headless_shell` (Remotion's own build);
# /opt/chrome-headless-shell/chrome-headless-shell is the same path on both.
FROM deps AS chrome
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    cd packages/engine-remotion \
 && node --input-type=module -e "import { ensureBrowser } from '@remotion/renderer'; await ensureBrowser();" \
 && BIN="$(find /app -path '*/.remotion/*' -type f \( -name chrome-headless-shell -o -name headless_shell \) | head -n 1)" \
 && { test -n "$BIN" || { echo "no Chrome Headless Shell binary found after ensureBrowser()" >&2; exit 1; }; } \
 && mv "$(dirname "$BIN")" /opt/chrome-headless-shell \
 && if [ ! -e /opt/chrome-headless-shell/chrome-headless-shell ]; then ln -s "$(basename "$BIN")" /opt/chrome-headless-shell/chrome-headless-shell; fi \
 && /opt/chrome-headless-shell/chrome-headless-shell --version

# ---- build: sources and the pre-built engine bundles ------------------------------------
FROM deps AS build
COPY tsconfig.base.json tsconfig.json ./
COPY apps ./apps
COPY packages ./packages
# The Motion Canvas (Vite) browser bundle, built once here so a container never runs a
# bundler (apps/server/src/prebuild.ts). No Remotion: the image ships none, and customers
# with their own Remotion licence build the add-on in deployment/remotion on top (#783).
RUN pnpm exec tsx apps/server/src/prebuild.ts motion-canvas
# The web dashboard (D-115): static files in apps/dashboard/dist, served at /dashboard
# when dashboard.enabled is on. Only dist/ goes into the runtime tree.
RUN pnpm --filter @renderweld/dashboard build
# The runtime tree: package manifests, sources, the engines' scene sources (their
# hash selects the pre-built bundle) and the bundles. No tests, Prisma tooling or docs.
RUN mkdir /out \
 && tar -C /app -cf - \
      --exclude='node_modules' --exclude='*/test' --exclude='packages/db/prisma' --exclude='packages/db/scripts' \
      --exclude='packages/db/prisma.config.ts' --exclude='*.test.ts' \
      --exclude='apps/dashboard/src' --exclude='apps/dashboard/scripts' --exclude='apps/dashboard/build.ts' \
      package.json pnpm-workspace.yaml tsconfig.base.json tsconfig.json apps packages \
    | tar -C /out -xf -

# ---- dev: the whole repository with dev dependencies (tests, `pnpm dev`) ----------------
FROM deps AS dev
COPY . .
COPY --from=chrome /opt/chrome-headless-shell /opt/chrome-headless-shell
ENV RENDERWELD_CHROMIUM_PATH=/opt/chrome-headless-shell/chrome-headless-shell \
    RENDERWELD_CHROMIUM_NO_SANDBOX=1 \
    RENDERWELD_DATA_DIR=/data \
    RENDERWELD_HOST=0.0.0.0
EXPOSE 4321
CMD ["pnpm", "dev"]

# ---- prod-deps: production dependencies only, pruned --------------------------------------
# Vite and the Motion Canvas build plugins are devDependencies (only `build` uses them),
# and so is all of Remotion: `chrome` uses it to fetch Chrome Headless Shell and the
# release image carries none of it (#783). Source maps, type declarations and changelogs go.
FROM deps AS prod-deps
WORKDIR /prod
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/project-schema/package.json packages/project-schema/
COPY packages/media-pipeline/package.json packages/media-pipeline/
COPY packages/engine-remotion/package.json packages/engine-remotion/
COPY packages/engine-motion-canvas/package.json packages/engine-motion-canvas/
COPY packages/engine-html/package.json packages/engine-html/
COPY packages/engine-hyperframes/package.json packages/engine-hyperframes/
RUN --mount=type=secret,id=extra_ca,required=false \
    --mount=type=cache,id=reelforge-pnpm-store,target=/pnpm/store \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    pnpm install --frozen-lockfile --prod --prefer-offline \
 && find node_modules/.pnpm -type f \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.tsbuildinfo' \
      -o -iname 'CHANGELOG*' -o -iname 'HISTORY.md' \) -delete \
 && find node_modules/.pnpm -depth -type d \( -name '__tests__' -o -name '.github' \) -exec rm -rf {} + \
 # Built-in icons (#441): only the SVG files, tags.json, package.json and the LICENSE (ISC and MIT notices) of
 # lucide-static are read; its icon fonts, JavaScript bundles and sprite (about 65 MB) go.
 && for d in node_modules/.pnpm/lucide-static@*/node_modules/lucide-static; do \
      test -f "$d/LICENSE" && test -f "$d/tags.json" && test -d "$d/icons" || { echo "lucide-static changed its layout: $d" >&2; exit 1; }; \
      rm -rf "$d/font" "$d/dist" "$d/sprite.svg" "$d/icon-nodes.json" "$d/rollup.config.mjs" "$d/tsconfig.json"; \
    done \
 && rm -f package.json pnpm-lock.yaml pnpm-workspace.yaml

# ---- bundle: the server compiled, no TypeScript sources (D-145, #863) -----------------------
# The production tree (prod-deps + build) is assembled here, the release marker is written into
# the code, and apps/server/dist/{main,cli,prebuild}.js are compiled from it: our code minified
# into three files, npm packages left in node_modules (separately replaceable, D-040) and
# imported by their path in this very tree. Then every .ts/.tsx file of ours goes, except the
# scene templates the browser bundles are built from (the engines check them against the
# pre-built bundles, and the Remotion add-on builds its bundle from them) and the project
# schema they import. The tree is assembled in /prod and the bundles name /app, where it runs.
FROM deps AS bundle
ARG RENDERWELD_EDITION=release
COPY --from=prod-deps /prod /prod
COPY --from=build /out /prod
COPY scripts/image/bundle-server.mjs /tmp/bundle-server.mjs
RUN set -e; \
    case "$RENDERWELD_EDITION" in release|dev) ;; *) echo "RENDERWELD_EDITION must be release or dev" >&2; exit 1 ;; esac; \
    # Edition (D-039, D-089): a release build marks the code itself as a release image.
    if [ "$RENDERWELD_EDITION" = release ]; then \
      printf '%s\n' "/** Release image (written by the Dockerfile; D-089). */" "export const IMAGE_EDITION = 'release' as 'dev' | 'release';" \
        > /prod/packages/core/src/config/image-edition.ts; \
    fi; \
    node /tmp/bundle-server.mjs --root /prod --runtime-root /app --esbuild-from /app/apps/dashboard/package.json; \
    find /prod/apps /prod/packages -name node_modules -prune -o -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.mts' -o -name '*.cts' \) -print \
      | grep -Ev '^/prod/packages/(project-schema/src|engine-motion-canvas/scenes|engine-remotion/compositions)/' \
      | xargs -r rm -f; \
    find /prod/apps /prod/packages -name node_modules -prune -o -type d -empty -print | xargs -r rmdir -p --ignore-fail-on-non-empty 2>/dev/null || true; \
    test -f /prod/apps/server/dist/main.js && test -f /prod/apps/server/dist/cli.js && test -f /prod/apps/server/dist/prebuild.js; \
    rm -f /tmp/bundle-server.mjs

# ---- release: the runtime image (default target) -------------------------------------------
FROM os AS release
# No package managers in the runtime: they are not used and only add CVE surface.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
 && groupadd --system --gid 10001 reelforge \
 && useradd --system --uid 10001 --gid reelforge --no-create-home --home-dir /tmp --shell /usr/sbin/nologin reelforge \
 && mkdir -p /data && chown 10001:10001 /data && chmod 700 /data \
 && fc-cache -f >/dev/null \
 # No setuid or setgid programs (su, passwd, mount, ...): the server never needs them, and they
 # matter if a buyer runs without no-new-privileges (#858; scripts/image/check-runtime.sh).
 && find / -xdev \( -path /proc -o -path /sys -o -path /dev \) -prune -o -type f -perm /6000 -exec chmod ug-s {} +
COPY --from=chrome /opt/chrome-headless-shell /opt/chrome-headless-shell
COPY --from=bundle /prod /app
# The licences a buyer gets (PolyForm Noncommercial or the Commercial licence), the trademark
# policy and the plain-language guide to both ship next to the code (#779).
COPY LICENSE.md NOTICE COMMERCIAL-LICENSE.md TRADEMARK.md LICENSING.md /app/
COPY LICENSES /app/LICENSES
# The install files `renderweld init` hands out (docker run --rm IMAGE renderweld init | tar -x),
# so buyers install from the image alone: docker-compose.yml (pinned to this image below),
# the seccomp profile and the settings template (env.example is renamed .env.example in the
# archive); `renderweld init remotion` hands out the Remotion add-on build folder, whose
# Dockerfile starts from this image.
COPY deployment/customer/docker-compose.yml deployment/customer/env.example deployment/seccomp/chrome.json /app/customer/
COPY deployment/remotion/Dockerfile deployment/remotion/remotion-install.json deployment/remotion/remotion-install.lock.json /app/customer/remotion/
# `docker exec <container> renderweld keys create --name agent`, `renderweld migrate`, `renderweld licence status`.
RUN ln -s /opt/chrome-headless-shell/chrome-headless-shell /usr/local/bin/chrome-headless-shell \
 && printf '#!/bin/sh\nexec node /app/apps/server/dist/cli.js "$@"\n' > /usr/local/bin/renderweld \
 && chmod 755 /usr/local/bin/renderweld

# Edition (D-039). `release` (default) fixes licence.mode = required and the BuildBase
# licence server and organisation in /app/packages/core/build-info.json: no config
# file, env variable or update_config can change them (get_config shows source
# "build"). The bundle stage also compiled the release marker into the code
# (packages/core/src/config/image-edition.ts), so a release image whose
# build-info.json is removed or replaced refuses to start (D-089). `dev` writes nothing: every setting stays configurable; licence.mode
# "off" is for noncommercial development only (LICENSING.md). LICENCE_SERVER_URL /
# LICENCE_ORG_ID are for test builds against a mock licence server (e2e/docker/run.sh); a
# release build with other values than these defaults is marked "custom" in build-info.json,
# so get_config and get_capabilities say it is not an official RenderWeld image (#539).
# LICENCE_ITEM_IDS (comma-separated) are the BuildBase items sold for this image's
# major version: a key covers one major version (D-142), so a release image accepts
# only keys bought for these items. Required from 1.0.0 (the build fails without it);
# put the new major's items here when the major version changes.
# LICENCE_PUBLIC_KEYS (comma-separated `<kid>:<base64url Ed25519 public key>`) are the
# keys offline licences (RWL1.…) may be signed with; fixed here so an operator cannot add
# their own. Empty: this image refuses offline licences. Public keys only: the private key
# stays with the seller (scripts/licence/).
ARG RENDERWELD_EDITION=release
ARG LICENCE_SERVER_URL=https://api.console.buildbase.app
ARG LICENCE_ORG_ID=6b01478bb42d2c444e99fcd8
ARG LICENCE_ITEM_IDS=
ARG LICENCE_PUBLIC_KEYS=
ARG RENDERWELD_VERSION=0.1.0
ARG VCS_REF=unknown
# The public image name the docker-compose.yml from `renderweld init` points at, with this
# image's version (a leading "v" from a tag name is dropped).
ARG RENDERWELD_IMAGE_NAME=docker.io/renderweld/renderweld
RUN set -e; \
    IMAGE_REF="${RENDERWELD_IMAGE_NAME}:${RENDERWELD_VERSION#v}"; \
    echo "$IMAGE_REF" | grep -Eq '^[a-z0-9][a-z0-9._/-]*[a-z0-9]:[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$' \
      || { echo "RENDERWELD_IMAGE_NAME:RENDERWELD_VERSION is not an image name and version: $IMAGE_REF" >&2; exit 1; }; \
    sed -i "s#@@IMAGE@@#${IMAGE_REF}#" /app/customer/docker-compose.yml; \
    sed -i "s#^ARG RENDERWELD_IMAGE=.*#ARG RENDERWELD_IMAGE=${IMAGE_REF}#" /app/customer/remotion/Dockerfile; \
    if grep -q '@@IMAGE@@' /app/customer/docker-compose.yml; then echo "the compose template is not stamped" >&2; exit 1; fi; \
    case "$RENDERWELD_EDITION" in release|dev) ;; *) echo "RENDERWELD_EDITION must be release or dev" >&2; exit 1 ;; esac; \
    if [ "$RENDERWELD_EDITION" = release ]; then \
      OFFICIAL_LICENCE_SERVER_URL=https://api.console.buildbase.app OFFICIAL_LICENCE_ORG_ID=6b01478bb42d2c444e99fcd8 \
      node -e 'const e = process.env; const keys = (e.LICENCE_PUBLIC_KEYS || "").split(",").map((s) => s.trim()).filter(Boolean); const bad = keys.filter((k) => !/^[A-Za-z0-9_-]{1,32}:[A-Za-z0-9_-]{43}$/.test(k)); if (bad.length || keys.length > 20) { process.stderr.write("LICENCE_PUBLIC_KEYS must be up to 20 comma-separated <kid>:<43-character base64url Ed25519 public key> entries (scripts/licence/keygen.mjs prints one); " + bad.length + " entries do not match\n"); process.exit(1); } const custom = e.LICENCE_SERVER_URL !== e.OFFICIAL_LICENCE_SERVER_URL || e.LICENCE_ORG_ID !== e.OFFICIAL_LICENCE_ORG_ID; process.stdout.write(JSON.stringify({ edition: "release", ...(custom ? { custom: true } : {}), version: e.RENDERWELD_VERSION, revision: e.VCS_REF, locked: { "licence.mode": "required", "licence.serverUrl": e.LICENCE_SERVER_URL, "licence.orgId": e.LICENCE_ORG_ID, "licence.itemIds": (e.LICENCE_ITEM_IDS || "").split(",").map((s) => s.trim()).filter(Boolean), "licence.publicKeys": keys } }, null, 2) + "\n")' \
        > /app/packages/core/build-info.json; \
    fi; \
    chmod -R a+rX,go-w /app; \
    # The check needs a secret key in a release build (#305): a random one for this command only, never stored.
    RENDERWELD_SECRET_KEY="$(head -c 48 /dev/urandom | base64 | tr -d '\n')" RENDERWELD_DATA_DIR=/tmp/check renderweld config check >/dev/null; rm -rf /tmp/*
# OCI labels name RenderWeld (#413). `source` is the GitHub repository (the code is public; the
# image ships it compiled, D-145).
LABEL org.opencontainers.image.title="RenderWeld" \
      org.opencontainers.image.description="Self-hosted video rendering for AI agents (REST + MCP)" \
      org.opencontainers.image.url="https://renderweld.com" \
      org.opencontainers.image.vendor="Jagodana LLC" \
      org.opencontainers.image.source="https://github.com/buildbase-app/reelforge-studio" \
      org.opencontainers.image.licenses="PolyForm-Noncommercial-1.0.0 OR LicenseRef-RenderWeld-Commercial" \
      org.opencontainers.image.version="${RENDERWELD_VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      app.renderweld.edition="${RENDERWELD_EDITION}"

WORKDIR /app
# Database: SQLite at /data/reelforge.db by default; DATABASE_URL (or DATABASE_URL_FILE)
# selects PostgreSQL or MySQL/MariaDB. Migrations run on start (RENDERWELD_MIGRATE_ON_START)
# or with `renderweld migrate` / `--migrate-only`; no Prisma CLI or engine binary is used.
# Chromium's own sandbox is ON (D-086): run the container with
# --security-opt seccomp=deployment/seccomp/chrome.json, which allows the user
# namespaces it needs (Docker's default profile blocks them; renders of html,
# hyperframes and motion-canvas then fail with a clear error). Remotion always disables
# it (D-041). RENDERWELD_CHROMIUM_NO_SANDBOX=1 is an explicit, logged opt-out
# (docs/security/HARDENING.md).
# Writable paths: /data (volume) and /tmp (tmpfs with --read-only); HOME is /tmp.
# The image's defaults are listed in RENDERWELD_IMAGE_DEFAULTS, so a value set under any of a setting's
# names (DATABASE_URL too) replaces them instead of clashing.
ENV NODE_ENV=production \
    HOME=/tmp \
    XDG_CACHE_HOME=/tmp/.cache \
    XDG_CONFIG_HOME=/tmp/.config \
    RENDERWELD_DATA_DIR=/data \
    RENDERWELD_HOST=0.0.0.0 \
    RENDERWELD_PORT=4321 \
    RENDERWELD_CHROMIUM_PATH=/usr/local/bin/chrome-headless-shell \
    RENDERWELD_CHROMIUM_NO_SANDBOX=0 \
    RENDERWELD_IMAGE_DEFAULTS="RENDERWELD_DATA_DIR=/data RENDERWELD_HOST=0.0.0.0 RENDERWELD_PORT=4321 RENDERWELD_CHROMIUM_PATH=/usr/local/bin/chrome-headless-shell RENDERWELD_CHROMIUM_NO_SANDBOX=0" \
    HYPERFRAMES_NO_TELEMETRY=1 \
    CHECKPOINT_DISABLE=1 \
    DO_NOT_TRACK=1

USER 10001:10001
VOLUME ["/data"]
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.RENDERWELD_PORT||process.env.RENDERWELD_PORT||4321)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini", "--"]
# `--migrate-only` after main.js: apply migrations and exit (release step / init container).
CMD ["node", "apps/server/dist/main.js"]
