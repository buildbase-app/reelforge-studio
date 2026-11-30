# Privacy and network egress

**RenderWeld has no telemetry.** It does not collect analytics, check
for updates or report errors anywhere. Projects, assets, renders, logs and
keys stay in the operator's data directory. The one call home is the licence
check (below): it sends the licence key and a random instance id, nothing
else.

Below is every network connection the software can make, when, and how to
avoid it. Checked against the code and dependencies on 2026-11-21. If you
find another one, it is a bug: please report it. Why one installation never
talks to another, running offline and checking the egress with network
policies: [Isolation guarantees](ISOLATION.md).

## At install time

You install RenderWeld by pulling the release image. The image already
contains everything the server uses to render: Node.js and its dependencies,
FFmpeg, fonts, Chrome Headless Shell and its system libraries. Nothing else is
downloaded at install time or when the server starts.

| Destination | When | Why | Avoid by |
| --- | --- | --- | --- |
| Docker Hub (`registry-1.docker.io`, `auth.docker.io` and `production.cloudflare.docker.com`, where it sends downloads) | `docker pull`, or `docker compose up` / `docker run` when the image is not on the machine yet | The `docker.io/renderweld/renderweld` image | Pull it once through a registry mirror or proxy you run, or `docker save` / `docker load` it onto machines without access |
| GitHub Container Registry (`ghcr.io` and `pkg-containers.githubusercontent.com`, where it sends downloads) | Only if you pull the same image from there instead, as `ghcr.io/buildbase-app/renderweld` | The same image | As above |
| `registry.npmjs.org`, and Docker Hub for the `node:22-bookworm-slim` base image and the `docker/dockerfile:1.7` build syntax | Only when you build the optional Remotion add-on image ([Add the Remotion engine](/docs/install/remotion)) | Remotion's packages and the build's base images | A private npm mirror and a registry mirror |

## At run time

| Destination | When | Why | Control |
| --- | --- | --- | --- |
| None | Default | Rendering, validation and storage are local (`storage.driver: local`) | — |
| Licence server: `api.console.buildbase.app` (`licence.serverUrl`) | Only when a licence key is set, and only from `api`/`all` instances (workers never call it): once a day **per deployment** (all instances sharing one database make one check between them), at the first start of a deployment, when the key is set or changed (`activate_licence`, `update_config`, `renderweld licence activate`), on `deactivate_licence`, and retries after a failed check (from 1 minute, doubling, at most every 6 hours; longer if the server asks with `Retry-After`) | Licence activation and validation: `POST /api/v1/licenses/<orgId>/activate`, `/validate` or `/deactivate` with the JSON body `{ "key": "<licence key>", "instance": "<instance id>" }`. **Nothing else is sent**: no credentials, no custom headers, no hostname, no project, asset, usage or customer data, no other setting. The instance id is random (`rf-<UUID>`), created once and stored in the database (`LicenceState`), so it identifies this installation only and moves with its database. As with any HTTPS request, the licence server sees the server's IP address and Node's default `User-Agent` | No key: no request. Offline: renders keep working for 14 days after the last successful check, then are refused until a check succeeds. Behind a proxy set `HTTPS_PROXY` and `NODE_USE_ENV_PROXY=1` |
| Your storage endpoint: AWS S3 / an S3-compatible endpoint (`storage.s3.endpoint`), Azure Blob (`*.blob.core.windows.net` or `storage.azure.accountUrl`), Google Cloud Storage (`storage.googleapis.com`); for ambient credentials also the cloud's identity endpoints (EC2/ECS metadata, AWS STS, Azure IMDS / Entra ID, the GCE metadata server, Google OAuth) | Only when `storage.driver` is `s3`, `azure` or `gcs`: every asset upload, render commit, read, listing, cleanup and `/readyz` check (cached 10 s) | Your asset and render files and their keys (`assets/<id>/...`, `projects/<id>/renders/...`), authenticated with your credentials. Download links you give out (`downloadUrl`) point at the bucket and are signed for one file, read-only, for `signedUrlTtlSeconds` (1 h) | `storage.driver: local` (default) sends nothing. Endpoints are start-up settings, never changeable over the API; plain http only to internal hosts. `storage.downloads: proxy` keeps clients away from the bucket |
| Your OpenTelemetry collector (`audit.otlpEndpoint`) | Only when `otlp` is in `audit.sinks` and the endpoint is set (off by default): within a second of each audited action, in batches | Audit entries as OTLP/HTTP JSON logs: time, action, result, actor key id and name, target, client IP, user agent, request id and the entry's `data` (never secret values). Goes only to the host you configure | Unset or not selected: nothing is sent. A collector that is down never blocks a request; the server logs that entries were not delivered (they stay in the database) |
| Webhook and chat endpoints you register (`create_webhook`, `POST /v1/webhooks`, `renderweld webhooks create`): any https URL, e.g. your n8n/Zapier/Make hook, `hooks.slack.com`, `discord.com`, a Teams Workflows URL | Only when an admin registered an endpoint (none by default): for each subscribed event (job state changes, render ready, licence state, key created/revoked, config changed, optionally every audit entry), retried for about 24 h on failure, and on `test_webhook` / replay | The event as JSON: type, time, ids (job, project, render, key, webhook), job status and error message, render dimensions and API URLs, changed setting **names**, licence status, and for `audit.entry` the audit entry. Never API keys, provider keys, signing secrets, signed download links, manifests, prompts or media. Webhooks carry a Standard Webhooks HMAC signature; chat channels get the same facts as text | No endpoints: nothing is sent. https only and no private/loopback/link-local addresses (checked at connect time) unless the start-up settings `webhooks.allowHttp` / `webhooks.allowPrivateNetworks` allow them (never changeable over the API). Delete or disable an endpoint with `delete_webhook` / `update_webhook` |
| Email: your SMTP server (`notifications.email.smtp.host`), `api.resend.com`, `api.postmarkapp.com`, `api.sendgrid.com` (or `api.eu.sendgrid.com`), `email.<region>.amazonaws.com` (Amazon SES; plus the AWS identity endpoints for ambient credentials) | Only when an admin created an email channel with that provider and configured its credentials: for each subscribed event | A plain-text email to the recipients of that channel: the event title and the same facts as above, from `notifications.email.from`. The provider sees the recipients, the sender and the text | No email channel: nothing is sent. Base URLs are start-up settings (tests point them at stubs); credentials are secret settings (`_FILE` or encrypted in the database) |
| The URL an agent passes to `add_asset_from_url` / `POST /v1/assets {url}` | Only on that call | Import an asset | https only, private/loopback/link-local addresses refused (checked at connect time), size and type limits. Restrict by not granting `write` |
| `api.elevenlabs.io` | Only when an ElevenLabs key is set (`RENDERWELD_ELEVENLABS_API_KEY`, `configure_provider` or a workspace's own with `configure_workspace_provider`) **and** an agent calls `generate_voice` / `run_provider` with `acknowledgeCost: true` | Text-to-speech. Sends the text, voice id and model id with the operator's key | Leave the key unset. Identical requests are served from the local cache |
| Speech-to-text (`transcribe_captions`) | Never: the provider runs locally (faster-whisper, in an optional image layer that is not part of the release image) with `HF_HUB_OFFLINE=1` and models loaded with `local_files_only`; the voice-over never leaves the server. The model is downloaded from `huggingface.co` only when that layer is built, never by the server | — | Without the layer speech-to-text is off. A cloud STT plugin would have to be listed here |
| Remotion browser download (`remotion.media`) | Never in the server: the Remotion engine refuses to render without `RENDERWELD_CHROMIUM_PATH` instead of downloading | Chrome Headless Shell | The image sets `RENDERWELD_CHROMIUM_PATH` to its own Chrome Headless Shell |
| Remotion licence usage events (`www.remotion.pro`) | Never from the official image, which ships no Remotion. Only with the Remotion add-on image you build yourself and the Remotion engine turned on with your Remotion licence key (`engines.remotion.licenseKey`): RenderWeld passes the key to Remotion's `renderMedia()` as Remotion's licence requires, and Remotion then sends a usage event after each Remotion render or preview | Remotion's usage-based licensing: your Remotion key, your server's IP address and whether the render was production (previews are reported as not production) | Leave the Remotion engine off (the default). See [Add the Remotion engine](/docs/install/remotion) |
| HyperFrames telemetry (`us.i.posthog.com`) and update checks | Never: the HyperFrames CLI has opt-out telemetry; RenderWeld always runs it with `HYPERFRAMES_NO_TELEMETRY=1`, `DO_NOT_TRACK=1`, `HYPERFRAMES_NO_UPDATE_CHECK=1`, `HYPERFRAMES_NO_AUTO_INSTALL=1`, `HYPERFRAMES_SKIP_SKILLS=1` and a filtered environment (no provider keys) | — | Tested: the environment HyperFrames is started with, and a render under `strace` that sends nothing outside loopback |
| Google's public DNS address (`2001:4860:4860::8888`) | Never sent anything: every engine's Chromium checks whether IPv6 is routable by `connect()`ing a UDP socket to `[2001:4860:4860::8888]:443` before its first page load. A UDP `connect()` only asks the kernel for a route and puts no packet on the network; Chrome 157 has no switch for it. DNS over HTTPS is off in the shipped browser | — | Tested: the egress check under `strace` fails if anything is sent on that socket, or on TCP to that address |
| Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) | Never: HyperFrames resolves web fonts with its CLI's own `fetch` and would send the font family and the characters used on the page (`text=`). RenderWeld preloads a guard into the CLI that refuses that request before any DNS lookup or connection; a font that is not installed falls back to the CSS fallback font. No engine fetches fonts from the network (html, Remotion and Motion Canvas renders with a missing web font: 0 connections outside loopback under `strace`, 2026-11-23) | — | Put font files in the project's assets. Tested: the CLI's environment loads the guard, and a HyperFrames scene that names a missing web font renders offline with the fallback font |
| Your OAuth authorization server (`security.oauth.issuer`): its metadata (`/.well-known/oauth-authorization-server`, OpenID discovery) and JWKS | Only when an operator sets `RENDERWELD_MCP_OAUTH_ISSUER`: when the first access token arrives, every 10 minutes after that, and for an unknown key id (at most every 30 s) | Plain GET requests, no token, no user data | Leave the issuer unset: nothing is sent |
| Your OpenTelemetry endpoint (`observability.otlp.endpoint`) | Only when an operator sets the endpoint **and** selects `otlp` for traces (the default once an endpoint is set), logs or metrics (file, env or `update_config`, owner key only, audit-logged) | Traces (HTTP route templates, status codes, job/render/project ids, engine names, durations), log records (the same redacted lines as stdout) and metrics (counts, durations, licence state), with `service.name`, `service.version` and `renderweld.edition`. Never API keys, provider keys, request bodies, prompts, manifests or media. The headers you configure (often a vendor API key) are sent with each request | No endpoint: nothing is sent ([Observability](providers/observability.md)). `GET /metrics` is pulled by your Prometheus, nothing is pushed |
| Your queue dispatch broker: Amazon SQS (`sqs.<region>.amazonaws.com` or `queue.sqs.endpoint`; plus the AWS identity endpoints for ambient credentials) or your Redis server (`queue.redis.url`) | Only when `queue.dispatch` is `sqs` or `redis` (default `poll`: nothing): each instance sends the id of every job that becomes claimable; workers long-poll (SQS, 20 s) or block-read (Redis, 5 s) while idle and acknowledge each message | Job ids only (`r:<job id>`): no parameters, projects, keys, media or other data. Authenticated with your credentials | Leave `queue.dispatch` at `poll` or `notify`. Endpoints and URLs are start-up settings, never changeable over the API |
| Remotion Lambda (AWS) | Never: the backend only checks its configuration and refuses to render | — | — |

## Inside renders

Scene code never reaches the network:

- **html engine:** agent HTML runs in a Content-Security-Policy shell that
  blocks scripts and every non-`data:` resource; the browser context is
  offline and every request except `data:` is aborted.
- **hyperframes engine:** a CSP allows only the renderer's own local file
  server and `data:`/`blob:` URLs; external `<script src>` is rejected; files
  outside the scene folder are refused. Outside the page, the browser and the
  renderer's downloads go to a deny-all proxy, and the CLI's own `fetch`
  (web fonts) is refused before it connects: fonts come only from the
  project's files, the machine's installed fonts or HyperFrames' bundled ones.
- **Remotion and Motion Canvas:** built-in templates only (no agent code);
  they load their bundles from a local server on 127.0.0.1.

## Secrets

- API keys are stored as salted SHA-256 hashes in the database (`ApiKey`
  table); the plain key is shown once.
- Provider keys come from environment variables, or are set with an owner key
  with `configure_provider` / `update_config` (a workspace's own key with an
  admin key and `configure_workspace_provider`) and stored in the database
  encrypted with AES-256-GCM (`RENDERWELD_SECRET_KEY`). Protect the
  database and its backups; the default SQLite file is mode 0600.
- The licence key comes from `RENDERWELD_LICENCE_KEY` / `_FILE` or the config
  file, or is set with `activate_licence` / `POST /v1/licence` and stored like
  other secrets (encrypted, `licence.key`). It is never returned in full: the
  API, CLI, logs and audit log show the first group only
  (`ABCDE-*****-*****-*****-*****`). The licence state table stores the last
  answer of the licence server, timestamps, and an HMAC of the key (to know
  which key the answer belongs to), never the key.
- Database connections go only to the database you configure with
  `database.url` (`RENDERWELD_DATABASE_URL`; default: a local SQLite file, no network). Prisma's client
  sends no telemetry; the Prisma CLI (developer tooling only, not run by the
  server) is run with `CHECKPOINT_DISABLE=1` in the image. The API only reports whether a
  setting is set and its source (`api`/`env`), never the value.
- Signed download links are HMAC-SHA256 with a random key in
  `<data>/signing.key` (mode 0600); each link covers one file of one render
  and expires (1 hour by default). Anyone holding a link can download that
  file until it expires.
- Provider keys are never written to
  manifests, render manifests, job logs or API responses, and the HyperFrames
  child process does not receive them.
- Webhook URLs (chat URLs carry their token) and webhook signing secrets
  (`whsec_...`, shown once) are stored encrypted with `RENDERWELD_SECRET_KEY`
  (AES-256-GCM); without it endpoints cannot be created. Lists show the URL
  masked to its host and first path segment. Email provider credentials are
  secret settings (`_FILE`, or encrypted in the database).
- Logs contain project ids, scene ids and tool output, not request bodies.
