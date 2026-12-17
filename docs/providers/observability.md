# Observability providers: logs, metrics, traces

RenderWeld writes structured logs, serves or pushes metrics, and sends
traces, each through a provider you select by configuration. Every setting can be set in the config file
(`RENDERWELD_CONFIG`), by environment variable, or at runtime with an owner key
(`update_config` / `PATCH /v1/config`; except `observability.serviceName`,
which is read at start). Runtime changes take effect at once, without a
restart. The full list of settings is in the [Configuration reference](../CONFIG.md#observability).

Nothing leaves the server unless you configure an OTLP endpoint
([Privacy and network egress](../PRIVACY.md)).

## Provider matrix

"Tested" means at least one passing case in the [test case table](#test-cases)
below runs it against a real receiver. Vendor rows are examples of where the
OTLP provider can point; they have not been run against the vendors.

| Signal | Provider | Status | Settings it needs | Passing cases |
| --- | --- | --- | --- | --- |
| Logs | `stdout`: JSON lines (default) | **Tested** | none (`observability.logs.exporter: stdout`) | OBS-01, OBS-03, OBS-E2E-01 |
| Logs | `pretty`: `[renderweld] ...` lines (human-readable) | **Tested** (unit) | `observability.logs.exporter: pretty` | OBS-01 |
| Logs | `otlp`: OpenTelemetry log records (plus JSON lines on stdout) | **Tested** | `observability.logs.exporter: otlp`, `observability.otlp.endpoint` | OBS-08, OBS-E2E-05 |
| Metrics | `prometheus`: `GET /metrics` scrape (default) | **Tested** | `observability.metrics.bearerToken` (or `observability.metrics.allowAnonymous`) | OBS-04, OBS-05, OBS-06, SECT-20, OBS-E2E-02, OBS-E2E-03 |
| Metrics | `otlp`: push every `exportIntervalSeconds` | **Tested** | `observability.metrics.exporter: otlp`, `observability.otlp.endpoint` | OBS-09, OBS-E2E-06 |
| Metrics | `off` | **Tested** | `observability.metrics.exporter: off` | OBS-06 |
| Traces | `otlp` (default once an endpoint is set) | **Tested** | `observability.otlp.endpoint` | OBS-07, OBS-10, OBS-E2E-04 |
| Traces | `off` (default without an endpoint) | **Tested** | none | OBS-10, OBS-15 |
| Transport | OTLP/HTTP `http/protobuf` (default) to an OpenTelemetry Collector | **Tested** | `observability.otlp.protocol: http/protobuf` | OBS-E2E-04, OBS-E2E-05, OBS-E2E-06 |
| Transport | OTLP/HTTP `http/json` | **Tested** (test receiver, not a real collector) | `observability.otlp.protocol: http/json` | OBS-07, OBS-08, OBS-09 |
| Transport | OTLP/gRPC | **Not shipped**: run an OpenTelemetry Collector and point it at the gRPC backend | — | — |
| Backend | Prometheus + Grafana ([panels below](#grafana)) | Prometheus scrape format **tested** (promtool, collector scrape); Grafana **untested** | see [Prometheus](#prometheus) | OBS-E2E-02, OBS-E2E-03 |
| Backend | OpenTelemetry Collector (then Jaeger, Grafana Tempo/Loki/Mimir, Elastic, Splunk, ...) | **Tested** (collector contrib 0.140.0); the backends behind it are untested | see [Collector](#opentelemetry-collector) | OBS-E2E-03..07 |
| Backend | Grafana Cloud (OTLP gateway) | **Untested** | see [Grafana Cloud](#grafana-cloud) | — |
| Backend | Honeycomb | **Untested** | see [Honeycomb](#honeycomb) | — |
| Backend | Datadog (Agent OTLP receiver) | **Untested** | see [Datadog](#datadog) | — |

## Settings

| Key | Env | Default | Runtime |
| --- | --- | --- | --- |
| `observability.serviceName` | `RENDERWELD_OTEL_SERVICE_NAME`, `OTEL_SERVICE_NAME` | `renderweld` | no (start-up) |
| `observability.logs.exporter` | `RENDERWELD_LOGS_EXPORTER` | `stdout` (`pretty` if `logging.format: text`) | yes |
| `observability.metrics.exporter` | `RENDERWELD_METRICS_EXPORTER` | `prometheus` | yes |
| `observability.metrics.bearerToken` (secret) | `RENDERWELD_METRICS_TOKEN` (+ `_FILE`) | unset (`/metrics` answers 401) | yes |
| `observability.metrics.allowAnonymous` | `RENDERWELD_METRICS_ALLOW_ANONYMOUS` | `false` | yes |
| `observability.metrics.exportIntervalSeconds` | `RENDERWELD_METRICS_EXPORT_INTERVAL_SECONDS` | `60` | yes |
| `observability.tracing.exporter` | `RENDERWELD_TRACING_EXPORTER` | `off`, `otlp` when an endpoint is set | yes |
| `observability.tracing.sampleRatio` | `RENDERWELD_TRACING_SAMPLE_RATIO` | `1` | yes |
| `observability.otlp.endpoint` | `RENDERWELD_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_ENDPOINT` | unset | yes |
| `observability.otlp.headers` (secret) | `RENDERWELD_OTLP_HEADERS`, `OTEL_EXPORTER_OTLP_HEADERS` (+ `_FILE`) | unset | yes |
| `observability.otlp.protocol` | `RENDERWELD_OTLP_PROTOCOL`, `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf` | yes |
| `observability.otlp.timeoutSeconds` | `RENDERWELD_OTLP_TIMEOUT_SECONDS` | `10` | yes |
| `logging.level` | `RENDERWELD_LOG_LEVEL` | `info` | yes |

Secrets set at runtime are stored encrypted (needs `RENDERWELD_SECRET_KEY`) and
are never returned, logged or exported.

Change providers at runtime from an agent (MCP):

```json
{ "name": "update_config", "arguments": { "settings": {
  "observability.otlp.endpoint": "http://otel-collector:4318",
  "observability.logs.exporter": "otlp"
} } }
```

or over REST: `curl -X PATCH -H "Authorization: Bearer $OWNER_KEY" -H 'content-type: application/json' -d '{"settings":{"observability.tracing.exporter":"off"}}' http://studio:4321/v1/config`.
`null` clears a runtime value (back to the file / env / default).

## What is emitted

### Logs

One JSON object per line on stdout (warnings and errors on stderr):

```json
{"time":"2026-11-21T16:51:13.465Z","level":"info","msg":"GET /v1/projects 200","service":"renderweld","request_id":"abc-1","key_id":"key_mwqna7uy421d28ac61","method":"GET","route":"/v1/projects","status":200,"duration_ms":8,"trace_id":"4bf9...","span_id":"00f0..."}
```

- One access line per request: `request_id` (your `X-Request-Id` when it is
  1-128 characters of `A-Z a-z 0-9 . _ : -`, else a new UUID; returned in the
  `X-Request-Id` response header), `key_id` (the API key's id, never the key),
  `method`, `route` (the route template, not the path), `status`,
  `duration_ms` (until the handler returned; downloads and event streams keep
  sending after that). Query strings are never logged (signed download links
  carry signatures there). `/healthz`, `/readyz` and `/metrics` log at
  `debug`.
- `trace_id` / `span_id` join a line to its trace when tracing is on.
- Redaction runs on every line and field: `rf_` keys, `Bearer` /
  `Basic` credentials, passwords in URLs, `sig=`/`token=`/`key=` query values,
  the value of every secret setting (database URL password, provider keys,
  licence key, OTLP headers, metrics token, secret key), and fields named like
  `password`, `token`, `apiKey`, `authorization`, `cookie`, `secret`.

### Metrics

OpenTelemetry names; the Prometheus name is what `GET /metrics` shows.

| OpenTelemetry name | Prometheus name | Type | Labels |
| --- | --- | --- | --- |
| `http.server.request.duration` (s) | `http_server_request_duration_seconds_{bucket,sum,count}` | histogram | `http_request_method`, `http_route` (template or `unmatched`), `http_response_status_code` |
| `renderweld.jobs.finished` | `renderweld_jobs_finished_total` | counter | `renderweld_job_type` (`render`/`preview`), `renderweld_job_status` (`succeeded`/`failed`/`cancelled`) |
| `renderweld.job.duration` (s) | `renderweld_job_duration_seconds_*` | histogram | `renderweld_job_type`, `renderweld_job_status` |
| `renderweld.jobs.queued` | `renderweld_jobs_queued` | gauge | — (queue depth; with the database queue: all instances) |
| `renderweld.jobs.running` | `renderweld_jobs_running` | gauge | — |
| `renderweld.jobs.concurrency` | `renderweld_jobs_concurrency` | gauge | — (render slots) |
| `renderweld.server.role` | `renderweld_server_role` | gauge | `renderweld_role` (`all`/`api`/`worker`): 1 for this instance's role |
| `renderweld.jobs.requeued` | `renderweld_jobs_requeued_total` | counter | `renderweld_reason` (`lease_expired`, `released`): database queue |
| `renderweld.queue.errors` | `renderweld_queue_errors_total` | counter | `renderweld_operation` (`claim`, `heartbeat`, `recover`): database queue |
| `renderweld.queue.claims` | `renderweld_queue_claims_total` | counter | `renderweld_trigger` (`poll`, `fallback`, `wake`, `local`), `renderweld_result` (`job`, `empty`): claim attempts of the database queue |
| `renderweld.queue.dispatch.published` | `renderweld_queue_dispatch_published_total` | counter | `renderweld_dispatch_driver` (`notify`, `sqs`, `redis`), `renderweld_reason` (`enqueue`, `requeue`, `release`, `fanout`, `join` for `notify`; `outbox` for `sqs`/`redis`, counted by the relay when sent): queue dispatch messages sent |
| `renderweld.queue.dispatch.received` | `renderweld_queue_dispatch_received_total` | counter | `renderweld_dispatch_driver`, `renderweld_dispatch_kind` (`ready`, `claimed`) |
| `renderweld.queue.dispatch.duplicates` | `renderweld_queue_dispatch_duplicates_total` | counter | `renderweld_dispatch_driver`: ready messages for a job already about to be claimed (no-ops) |
| `renderweld.queue.dispatch.fallback_claims` | `renderweld_queue_dispatch_fallback_claims_total` | counter | `renderweld_dispatch_driver`, `renderweld_reason` (`fallback`, `degraded`): jobs claimed by the poll instead of a message |
| `renderweld.queue.dispatch.publish_failures` | `renderweld_queue_dispatch_publish_failures_total` | counter | `renderweld_dispatch_driver` (`sqs`, `redis`): failed outbox publishes, retried with backoff |
| `renderweld.limits.rejections` | `renderweld_limits_rejections_total` | counter | `renderweld_limit_reason` (`render_limit`, `jobs_per_key`, `queue_full`, `queue_wait`, `render_quota`, `upload_too_large`, `provider_runs_per_key`, `provider_budget`): requests refused by a resource limit |
| `renderweld.render.scene.duration` (s) | `renderweld_render_scene_duration_seconds_*` | histogram | `renderweld_engine`, `renderweld_outcome` (`ok`/`error`) |
| `renderweld.render.frames` | `renderweld_render_frames_total` | counter | `renderweld_engine` |
| `renderweld.render.clip_cache` | `renderweld_render_clip_cache_total` | counter | `renderweld_engine`, `renderweld_outcome` (`hit`, `miss`, `rejected`, `bypassed`, `off`, `not-cacheable`): scene clips by how they were made (#351); hit rate = hit / (hit + miss + rejected) |
| `renderweld.render.fps` | `renderweld_render_fps_*` | histogram | `renderweld_engine` (frames per wall-clock second per scene) |
| `renderweld.provider.calls` | `renderweld_provider_calls_total` | counter | `renderweld_provider`, `renderweld_provider_kind`, `renderweld_outcome` (`ok`/`cached`/`error`) |
| `renderweld.licence.state` | `renderweld_licence_state` | gauge | `renderweld_licence_state` (`valid`, `grace`, `invalid`, `unlicensed`, `checking`; 1 for the current one) |
| `renderweld.job.queue_wait` (s) | `renderweld_job_queue_wait_seconds_*` | histogram | `renderweld_job_type` (`render`/`preview`), `renderweld_job_priority` (`interactive`/`standard`/`batch`): enqueue to first claim, recorded by the instance that claims ([SLO](#queue-wait-slo)) |
| `renderweld.build.info` | `renderweld_build_info` | gauge | `service_version`, `renderweld_edition` |
| (resource) | `target_info` | gauge | `service_name`, `service_version`, `renderweld_edition` |

Counters and histograms appear after their first event (OpenTelemetry does
not pre-create series). No label ever holds an id, a path or user input.

### Queue-wait SLO

`renderweld_job_queue_wait_seconds` measures how long a render or preview waited
from enqueue to its first claim. Every instance that claims records it
(workers and `all` instances; with OTLP push, `worker --once` processes too), so
sum it over all instances. Fan-out units and joins are not measured (their
queue position is their render's); a job handed back on shutdown is measured
again from its enqueue at its next claim.

**SLO, at the maximum number of worker replicas:** p95 below **60 s for
previews** and below **300 s (5 min) for renders**. Both are bucket
boundaries (buckets 0.1 s to 1 h), so the quantile is exact at the threshold.
Below the maximum the autoscaler should be adding workers; at the maximum a
breach means the deployment needs more capacity, lower per-key backlogs, or
admission control (`limits.maxEstimatedWaitSeconds`).

```promql
histogram_quantile(0.95, sum by (le, renderweld_job_type, renderweld_job_priority) (rate(renderweld_job_queue_wait_seconds_bucket[15m])))
```

Alert rules for the SLO (`RenderweldPreviewQueueWaitSLO` p95 > 60 s for
10 min, `RenderweldRenderQueueWaitSLO` p95 > 300 s for 15 min). Save them as a
file and add it to `rule_files:` in `prometheus.yml`:

```yaml
groups:
  - name: renderweld-queue-wait
    rules:
      - alert: RenderweldPreviewQueueWaitSLO
        expr: |
          histogram_quantile(0.95, sum by (le) (rate(renderweld_job_queue_wait_seconds_bucket{renderweld_job_type="preview"}[15m]))) > 60
        for: 10m
        labels:
          severity: warning
        annotations:
          summary: Previews wait more than 60 s for a worker (p95, 15 min)
          description: >-
            p95 queue wait of previews is {{ $value | printf "%.0f" }} s. Add worker replicas (or raise the autoscaler's
            maximum), check that workers are claiming (renderweld_queue_errors_total, /readyz), or set
            limits.maxEstimatedWaitSeconds so new work is refused with Retry-After instead of piling up.
      - alert: RenderweldRenderQueueWaitSLO
        expr: |
          histogram_quantile(0.95, sum by (le) (rate(renderweld_job_queue_wait_seconds_bucket{renderweld_job_type="render"}[15m]))) > 300
        for: 15m
        labels:
          severity: warning
        annotations:
          summary: Renders wait more than 5 min for a worker (p95, 15 min)
          description: >-
            p95 queue wait of renders is {{ $value | printf "%.0f" }} s. Add worker replicas (or raise the autoscaler's
            maximum), lower per-key backlogs (limits.maxQueuedJobsPerKey), or set limits.maxEstimatedWaitSeconds.
```

These rules pass `promtool check rules` and a `promtool test rules` unit test
(Prometheus v3.7.3).

### Traces

One trace per request; a job is a child of the request that submitted it,
even when it runs later:

```
POST /v1/projects/:id/renders   (or POST /mcp)        server span, http.route, status, renderweld.key_id, renderweld.request_id
└─ job render                                         renderweld.job.id, .type, .status, .queue_ms, renderweld.project.id
   ├─ engine.render remotion                          renderweld.engine, scene id/template/frames, output size and fps
   ├─ ffprobe clip
   ├─ engine.render motion-canvas
   ├─ ffprobe clip
   ├─ ffmpeg assemble
   ├─ ffprobe output
   ├─ ffmpeg decode check
   └─ ffmpeg poster
provider.run elevenlabs                               renderweld.provider, kind (inside its request span)
```

An incoming W3C `traceparent` header is continued (its sampling decision is
respected); new traces are sampled with `observability.tracing.sampleRatio`.
Resource attributes: `service.name`, `service.version`, `renderweld.edition`.

## Examples

### Prometheus

A scrape job in `prometheus.yml`:

```yaml
scrape_configs:
  - job_name: renderweld
    metrics_path: /metrics
    static_configs:
      - targets: ['renderweld:4321']
    # observability.metrics.bearerToken (RENDERWELD_METRICS_TOKEN):
    authorization: { type: Bearer, credentials_file: /etc/prometheus/renderweld-metrics-token }
```

`/metrics` needs the token by default: set `RENDERWELD_METRICS_TOKEN`
(16 or more characters, e.g. `openssl rand -hex 24`). Without a token it
answers 401, unless `RENDERWELD_METRICS_ALLOW_ANONYMOUS=true` (only for a
scraper on a private network: the counts show who uses the studio how much).

`GET /readyz` answers anonymous callers (probes) with `ok`, `checks` (`ok` /
`error`) and each dependency's `status` and `required`; the details below
(paths, versions, free space, export errors, the Chromium sandbox per engine)
need an owner API key (`Authorization: Bearer rf_...`).

### Grafana

No Grafana dashboard ships with the image. Add your Prometheus data source and
build panels from the metrics above. Useful ones: requests per second and p95
latency by route, 5xx rate, queue depth and running jobs, jobs finished by
status, job duration p50/p95, render frames per second and frames per minute by
engine, provider calls by outcome, licence state, version, and queue wait
p50/p95 by job type and priority with the SLO thresholds.

### OpenTelemetry Collector

The recommended way to reach any backend (and the only way to reach a
gRPC-only one). The end-to-end tests run a collector with an OTLP/HTTP
receiver, a Prometheus scrape and a file exporter. Point the studio at it:

```yaml
# renderweld.yaml (RENDERWELD_CONFIG)
observability:
  otlp:
    endpoint: http://otel-collector:4318
  logs:
    exporter: otlp
  # tracing.exporter becomes "otlp" by itself once the endpoint is set
```

### Grafana Cloud

```yaml
observability:
  otlp:
    endpoint: https://otlp-gateway-prod-eu-west-2.grafana.net/otlp   # your stack's OTLP endpoint
  logs:
    exporter: otlp
  metrics:
    exporter: otlp        # or keep prometheus and scrape with Grafana Alloy
```

```bash
# secret: Basic auth with "<instance id>:<access policy token>", base64-encoded
RENDERWELD_OTLP_HEADERS_FILE=/run/secrets/otlp-headers   # file content: Authorization=Basic <base64>
```

### Honeycomb

```bash
RENDERWELD_OTLP_ENDPOINT=https://api.honeycomb.io   # api.eu1.honeycomb.io in the EU
RENDERWELD_OTLP_HEADERS_FILE=/run/secrets/otlp-headers   # x-honeycomb-team=<ingest key>
RENDERWELD_LOGS_EXPORTER=otlp
```

### Datadog

Enable the Datadog Agent's OTLP receiver (`DD_OTLP_CONFIG_RECEIVER_PROTOCOLS_HTTP_ENDPOINT=0.0.0.0:4318`), then:

```bash
RENDERWELD_OTLP_ENDPOINT=http://datadog-agent:4318
RENDERWELD_LOGS_EXPORTER=otlp       # also set DD_LOGS_ENABLED / DD_OTLP_CONFIG_LOGS_ENABLED on the agent
```

## Test cases

Unit and server cases run a real server process per group with fake engines
and a local OTLP/HTTP test receiver. Docker cases run the release image with
the hardened run flags, an OpenTelemetry Collector container
(`otel/opentelemetry-collector-contrib:0.140.0`) and `promtool` from
`prom/prometheus:v3.7.3`.

| ID | What it checks | How | Latest result |
| --- | --- | --- | --- |
| OBS-01 | `stdout` JSON line format, fields, runtime log level, `pretty` lines | server test | pass, 2026-11-21 |
| OBS-02 | Redaction of API keys, bearer/basic credentials, URL passwords, signatures, secret values and secret-named fields; secret values collected from settings | server test | pass, 2026-11-21 |
| OBS-03 | Access log: request id (given, generated, invalid replaced, echoed), key id never the key, route template, status, duration, no query string | server test | pass, 2026-11-21 |
| OBS-04 | `/metrics` is valid Prometheus text (parsed) with HTTP, job, render, fps, queue, licence, build metrics after a render | server test | pass, 2026-11-21 |
| OBS-05 | Bounded cardinality: unknown paths → `unmatched`, only route templates, no ids/keys in any label, series count bounded | server test | pass, 2026-11-21 |
| OBS-06 | Metrics bearer token (401 without/wrong, 200 right, never logged) and exporter `off` (404), set at runtime over the config API | server test | pass, 2026-11-21 |
| OBS-07 | OTLP traces: HTTP → job → engine render → FFmpeg in one trace, parent links, caller's `traceparent` continued, resource attributes | server test (http/json test receiver) | pass, 2026-11-21 |
| OBS-08 | OTLP logs: records with severity, attributes and trace id; JSON still on stdout | server test | pass, 2026-11-21 |
| OBS-09 | OTLP metrics push (last push on shutdown) | server test | pass, 2026-11-21 |
| OBS-10 | Tracing switched on and off at runtime with `PATCH /v1/config`; tracing defaults to `otlp` once an endpoint is set | server test | pass, 2026-11-21 |
| OBS-11 | Receiver down: requests keep working, `/readyz` stays 200 with `telemetry.status: error`, exactly one warning (rate-limited) | server test | pass, 2026-11-21 |
| OBS-12 | Timeouts and backoff: 503 retried after ~1 s backoff within the timeout; a hanging receiver cut off at the timeout without slowing requests; recovery logged and shown | server test | pass, 2026-11-21 |
| OBS-13 | Graceful shutdown flushes batched spans and logs and pushes metrics once more | server test (OBS-07..09 read only what `close()` flushed) | pass, 2026-11-21 |
| OBS-14 | No secret (API keys, provider key, secret key, OTLP headers) in metrics, `/readyz`, logs or OTLP payloads; OTLP headers reach the receiver | server test | pass, 2026-11-21 |
| OBS-15 | `/readyz` dependencies (owner key): database, storage (free bytes), ffmpeg (version), browser, telemetry with status, required, latency; probes not logged at info | server test | pass, 2026-11-21 |
| OBS-16 | Settings: defaults, env names, `OTEL_*` aliases, computed defaults; invalid values refused naming the variable, without secrets | server test | pass, 2026-11-21 |
| OBS-17 | OTLP selected without an endpoint: server starts and serves, warning says why, `/readyz` says `not_configured` | server test | pass, 2026-11-21 |
| OBS-E2E-01 | `docker logs` of the release container are JSON access lines with request id, key id, route, status, duration; no API key | Docker | pass, 2026-11-21 (SQLite and PostgreSQL 17) |
| OBS-E2E-02 | `GET /metrics` from the host passes `promtool check metrics`; has HTTP, job, render, licence, queue series; no ids or keys in labels | Docker | pass, 2026-11-21 (SQLite and PostgreSQL 17) |
| OBS-E2E-03 | The collector's Prometheus receiver scrapes `/metrics` over the Docker network | Docker (collector) | pass, 2026-11-21 (SQLite and PostgreSQL 17) |
| OBS-E2E-04 | `update_config` over MCP selects OTLP; the collector receives (http/protobuf) the trace `POST /mcp` → `job preview` → `engine.render html` → FFmpeg spans, with resource attributes | Docker (collector) | pass, 2026-11-21 (SQLite and PostgreSQL 17) |
| OBS-E2E-05 | The collector receives OTLP log records (access log with request id, route, trace id) | Docker (collector) | pass, 2026-11-21 (SQLite and PostgreSQL 17) |
| OBS-E2E-06 | Metrics switched to OTLP push at runtime: `/metrics` 404, the collector receives `renderweld.jobs.finished`, `http.server.request.duration`, `renderweld.licence.state` | Docker (collector) | pass, 2026-11-21 (SQLite and PostgreSQL 17) |
| OBS-E2E-07 | Collector stopped: MCP calls keep working, `/readyz` stays ok and reports the failing export, a warning is in the log, settings reset over MCP | Docker (collector) | pass, 2026-11-21 (SQLite and PostgreSQL 17) |
| OBS-E2E-08 | No API key in anything the collector received | Docker (collector) | pass, 2026-11-21 (SQLite and PostgreSQL 17) |

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Log: `... is "otlp" but observability.otlp.endpoint is not set` | Set `observability.otlp.endpoint` (base URL, without `/v1/traces`). `/readyz` shows `telemetry.status: not_configured`. |
| Log: `OTLP traces export to http://... failed (N in a row; data is dropped ...)`; `/readyz` `telemetry.status: error` | The receiver is down, unreachable or refusing. `dependencies.telemetry.otlp.<signal>.lastError` has the reason (`ECONNREFUSED`, `getaddrinfo ENOTFOUND`, HTTP 401/403 = wrong headers, 404 = wrong path: use the base URL, 413 = payload too large). The server keeps working; data of failed batches is dropped. A recovery is logged once. |
| No traces although the endpoint is set | `observability.tracing.exporter` was set to `off` explicitly, or `sampleRatio` is `0`, or callers send `traceparent` with the sampled flag off. Check `get_config` (prefix `observability`). |
| Backend needs gRPC (port 4317) | Not shipped. Run an OpenTelemetry Collector with an OTLP/HTTP receiver and an OTLP/gRPC exporter. |
| `/metrics` answers 404 | `observability.metrics.exporter` is `otlp` or `off` (the message says which). |
| `/metrics` answers 401 | Send `observability.metrics.bearerToken` (Prometheus `authorization.credentials_file`). With no token configured, set one, or `observability.metrics.allowAnonymous: true` on a private network. |
| `/readyz` shows no paths, versions or error text | Anonymous callers and keys without the `owner` scope get the status only; send an owner API key for the full report. |
| Prometheus queries for `..._seconds_bucket` find nothing | A series appears after its first event: render once, or wait for traffic. |
| Logs are not JSON | `observability.logs.exporter` is `pretty` or `logging.format: text` is set. |
| `update_config` refuses an OTLP header or the metrics token | Secrets are stored encrypted: set `RENDERWELD_SECRET_KEY`, or pass them by env / `_FILE`. |
| The request duration of downloads looks short | It measures until the handler returned; file and event streams continue after that. |

## Known limits

- OTLP over HTTP only; no gRPC. `http/json` is tested against our test
  receiver, `http/protobuf` against a real collector.
- No vendor (Grafana Cloud, Honeycomb, Datadog) has been tested; the examples
  follow their documentation (read 2026-11-21).
- No Grafana dashboard ships with the image, and Grafana itself is untested.
- No auto-instrumentation: database queries, outbound HTTP (licence server,
  ElevenLabs, asset imports) and Chromium internals have no spans of their
  own; their time is inside the request, job, provider or engine span.
- Spans of jobs started by a server that restarted are lost (jobs are marked
  `interrupted`); the job span ends when the job does, so long renders send
  their job span late.
- `http.server.request.duration` ends when the handler returns, not when a
  streamed body (downloads, `/v1/jobs/:id/events`) is complete.
- Metrics are per process; several studio instances need `instance` labels
  from Prometheus or distinct `service.name`s / resource attributes.
- `observability.serviceName` needs a restart to change.
- Failed OTLP batches are dropped after the timeout (no disk buffer); put a
  collector next to the studio if you need buffering.
- Process metrics (CPU, memory, event loop) are not exported yet.
