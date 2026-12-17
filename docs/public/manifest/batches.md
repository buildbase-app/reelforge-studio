---
title: "Render a template for many rows"
description: "render_batch: one RenderWeld render of a template per row of values, from inline rows, a stored CSV, TSV or JSON data file, or a URL; progress with get_batch, links with get_batch_outputs, cancel_batch, the batch.completed webhook and the limits."
folder: "manifest"
slug: "batches"
order: 7
tags: [manifest, reference, templates]
---

# Render a template for many rows

`render_batch` renders a [template](variables.md) once per row of values:
one render job per row, all of the same project version, grouped as one
batch. Each row is an ordinary render (`get_job`, `get_render_output`, the
`job.*` and `render.*` webhooks), queued at priority `batch` unless you pass
another.

```json
{
  "projectId": "offer",
  "rows": [{ "name": "Ada" }, { "name": "Grace", "plan": "pro" }]
}
```

MCP `render_batch`, or REST `POST /v1/projects/:id/batches` (render scope).
It answers `{ batch, links }` with `202`.

## Where the rows come from

Give exactly one of these:

| Field | Rows |
| --- | --- |
| `rows` | An array of values objects, one per render. A variable a row leaves out takes its default. |
| `dataAsset` | A stored data file (`ast-...` from `upload_asset`): CSV, TSV or JSON, read within the data file limits (`assets.dataMaxRows`, `assets.dataMaxBytes`). Each column names a variable and each row is one render. An empty cell takes the default. Numbers and `true`/`false` are read from their text. In CSV a cell like `007` becomes the number 7; in JSON strings are kept as written. |
| `url` | An `https://` URL of a data file. It is imported into the asset store first, the same way as `upload_asset` with `url`, so the same checks and limits apply: private, loopback and link-local addresses are refused (`400 url_not_allowed`), as are redirects to them. It is then read like `dataAsset`, and the batch's `source` names the stored copy. Because the file is stored, `url` needs the `write` scope as well as `render`, as `add_asset_from_url` does; a key without it gets `403 forbidden` before anything is fetched. |

A column that names no variable is refused at `dataAsset.columns.N` (or
`url.columns.N`), because a typo would otherwise render every row with the
default.

Every row is resolved before anything is queued. A value that does not fit
is reported as `422 invalid_manifest`, at `rows.N.<variable>` (rows count
from 0, so row N is line N + 2 of a CSV file, after the header).

The other arguments apply to every row: `variant` (required when the
manifest has variants, because a batch renders one of them), `backend`,
`priority`, `captions`, `audio`, `qa` and `cache`, all as in `render_project`.

## Limits

- At most `render.batch.maxRows` rows (default 100, at most 1,000). Larger
  batches are refused with `422 render_limit_exceeded` before anything is
  queued, and so is a batch with more rows than the key may have unfinished
  (`limits.maxQueuedJobsPerKey`) or the queue may hold (`limits.maxQueuedJobs`).
  Split the rows into smaller batches.
- Every row is also a render under the usual limits (queue length, estimated
  wait, render quotas, workspace limits). When one row is refused while the
  rows are being queued, the rows already queued are cancelled and the batch is
  deleted: a batch is queued whole or not at all. The error names the row
  (`details.row`).

## Shared scenes are rendered once

Rows reuse each other's scenes through the scene clip cache. A scene whose
content is the same in two rows (same props, theme, size and assets) is
rendered for the first row and reused by the others. Rows that differ in one
scene render only that scene. `cache: false` renders every scene of every row.

## Follow, cancel, download

- `get_batch { batchId }` (REST `GET /v1/batches/:id`, read scope): `status`
  (`running`; `completed` once every row finished, whatever its outcome;
  `cancelled` after `cancel_batch`), `counts` of the rows by job status,
  `progress` from 0 to 1, and a page of rows in order (`row`, `jobId`,
  `status`, `renderId` or `error`). Pass `limit` (1 to 200, default 50) and
  `cursor: nextCursor` for the next rows.
- `list_batches` (REST `GET /v1/batches?projectId=`, read scope): newest first,
  in pages like the other lists.
- `cancel_batch { batchId }` (REST `POST /v1/batches/:id/cancel`, render
  scope): cancels every row still queued or running. Finished rows keep their
  renders.
- `get_batch_outputs { batchId }` (REST `GET /v1/batches/:id/outputs`, read
  scope): a page of rows, each succeeded one with `renderId`, `format`,
  `durationSeconds`, `url` (needs a key) and `downloadUrl` (signed, works
  without a key until `downloadUrlExpiresAt`).

The outputs are a list of links, not a zip. The videos are already
compressed, and a zip of hundreds of them would mean writing every file to
disk again and keeping it until it was downloaded.

## Webhook

`batch.completed` is sent once per batch when its last row finishes, signed
like every other event, with `dedupeKey` `batch:<batchId>`. Its `data` has
`batch` (id, projectId, projectVersion, status, rows, counts, progress,
createdAt, finishedAt) and `links`. The per-row `job.*` and `render.*` events
are sent as usual.

Batches, their rows, data files and outputs belong to the workspace that
created them. Another workspace's batch is `404 not_found`.
