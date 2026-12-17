# RenderWeld

Self-hosted, AI-agent-driven short-form video studio. You run the server on
your own machine or cloud; your AI agent (tested with Claude Code; Codex,
Cursor and other MCP clients are not tested yet) drives it through **MCP** (`/mcp`) or **REST** (`/v1`) with API keys
you create. The agent decides the scenes; the server validates, renders with
**Motion Canvas**, **HTML/CSS**, **HyperFrames** or (optional, with your own
licence) **Remotion**, assembles
one MP4 with FFmpeg and checks it. No AI provider is required.

The code is open: every line is public in this repository, under a
source-available licence (see [Licensing](#licensing-read-before-you-sell-or-deploy) below for what that allows).

> **Status: RenderWeld 1.0.** Tested on Linux x64; the release image is also
> built and tested on Linux arm64 in CI. macOS and Windows are not tested yet.
> What is done, partial and missing: `docs/AGENT_PLATFORM.md` (STATUS).

## Quick start (server first)

Developing on the studio? Two commands do everything below, and
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) covers every platform and problem:

```bash
pnpm dev:setup    # checks prerequisites, installs, writes .env.local with generated keys
pnpm dev:all      # API + MCP + dashboard with reload; prints the URLs and a `claude mcp add` line
```

By hand:

Requirements: Node 22, pnpm 10 (`corepack enable`), FFmpeg (6.1 tested), and
Chrome Headless Shell (`npx playwright-core install chromium-headless-shell`
or `npx remotion browser ensure`).

```bash
pnpm install
export RENDERWELD_CHROMIUM_PATH=/path/to/chrome-headless-shell
pnpm keys:create --name me        # prints an rf_... key once
pnpm dev                          # REST http://127.0.0.1:4321/v1, MCP http://127.0.0.1:4321/mcp
```

Step-by-step tutorials for every agent and engine, each with a proof run: [docs/tutorials](docs/tutorials/README.md).

Connect an agent (more in `docs/CONNECT_AGENTS.md`):

```bash
claude mcp add --transport http renderweld http://127.0.0.1:4321/mcp \
  --header "Authorization: Bearer rf_..."
```

Or with Docker (`docs/DEPLOY.md`):

```bash
export RENDERWELD_SECRET_KEY=$(openssl rand -base64 32)    # required; keep a copy
export RENDERWELD_BOOTSTRAP_KEY=rf_$(openssl rand -hex 24)
docker compose up -d --build      # then use $RENDERWELD_BOOTSTRAP_KEY as the admin key
```

Released images: `docker.io/renderweld/renderweld` on Docker Hub, signed with
cosign. Install and verify:
[docs/public/install/docker.md](docs/public/install/docker.md). Publishing a
release (setup and steps): [docs/runbooks/RELEASE-IMAGE.md](docs/runbooks/RELEASE-IMAGE.md).

Developers: `pnpm typecheck`, `pnpm test` (`RENDERWELD_REQUIRE_BROWSER=1` in
CI), `pnpm spike` (standalone two-engine render). Local setup, test tiers,
databases and running the studio next to the store site
(`scripts/dev/both.sh`): [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). See also
`AGENTS.md`, "Working in this repo".

## What works today

- **Server** (`apps/server`): REST `/v1` and MCP `/mcp` (official MCP SDK,
  Streamable HTTP) over the same handlers; <!-- mcp-tool-count -->103<!-- /mcp-tool-count --> MCP tools (generated list:
  [docs/public/mcp/tools.md](docs/public/mcp/tools.md)), resources (incl. a workflow guide), prompts
  `make_reel`/`plan_reel`/`review_reel`; API keys with scopes, expiry, rotation and
  quotas; per-key rate limit; jobs with progress (SSE), logs, cancel and retry;
  paged lists (`list_projects`, `list_jobs`, `list_assets`: `limit`, `cursor`,
  `nextCursor`); output download with Range.
- **Manifest v0.2** (`packages/project-schema`): brief, theme, per-scene
  `durationSeconds` or `durationFrames`, voice/music/sfx, assets, captions
  (burned in or as SRT/VTT/ASS sidecars, word highlight from voice timings;
  docs/CAPTIONS.md); v0.1 files are migrated automatically.
- **Engines**: Remotion (`kinetic-title`; optional, not in the official image:
  docs/public/install/remotion.md), Motion Canvas (`animated-explainer`,
  headless via its own Renderer), HTML (`html-title` or agent HTML/CSS, seeked
  per frame in a network-blocked sandbox), HyperFrames (`hyperframes-title` or
  agent compositions, local renderer only). Themes `default`, `midnight` and
  custom ones drive colours and fonts in every template.
- **Pipeline**: per-scene renders → exact-frame assembly with music, voice and
  sound effects → ffprobe + full decode checks → render manifest with tool
  versions. Outputs are never overwritten.
- **Providers/backends**: ElevenLabs TTS (word timestamps, cost
  acknowledgement, content-hash cache; tested with a mocked API only);
  remotion-lambda reports its configuration but does not render in v0.1.
- **Licence**: activates with a licence key from BuildBase (a free Personal
  key for noncommercial use or a paid Commercial key; only the key and a random
  instance id are sent; daily check, 14 days offline grace; one activation per
  deployment however many api and worker instances); without a valid licence
  renders are refused and everything else works. Runs on a free Personal key
  for noncommercial use, or a Commercial key. See
  [docs/public/install/licence.md](docs/public/install/licence.md).
- **Data and settings**: metadata in SQLite (default), PostgreSQL or
  MySQL/MariaDB by `DATABASE_URL`; files on local disk, S3-compatible, Azure
  Blob or Google Cloud Storage; one configuration schema
  ([docs/CONFIG.md](docs/CONFIG.md), generated) with runtime changes over the API.
- **Operations**: structured logs, Prometheus metrics and OpenTelemetry traces;
  an audit log; signed webhooks and Slack/Discord/Teams/email notifications.
- **Scaling** ([docs/providers/queue-and-scaling.md](docs/providers/queue-and-scaling.md)):
  a database job queue with `api` and `worker` roles of one image; job
  priorities (`interactive` > `standard` > `batch`) with fair claims across keys
  and admission by estimated queue wait; queue dispatch by polling with backoff
  or PostgreSQL LISTEN/NOTIFY (`queue.dispatch`); render fan-out over several
  workers (`render.fanOut`: `off` by default, `scenes`, or `scenes+chunks`,
  which also splits long Remotion scenes into frame ranges); connection pooling
  (PgBouncer recipe) and a read replica for list reads. Load test results,
  all lower bounds on a shared machine: [docs/PERFORMANCE.md](docs/PERFORMANCE.md).
- **Deployment**: hardened release image (amd64 and arm64) and compose (built
  and run here), Kubernetes manifests with a KEDA autoscaling recipe (run on
  kind), deploy guides ([docs/DEPLOY.md](docs/DEPLOY.md)).

## Licensing: read before you sell or deploy

- **RenderWeld does not include Remotion.** The official image ships without it;
  customers who want the Remotion engine install it themselves with their own
  Remotion licence (docs/public/install/remotion.md, D-143). Remotion is free
  for individuals and teams of up to 3 people; larger companies need a paid
  Remotion licence. See Remotion's licence terms on remotion.dev. The Remotion
  engine is built with Remotion; Remotion has its own licence:
  <https://www.remotion.dev/docs/license/pricing>.
- Motion Canvas is MIT; HyperFrames is Apache-2.0. FFmpeg is LGPL/GPL
  depending on the build (we use the system FFmpeg).
- No fonts, music or footage are bundled. Templates use system fonts.
- Full inventory: `LICENSES/THIRD_PARTY.md`. Network egress: `docs/PRIVACY.md`.

RenderWeld itself is **source-available** (open code), not open source
(`LICENSING.md`):

- Noncommercial use (hobby, study, research, noncommercial organisations) is
  free under the **PolyForm Noncommercial License 1.0.0** (`LICENSE.md`). The
  released image asks for a free Personal licence key.
- Anything that earns money needs a paid **RenderWeld Commercial License**
  (one-time, `COMMERCIAL-LICENSE.md`), sold at
  <https://renderweld.com/pricing>.
- Reselling, rebranding, redistributing or hosting RenderWeld for others is not
  permitted under either licence; the name and logo are not licensed
  (`TRADEMARK.md`). Required notices: `NOTICE`.

## Built with BuildBase

RenderWeld's licence keys, public docs and demo gallery run on
[BuildBase](https://buildbase.app), a backend for SaaS apps (sign-in,
workspaces, billing and selling, content, notifications and agent access). The
studio has no BuildBase SDK dependency; it calls BuildBase's HTTP API:

- **[Licence keys](https://docs.buildbase.app/billing/orders#license-keys)**:
  the server validates, activates and deactivates its key with BuildBase's
  licence API (`packages/core/src/licence.ts`). The Personal and Commercial
  keys are BuildBase licence keys.
- **[Docs](https://docs.buildbase.app/content/blogs-and-docs)**:
  `pnpm docs:sync` publishes `docs/public/` to BuildBase Docs
  (`scripts/docs/sync-buildbase.mjs`).
- **[Collections](https://docs.buildbase.app/collections/overview)**:
  `pnpm gallery publish` stores one record per demo reel in the `gallery`
  collection (`scripts/gallery/src/publish.ts`).
- **[Blueprints](https://docs.buildbase.app/blueprints/overview)**: the
  console setup page (`out/console/buildbase-console-setup.md`, not committed) is
  built from blueprint exports by `pnpm capture`
  (`scripts/capture/steps/console.mjs`).

The public site (sign-in, buying and claiming keys, docs, gallery) is built on
BuildBase too: see
[its README](https://github.com/buildbase-app/reelforge-selling-public-site#built-with-buildbase).

## Layout

```
apps/server/            REST + MCP server, CLI
packages/core/          plugins, service, stores, jobs, render pipeline, providers
packages/project-schema manifest v0.2 + migration, templates, themes
packages/db             Prisma repositories (SQLite, PostgreSQL, MySQL), migrations
packages/media-pipeline FFmpeg/ffprobe
packages/engine-*       remotion, motion-canvas, html, hyperframes
deployment/             compose overlays, Kubernetes + KEDA, observability, seccomp
docs/                   spec, decisions, status, deploy, agents, privacy, tutorials
e2e/                    Docker and Kubernetes end-to-end suites and their test services
examples/               sample manifests
scripts/spike.ts        standalone render
```
