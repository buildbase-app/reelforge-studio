---
title: "How a video is made"
description: "The path of one RenderWeld render from the request to the stored MP4 and the webhook: validation, licence and limits, the queue, the worker's claim, engine renders per scene, fan-out, FFmpeg assembly with audio, captions, checks, storage and events, with the settings that affect each step."
folder: start
slug: how-it-works
order: 3
tags: [start, architecture]
---

# How a video is made

What happens between `render_project` and a playable MP4. Each step names the
settings that change it; every setting is in the
[configuration reference](CONFIG.md), every driver in the
[providers reference](PROVIDERS.md).

```mermaid
flowchart TD
  A[Agent or app<br/>MCP render_project / REST POST /v1/projects/:id/renders] --> B{Auth and request limits<br/>key scope render, rate limits, body size}
  B --> C{Render checks<br/>priority, licence, render limits,<br/>validate_project, backend, quotas}
  C -- refused --> R[4xx with what to fix]
  C --> D[(Job row: queued<br/>+ outbox row with sqs/redis)]
  D -- job.queued --> W1[Webhooks and notifications]
  D --> E[Worker claims the job<br/>priority, fairness, lease]
  E -- job.started --> W1
  E --> F{render.fanOut and<br/>more than one unit?}
  F -- no --> G[Each scene: engine render<br/>Remotion, Motion Canvas, html, HyperFrames<br/>then ffprobe of the clip]
  F -- yes --> U[Units on any worker:<br/>scene or chunk, normalised clip<br/>uploaded to .tmp-runId/units]
  U --> J[Join: concat with stream copy]
  G --> H[FFmpeg assemble:<br/>normalise, concat, music + voice + sfx]
  J --> H2[Audio mixed once over the timeline]
  H --> K[Captions: SRT, VTT, ASS sidecars<br/>and libass burn-in]
  H2 --> K
  K --> L{Checks: size, fps, frames, duration,<br/>AAC audio, full decode<br/>+ timestamps for a join}
  L -- fail --> X[Job failed, nothing stored]
  L --> M[Poster frame, render-manifest.json]
  M --> N[(Commit: rename, or upload to<br/>.tmp keys then copy, manifest last)]
  N --> O[Job succeeded]
  O -- job.succeeded, render.ready --> W1
  O --> P[get_render_output: signed downloadUrl,<br/>captions, checks]
```

## 1. The request

An agent calls MCP `render_project` (or REST `POST /v1/projects/:id/renders`;
`preview_scene` / `POST /v1/projects/:id/preview` for a quick low-resolution
scene). Before anything is looked up, the request passes the per-address limits
`limits.preAuthPerMinute` and `limits.authFailuresPerMinute` (lockout
`limits.authLockoutSeconds` doubling to `limits.authLockoutMaxSeconds`), then the
API key is checked (scope `render`, expiry, IP allowlist), then the per-key
`limits.rateLimitPerMinute` (`limits.rateLimitStore`). JSON bodies are capped by
`limits.maxJsonBytes` on REST and on `/mcp` alike (`413 too_large`).
`/mcp` checks Host and Origin against `server.publicUrl` and
`server.allowedHosts`.

## 2. The manifest

The project was created earlier with `create_project` and edited with
`update_project`, `add_scene` and friends. Every write validates the whole
manifest (schema v0.2; v0.1 is migrated) with Zod and answers
`422 invalid_manifest` with every problem at once (`details.issues`, `path` +
`message`). Each accepted write is a new project version. Assets are referenced
as `asset://<id>`: uploaded, or imported from a URL with `add_asset_from_url`
(https only, private addresses refused, `limits.maxUploadBytes`).

## 3. Render checks, in order

The server runs these checks, in this order, before a job exists:

1. **Priority:** the requested class may not exceed the key's `maxPriority`
   (`403 priority_not_allowed`).
2. **Licence:** renders and previews need a valid licence or the 14-day grace
   (`403 licence_required` / `licence_invalid`); nothing else does
   ([offline use](ISOLATION.md#offline)).
3. **Render limits:** `limits.maxRenderSeconds`, `limits.maxRenderFrames`,
   `limits.maxScenes`, `limits.maxRenderDimension`, `limits.maxRenderFps`
   (`422 render_limit_exceeded` with the limit and the value). The defaults are
   180 s, 5400 frames, 50 scenes, 3840 px and 60 fps; the most they can be
   raised to is 14 400 s, 864 000 frames, 2000 scenes, 4096 px and 60 fps.
4. **Validation:** `validate_project` errors block the render
   (`422 validation_failed`); warnings do not.
5. **Backend:** the manifest's `render.backend` (or the call's `backend`) must
   be configured (`409 backend_not_configured`) and implemented (`local` is;
   `remotion-lambda` is not and answers `501 not_implemented`).
6. **Quotas and admission**, in the same database transaction as the insert:
   the key's renders per day / month, `limits.maxQueuedJobsPerKey`,
   `limits.maxQueuedJobs`, `limits.maxEstimatedWaitSeconds`
   (`429 queue_full` with `Retry-After`). A project with `variants` queues one
   render per variant under one `batchId`.

The job row is written as `queued` and the call answers `202` with the job.
With `queue.dispatch` `sqs` or `redis` the same transaction writes an outbox
row, published right after the commit; with `notify` the transaction sends a
PostgreSQL `NOTIFY`. A `job.queued` event goes to the webhook outbox.

## 4. Queue and claim

With `queue.driver: inprocess` (one instance) the accepting server runs the
job. With `database` (the `api` and `worker` roles), an idle worker claims it:
woken by a broker message or `NOTIFY`, or by its own poll
(`queue.pollIntervalMs` backing off to `queue.pollMaxIntervalMs`; with a broker,
at least every `queue.dispatchFallbackSeconds`). The claim takes the next job by
priority (aged by `queue.priorityAgingSeconds`) and fairly across keys,
skipping keys at `limits.maxRunningJobsPerKey`; it uses `SELECT ... FOR UPDATE
SKIP LOCKED` on PostgreSQL and MySQL. A worker claims nothing while storage is
unreachable or the stored licence state disallows renders. The claim is a lease
(`queue.leaseSeconds`, renewed every quarter); a job whose lease runs out is
queued again, up to `queue.maxAttempts`. On SIGTERM a worker stops claiming and
gives running jobs `queue.shutdownGraceSeconds` before handing them back. Each
worker runs `server.workerConcurrency` jobs at once. The job turns `running`
and emits `job.started`.

Job states: `queued` → `running` → `succeeded`, `failed` or `cancelled`
(`cancel_job`; `retry_job` starts a new job with the same parameters and project version). A job
interrupted by a restart is `failed` (`interrupted`) with `inprocess`, and queued
again with `database`.

## 5. Fan-out (optional)

With `render.fanOut` `scenes` or `scenes+chunks`, the database queue, the
`local` backend and a full render of two or more units, the render job becomes
units (`render_unit`), one per scene, or per `render.chunkSeconds` chunk of a
scene of at least `render.chunkMinSceneSeconds` whose engine renders frame
ranges (Remotion). Any worker takes a unit, renders it, normalises the clip to
the final encoding and uploads it with a small manifest to
`projects/<id>/renders/.tmp-<runId>/units/`. The last unit queues the join
(`render_join`).

## 6. Engine render per scene

The worker resolves the theme and the project's assets (asset files are read
from storage and cached in `storage.cacheDir`), then renders each scene with its
engine:

- `remotion` and `motion-canvas`: built-in templates with the scene's props;
- `html` and `hyperframes`: the agent's HTML and CSS in an offline sandbox
  (Content-Security-Policy, no network, files only from the scene).

Every engine writes an H.264 MP4 of exactly the scene's frames at the output
size and fps, in a temporary directory; `render.sceneTimeoutSeconds` bounds one
scene, `render.chromiumPath` and `render.chromiumNoSandbox` choose the browser
and its sandbox. `ffprobe` checks each clip (size, fps, at least the scene's
frames). Progress goes to the job (`get_job`, `GET /v1/jobs/:id/events`) and,
every 10 %, to `job.progress` subscribers.

### Scene clip cache

Before an engine renders a scene, the worker looks the scene up in the scene
clip cache (#351, D-161; on by default, `render.clipCache.*`). The key is a
SHA-256 of everything the engine is given or reads: the scene after the
manifest's defaults (engine, template, props including media pan and zoom, html,
css, frames, id), the resolved theme (colours, fonts, motion tokens), the
output settings, the platform, a frame range, the alpha, text check and preview flags, the bytes of
every asset the scene or theme names and of every font asset, the engine's own
identity (its version and its browser's), a hash of the studio's code (the
release image's compiled server), the server version, FFmpeg and ffprobe, the
x264 and format settings, the bundled and installed fonts, the CPU architecture
and the workspace. The scene's position, its transition, the audio and the
captions are not in it: they never reach the engine (transitions are made at
assembly, the audio is mixed once per render, captions are burned after
assembly). The one thing a neighbour changes in a scene's own pixels is
`holdEnd` (D-159): the last scene, and a scene followed by a transition, keep
their content to the end instead of animating it out. It is part of the scene
the engine gets, so it is in the key.

A hit copies the clip from storage, after checking that its entry names the
same key and workspace and that the bytes hash to the SHA-256 recorded when it
was kept; an entry that fails is deleted and the scene renders. A miss renders
the scene and keeps the clip (`clip-cache/<key>.mp4` and its entry
`clip-cache/<key>.json`, written last) through the storage driver, under the
workspace's own prefix: fan-out units on any worker and single-worker renders
share it, and one workspace never sees another's clips. Only engines that
declare their output repeatable are cached (`EnginePlugin.cacheIdentity`; the
html engine does not keep a clip whose frames were screenshots, D-153). The
join, audio mix, captions, every check, the seek check's fresh renders and the
contact sheet still run for the whole video, so the result is byte for byte the
file a cold render of the same version makes.

What invalidates a scene: any change to the inputs above, for example its
text, a theme token, the output size or fps, the bytes of an image it shows, a
studio, engine, browser or FFmpeg upgrade, or the scene becoming the last one
or getting (or losing) a transition after it. What does not: editing other
scenes, the scene's own incoming transition, audio or captions; adding,
removing or moving other scenes as long as the scene keeps its place relative
to the end and to the next scene's transition.

The render manifest gives each scene `cache: { status: "reused" | "rendered",
key, sourceRunId, reason }`; `get_render_output` and `get_job`'s result give
`clipCache: { reused, rendered, scenes }`, and each fan-out unit's result says
`cache` and `sourceRunId`. `render_project` with `cache: false` renders every
scene (the fresh clips replace the cached ones); `purge_clip_cache` (admin,
`POST /v1/clip-cache/purge`) empties the workspace's cache and
`get_clip_cache` (`GET /v1/clip-cache`) shows its size. The cache keeps at most
`render.clipCache.maxBytes` per workspace (2 GiB by default; the least recently
used clips go first, after every new clip and in every storage sweep) and drops
clips unused for `render.clipCache.maxAgeDays` (7) in the storage sweep and
`run_storage_cleanup`. `renderweld.render.clip_cache` counts hits and misses by
engine. Measured: [PERFORMANCE.md](PERFORMANCE.md#incremental-re-render-351).

## 7. Assembly and audio

Assembly runs FFmpeg once: it normalises the clips
(pixel format, exact frame counts), concatenates them (with a scene's
`transitionIn` made between two clips: xfade, fade or overlay over the
incoming scene's first frames, the outgoing scene's last frame held under
them, so the length and every scene's start frame stay the same), and mixes the project's
audio (`audio.music` with volume and fade-out, `audio.voice` at its start frame,
`audio.sfx` at their frames) into AAC. A preview of a scene subset gets silence
instead, because its timing differs. A fan-out join concatenates the units'
clips with the concat demuxer and stream copy (no second encode) and mixes the
audio once over the whole timeline; when the project has a transition, the join
runs the assembly filter graph over the units' clips instead (one re-encode of
the picture). FFmpeg comes from `render.ffmpegPath` /
`render.ffprobePath` (Debian's FFmpeg 5.1 in the image).

Voice-overs are made before the render, not during it: `generate_voice`
(ElevenLabs, `providers.elevenlabs.apiKey`) stores the audio as an asset with
word timestamps and sets `audio.voice`.

## 8. Captions

After assembly, the caption pass builds
cues from the manifest's caption cues (written or imported with `import_captions`) or from
the voice's word timestamps, styles them from the theme's caption tokens inside
the platform's safe area, writes SRT, WebVTT and ASS sidecars, and with mode
`burned` or `both` burns them in with libass. The mode comes from the manifest's
caption mode, the render's `captions` override or the server default
`captions.defaultMode`; off by default. Caption QA
(line length, reading speed, gaps) is reported with the render.

## 9. Checks

`finishRender` probes the result and refuses it (`validate:output`, job
`failed`) unless the size, fps, frame count, duration (within one frame) and AAC
audio match, and FFmpeg decodes every frame (`assertDecodable`). A join also
checks that every frame appears once, one frame apart, and that audio and video
have the same length. Then the poster is cut from the finished picture
(`render.poster.*`: by default 540 px wide, at the first frame of the first
scene's hold, after its entrance; `poster.png` or `poster.jpg`), the contact
sheet is made, and `render-manifest.json` is written last: versions (server, Node, FFmpeg, engines,
browser), the FFmpeg arguments, the checks, caption results and the project as
rendered.

## 10. Storage

Nothing is visible until every check passed:

- `storage.driver: local`: the render is built in `renders/.tmp-<runId>` and
  renamed to `renders/<runId>`;
- `s3`, `azure`, `gcs`: built in `<cacheDir>/render-staging/`, uploaded to
  `.tmp-<runId>/` keys, copied to `<runId>/` with the manifest last, and the
  staging directory removed. A failure leaves nothing behind; a render is never
  overwritten.

Every file of one render sits under one key prefix,
`projects/<projectId>/renders/<runId>/` (in a workspace other than the default,
under `workspaces/<id>/` first): the delivered file (`final.mp4` or another
format's), the poster, `contact-sheet.jpg`, caption sidecars, the scene clips
under `clips/` and `render-manifest.json`. Uploaded assets are under
`assets/<assetId>/`, cached scene clips under `clip-cache/`. The H.264 encode of
the delivered MP4 follows `render.encode.*` (CRF, preset, profile, level,
bitrate cap, AAC bitrate), recorded in the manifest's `output.encode`; with the
defaults the file is the same, byte for byte, as before these settings existed.
Download links last `storage.signedUrlTtlSeconds` (1 hour by default).
Layout and lifecycle: [storage providers](providers/storage.md#what-is-stored-where).

Retention later removes old renders per `storage.retention.*`, previews sooner
with `previewDays`, and unused assets with `sourceAssetDays` / `mediaAssetDays`
when set. A legal hold (`set_legal_hold`, admin) keeps a project, render or
asset from retention and from every delete (`409 legal_hold`) until it is
cleared. The orphan sweep (`run_orphan_sweep`, owner, a dry run by default)
finds files no database row names, outside a grace period; see
docs/providers/storage.md, "Lifecycle".

## 11. Result and events

The job turns `succeeded` with the render summary. The webhook outbox gets
`job.succeeded` and `render.ready` (and `job.failed` on failure); every
endpoint subscribed to them receives a signed webhook, a chat message or an
email, retried with backoff (`webhooks.*`). The agent calls `get_render_output`
(`GET /v1/renders/:id`): a `downloadUrl` signed by the bucket or by the server
(`storage.downloads`), the poster, the caption files and the checks. Spans for
the request, the job, every engine render and every FFmpeg step go to the OTLP
endpoint if one is set (`observability.*`); counts and durations are on
`/metrics`.

## Where each setting acts

| Step | Settings |
| --- | --- |
| Request | `limits.preAuthPerMinute`, `limits.authFailuresPerMinute`, `limits.authLockoutSeconds`, `limits.authLockoutMaxSeconds`, `limits.rateLimitPerMinute`, `limits.rateLimitStore`, `limits.maxJsonBytes`, `limits.maxUploadBytes`, `server.allowedHosts`, `server.trustProxy` |
| Render checks | `licence.*`, `limits.maxRenderSeconds`, `limits.maxRenderFrames`, `limits.maxScenes`, `limits.maxRenderDimension`, `limits.maxRenderFps`, `limits.maxQueuedJobsPerKey`, `limits.maxQueuedJobs`, `limits.maxEstimatedWaitSeconds` |
| Queue and claim | `server.role`, `server.workerConcurrency`, `limits.renderConcurrency`, `limits.maxRunningJobsPerKey`, `queue.*` |
| Fan-out | `render.fanOut`, `render.chunkSeconds`, `render.chunkMinSceneSeconds` |
| Engine render | `render.chromiumPath`, `render.chromiumNoSandbox`, `render.sceneTimeoutSeconds`, `render.clipCache.*`, `storage.cacheDir` |
| Assembly, captions, checks | `render.ffmpegPath`, `render.ffprobePath`; per project: `audio`, `captions`, `output` |
| Storage | `storage.driver`, `storage.s3.*`, `storage.azure.*`, `storage.gcs.*`, `storage.retention.*`, `storage.downloads` |
| Events | `webhooks.*`, `notifications.email.*`, `audit.sinks`, `observability.*` |
