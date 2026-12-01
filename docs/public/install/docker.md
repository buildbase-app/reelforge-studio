---
title: "Install with Docker"
description: "Run RenderWeld with Docker or docker compose: the image, the hardened defaults, TLS with Caddy, PostgreSQL or MySQL, and backups."
folder: install
slug: docker
order: 1
tags: [install, docker]
---

# Install with Docker

RenderWeld is one Node.js server (REST `/v1` and MCP `/mcp`) that renders
in the same process with FFmpeg and Chrome Headless Shell. Metadata (projects and
their versions, keys, jobs, themes, provider settings, the audit log) lives in a
database: **SQLite on the data volume by default**, or your own PostgreSQL or
MySQL/MariaDB. Asset and render files stay on the data volume, or in an S3,
Azure Blob or Google Cloud Storage bucket ([Storage](/docs/providers/storage)).
Run **one instance per data directory**. To spread renders over several
machines, run the same image as one or more `api` instances and `worker`
instances on PostgreSQL or MySQL with bucket storage (`server.role`, `queue.*`
and `storage.*` in the [configuration reference](/docs/install/configuration)).

**Tested:** the image run on Linux x64, `docker compose up`, a
1080x1920 render with the `motion-canvas`, `html` and `hyperframes` engines through REST and MCP, and the Docker end-to-end
suite on SQLite, PostgreSQL and MySQL; the release image is also built and run
through the Docker end-to-end suite on Linux arm64 (SQLite) in CI. **Not
tested:** macOS and Windows.

How many renders one container does at 1, 2 and 4 vCPU, and the
`limits.renderConcurrency` each size should use: [Sizing](sizing.md).

## docker compose (recommended)

The image is `docker.io/renderweld/renderweld` on Docker Hub, public (no sign-in
needed to pull). The same image, with the same digest and signature, is also at
`ghcr.io/buildbase-app/renderweld` on GitHub Container Registry if you would rather pull
from there or Docker Hub's pull limit for anonymous users (100 pulls per 6 hours per IP
address) gets in your way; use either name in every command below. Both are tagged with each version
(for example `0.9.0`), its minor version (`0.9`) and `latest`, which always
points at the newest release; from 1.0 on, also with the major version (`1`). The
commands on this page use `latest`. The image hands out
its own install files, so you need nothing else:

```bash
mkdir renderweld && cd renderweld
docker run --rm docker.io/renderweld/renderweld:latest renderweld init | tar -x   # docker-compose.yml, chrome.json, .env.example
cp .env.example .env
echo "RENDERWELD_SECRET_KEY=$(openssl rand -base64 32)" >> .env        # keep a copy
docker compose up -d
docker compose ps                                                     # renderweld ... (healthy)
docker compose exec renderweld renderweld keys create --name owner --scopes owner
```

`docker-compose.yml` is pinned to the exact version you took it from (its
`image:` line names that version, not `latest`), so your install stays on that
version until you update it. Instead of the CLI you can set the first owner key
before the first start:
`echo "RENDERWELD_BOOTSTRAP_KEY=rf_$(openssl rand -hex 24)" >> .env`. It is stored
hashed when no key exists yet.

The port is published on `127.0.0.1:4321` only. Change it with `RENDERWELD_PORT`.

`docker-compose.yml` reads its settings (`RENDERWELD_SECRET_KEY`, `RENDERWELD_PORT`,
`RENDERWELD_PUBLIC_URL`, ...) from the shell and `.env`; `.env.example` lists the
common ones.

## Plain docker run

Take `chrome.json` from the image first (`renderweld init` as above), then:

```bash
docker run -d --name renderweld -p 127.0.0.1:4321:4321 --shm-size=1g \
  --read-only --tmpfs /tmp:size=1g --cap-drop ALL --security-opt no-new-privileges \
  --security-opt seccomp=chrome.json -e RENDERWELD_CHROMIUM_NO_SANDBOX=0 \
  -e RENDERWELD_SECRET_KEY="$(openssl rand -base64 32)" \
  -v renderweld-data:/data \
  docker.io/renderweld/renderweld:latest
docker exec renderweld renderweld keys create --name owner --scopes owner
```

The container does not start without `RENDERWELD_SECRET_KEY`. Keep the value you pass: start the container with the
same one every time. Secrets can also come from files: every secret setting has
a `_FILE` variant (`RENDERWELD_SECRET_KEY_FILE=/run/secrets/secret_key`); the file
must be readable by UID 10001.

## What is in the image

`node:22-bookworm-slim` pinned by digest, Debian's FFmpeg, fonts (DejaVu,
Liberation, Noto, Noto Color Emoji), Chrome Headless Shell, production
dependencies only and the pre-built Motion Canvas bundle. It holds **no Remotion**:
to use the Remotion engine, add it with your own Remotion licence
([Add the Remotion engine](/docs/install/remotion)). It runs as
UID:GID 10001:10001 with `tini` as PID 1 and a `HEALTHCHECK` on `/healthz`; data
goes to the `/data` volume.

The published image is the **release** edition: the licence check is fixed on
(`licence.mode: required`, BuildBase as the licence server). Rendering needs a
licence key; see [Licence](/docs/install/licence). An image whose licence check
points at another server or organisation is marked **custom**: `get_config` and
`get_capabilities` report `customBuild: true` with a warning that it is not an
official RenderWeld image.

**Rendering needs no network**:
only the licence check calls out, and, if you added the Remotion engine,
Remotion's usage event to `www.remotion.pro`.

## Verify the image

Every published image is signed by RenderWeld's release workflow with
[cosign](https://docs.sigstore.dev/cosign/system_config/installation/) keyless
signing, GitHub being the identity issuer, and carries its build provenance and
software bill of materials. The signature is stored in cosign 3's bundle format,
so use cosign 3 or later (cosign 2 does not find it). Check an image before you run it:

```bash
# Check that the image is the official, signed RenderWeld build
cosign verify docker.io/renderweld/renderweld:latest \
  --certificate-identity 'https://github.com/buildbase-app/reelforge-studio/.github/workflows/release-image.yml@refs/heads/main' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com

# Optional: the software bill of materials (SPDX) attached to it
docker buildx imagetools inspect docker.io/renderweld/renderweld:latest --format '{{ json .SBOM }}'
```

To check the version you run, use its tag in place of `latest`. The check accepts only a signature
made by the release workflow: an image pushed by anyone else fails it. Run the
image by the digest the check prints (`docker.io/renderweld/renderweld@sha256:...`), not by
the tag. An image that fails this check is not an official RenderWeld build.

## Hardened by default

`docker-compose.yml` runs the container with a read-only root filesystem, `/tmp`
as tmpfs, no Linux capabilities, `no-new-privileges`, a non-root user, and the
seccomp profile `chrome.json` (Docker's default plus the user
namespaces Chromium's sandbox needs), so the `html`, `hyperframes` and
`motion-canvas` engines render with Chromium's sandbox on.

Hosts whose kernel or AppArmor policy blocks unprivileged user namespaces (Ubuntu
23.10 and later restrict them for unconfined programs) need
`RENDERWELD_CHROMIUM_NO_SANDBOX=1` in `.env` instead.

## TLS

For agents on other machines, put a reverse proxy with HTTPS in front of the
server and tell RenderWeld its public address. With [Caddy](https://caddyserver.com)
on the same host, this `Caddyfile` gets and renews the certificate by itself:

```
studio.example.com {
	reverse_proxy 127.0.0.1:4321
}
```

```bash
echo "RENDERWELD_PUBLIC_URL=https://studio.example.com" >> .env
docker compose up -d
```

Point the domain's DNS at the host and open ports 80 and 443.

## PostgreSQL or MySQL

SQLite needs nothing. To use your own PostgreSQL or MySQL/MariaDB server, set
`DATABASE_URL` in `.env` and start again:

```bash
echo "DATABASE_URL=postgresql://renderweld:PASSWORD@db.example.com:5432/renderweld" >> .env
# MySQL: DATABASE_URL=mysql://renderweld:PASSWORD@db.example.com:3306/renderweld?allowPublicKeyRetrieval=true
docker compose up -d
```

Migrations run at every start (or with `renderweld migrate`).

## Sizing

One render at a time is the default. Each render needs, at its peak (measured with the html engine, 30 fps):

| Video size | Memory | CPU |
| --- | --- | --- |
| 1080x1920 | about 0.8 GB | 1 to 1.5 cores while it runs |
| 3840x2160 | about 1.7 GB | 1 to 1.5 cores, about 3 times as long |

To render several at once, set `RENDERWELD_RENDER_CONCURRENCY` to the number of vCPUs (the measured best),
and check the memory for 4K. Renders are CPU-bound, so more than that only makes each render slower. The
H.264 encoder keeps its memory low by default (`RENDERWELD_RENDER_ENCODER_THREADS=2`,
`RENDERWELD_RENDER_ENCODER_LOOKAHEAD=20`). Sizing for many workers, and the measurements behind these numbers:
[Sizing](sizing.md).

## Backups

Back up the database **and** the data volume (asset and render files are not in
the database), and keep `RENDERWELD_SECRET_KEY` with them: without it the stored
secrets in a restored database cannot be read.

```bash
# SQLite, while the server runs (a consistent copy):
docker compose exec renderweld renderweld backup /data/backups/renderweld-$(date +%F).db
# PostgreSQL: dump it with your database's own tools, for example
pg_dump -Fc "$DATABASE_URL" > renderweld.dump
# the data volume (compose names it <folder>_renderweld-data; --volumes-from finds it):
docker run --rm --volumes-from "$(docker compose ps -q renderweld)" -v "$PWD":/b alpine tar -C /data -czf /b/data.tgz .
```

Restore with the same RenderWeld version or an older one than you upgrade to: an
older server refuses a newer database schema.

## Updating

Take the newest version's `docker-compose.yml` from its image (your `.env` stays as
it is) and start it. `--pull always` fetches the newest `latest`, not a copy you
pulled before:

```bash
docker run --rm --pull always docker.io/renderweld/renderweld:latest renderweld init | tar -x docker-compose.yml
docker compose up -d
```

The new container migrates the database on start. Projects, keys and renders are
kept.
