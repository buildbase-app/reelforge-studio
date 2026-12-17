---
title: "Images, video and audio in scenes"
description: "How RenderWeld scenes use uploaded assets on every engine: asset ids in template props and asset:<id> in html, fit modes, frame-accurate video, SVG sanitising, the built-in Lucide icons, source documents and data files, the audio bed, limits and which project may use which asset."
folder: "manifest"
slug: "assets"
order: 4
tags: [manifest, reference, assets]
---

# Images, video and audio in scenes

Uploaded files reach every engine: Remotion, Motion Canvas, html and
HyperFrames. A scene names an asset by the `id` it has in the manifest's
`assets`, never by a path or a URL, and a render reads the files from the
server's asset store only. Nothing is downloaded while a render runs.

## 1. Put the file in the project

Upload it with `projectId` and an `assetId`, which adds it to the manifest:

```json
{ "tool": "upload_asset", "projectId": "launch", "assetId": "hero", "filename": "hero.jpg", "dataBase64": "..." }
```

For large files, use `POST /v1/assets` (multipart, with `projectId` and
`assetId`) or `add_asset_from_url` (https only). You can also write the entry
yourself:

```json
"assets": [
  { "id": "hero", "uri": "asset://ast-0123456789abcdef", "mediaType": "image" },
  { "id": "broll", "uri": "asset://ast-89abcdef01234567", "mediaType": "video" },
  { "id": "logo", "uri": "asset://ast-fedcba9876543210", "mediaType": "image" },
  { "id": "bed", "uri": "asset://ast-0011223344556677", "mediaType": "audio" }
]
```

The store accepts these file types. The type is decided from the bytes, not
from the file name:

| Media type | Formats |
| --- | --- |
| image | PNG, JPEG, WebP, GIF, SVG (sanitised, see [Security](#security)) |
| video | MP4, MOV, WebM |
| audio | MP3, WAV, AAC, M4A, OGG, FLAC |
| font | TTF, OTF, WOFF, WOFF2 (validated on upload; the theme uses them by family name, see [Fonts](/docs/manifest/fonts)) |
| document | PDF, Markdown, plain text, HTML (kept as text). Sources, never shown in a scene: see [Sources](#sources-documents-and-data-files) |
| data | CSV, TSV, JSON (parsed on upload). Sources, and the numbers of a chart: see [Sources](#sources-documents-and-data-files) |

## 2. Use it in a scene

### Templates: `media` and `logo`

The four title templates (`kinetic-title`, `animated-explainer`, `html-title`,
`hyperframes-title`) take two optional props (the layout templates place media
per pane instead, see [Layouts](/docs/manifest/formats#layouts-split-screen-picture-in-picture-lower-thirds-grids)):

```json
"props": {
  "headline": "Launch week starts now",
  "media": { "asset": "broll", "fit": "cover", "focus": { "x": 50, "y": 30 }, "start": 2.5, "dim": 0.45 },
  "logo": { "asset": "logo", "corner": "top-right", "size": 14 }
}
```

| Prop | Meaning |
| --- | --- |
| `media.asset` | An image or video asset, shown behind the text over the whole frame |
| `media.fit` | `cover` (default): fill the frame and crop. `contain`: show all of it, letterboxed. `blur-fill`: contained over a blurred, cropped copy of itself |
| `media.focus` | The point kept in view when `cover` crops, in percent of the media (default `50, 50`) |
| `media.start` | Video only: the in-point, in seconds into the clip, shown at the first frame of the scene |
| `media.dim` | How much of the background colour covers the media so the text stays readable, from 0 to 0.9 (default 0.45) |
| `media.motion` | A slow pan and zoom over the picture or clip, see [Pan and zoom](#pan-and-zoom) |
| `logo.asset` | An image asset (PNG with transparency or SVG work best) |
| `logo.corner` | `top-left`, `top-right` (default), `bottom-left` or `bottom-right` of the content safe area ([Formats](/docs/manifest/formats)) |
| `logo.size` | Width of the logo's square box in layout units (1 % of the shorter side), from 4 to 40 (default 14). The logo is contained in it and pushed into the corner |

### Pan and zoom

`motion` moves the camera over a picture or clip, the Ken Burns move. It works on the `media` prop of every
built-in template that has one, on the panes of the layout templates and on the `device-frame` screen, in every
engine (html, HyperFrames, Remotion, Motion Canvas). Each frame is computed from its own time, so a frame is the
same in a chunk of a split render as in a whole one.

```json
"media": { "asset": "harbour", "fit": "cover", "motion": "zoom-in", "focus": { "x": 30, "y": 40 } }
```

```json
"media": {
  "asset": "harbour",
  "motion": {
    "from": { "focusX": 20, "focusY": 50, "scale": 1 },
    "to": { "focusX": 60, "focusY": 40, "scale": 1.1 },
    "easing": "ease-in-out",
    "startSeconds": 0.5,
    "endSeconds": 5
  }
}
```

A camera state is `focusX`, `focusY` and `scale`. The focus is in percent of the picture, the same as `focus`:
0 shows its left (top) edge, 100 its right (bottom) edge. The picture is fitted at that focus, then scaled by `scale`
about the same point, so 1 is the plain fit and 1.15 is 15 % closer. A still with `focus: { "x": 30, "y": 40 }` looks
the same as a move whose state is `{ "focusX": 30, "focusY": 40, "scale": 1 }`.

| Field | Meaning |
| --- | --- |
| `from`, `to` | The camera state at the start and at the end. `focusX` and `focusY` 0 to 100, `scale` 0.5 to 4 |
| `easing` | An easing name (`linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out`, `in-cubic`, `out-cubic`, `out-quint`, `out-expo`, `in-out-cubic`), cubic-bezier `[x1, y1, x2, y2]`, or `"theme"` for the theme's `motion.ease`. Default `ease-in-out` |
| `startSeconds` | When the move starts, in seconds of the scene (default 0). Before it the picture holds `from` |
| `endSeconds` | When it ends (default: the scene's last frame, so the last frame shows `to`). After it the picture holds `to` |

A preset is a name for the full form. `focus` is the item's own `focus` (default 50, 50):

| Preset | `from` | `to` |
| --- | --- | --- |
| `zoom-in` | focus, scale 1 | focus, scale 1.15 |
| `zoom-out` | focus, scale 1.15 | focus, scale 1 |
| `pan-left` (the view moves left, the picture slides right) | focusX 100, focus.y, scale 1.15 | focusX 0, focus.y, scale 1.15 |
| `pan-right` | focusX 0, focus.y, scale 1.15 | focusX 100, focus.y, scale 1.15 |
| `pan-up` | focus.x, focusY 100, scale 1.15 | focus.x, focusY 0, scale 1.15 |
| `pan-down` | focus.x, focusY 0, scale 1.15 | focus.x, focusY 100, scale 1.15 |
| `none` | no move | |

Presets run from the first frame to the last with `ease-in-out`. On `device-frame` they run until the exit starts,
`linear`, as before. A pan goes from one edge of the picture to the other, so how far it travels depends on the
picture's shape against the frame: across a 16:9 photo on a 9:16 frame it is about three frame widths. Give it a
longer scene, or use the full form with a smaller focus range.

`validate_project` warns, with the path of the `motion`, when:

- the picture's edge comes into view: with `cover`, any scale under 1; with `contain` or `blur-fill`, a scale under 1
  when the picture fills the box at the fit (checked when the file's pixel size is known);
- the scale changes faster than 20 % per 5 s;
- at its fastest, the picture would take less than 7 s to cross the frame (checked with the pixel size, for the output
  and each variant).

The two speed limits are rules 8 and 6 of the [camera-language skill](/docs/mcp/skills#camera-language).

The same `html-title` scene at 9:16, 1:1 and 16:9 (rows), frames 0, 40, 80 and 119 of a 4 s scene. The move goes from
`{ "focusX": 40, "focusY": 60, "scale": 1 }` to `{ "focusX": 55, "focusY": 45, "scale": 1.12 }` with `ease-in-out`:
the sun and the hills drift and grow while the title stays put.

![Pan and zoom contact sheet](../../proofs/motion/pan-zoom.jpg)

### Your own html: `asset:<id>`

In `html` and `hyperframes` scenes, write `asset:<id>` where a URL goes:

```html
<img src="asset:logo" style="position:absolute;top:40px;right:40px;width:160px">
<video src="asset:broll" data-media-start="2.5" muted playsinline data-start="0"
       style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"></video>
<div style="background:url(asset:hero) center/cover"></div>
```

The renderer replaces each reference with a URL on the render's own local
origin. References work in `src`, `srcset`, `poster`, `style` attributes,
`<style>` and the scene's `css`. For videos, use `<video src="asset:...">` and
add `data-media-start` for an in-point. HyperFrames compositions also need
`data-start` on the video (see the HyperFrames docs).

These are refused when the manifest is saved or validated:

- ids that are not in this manifest's `assets`;
- raw store ids (`asset://ast-...`), paths (`asset:../x`), upper case and query
  strings;
- audio in markup (sound goes in `audio`).

References inside `<iframe>`, `<object>`, `<embed>`, `<a>`, `<link>` and
`<script>` are refused when the scene renders (the render fails and names the
element), because those elements would open the file as a document. Show
assets with `<img>`, `<video>`, `<picture>`/`<source>` or CSS `url()`.

## Built-in icons

The image ships the [Lucide](https://lucide.dev) icon set (about 2,100
icons, ISC licence; the icons Lucide took from Feather are MIT). They are
read-only built-in assets: you do not upload them, and every workspace sees
the same set. Find one by name or tag:

```json
{ "tool": "list_assets", "kind": "icon", "q": "rocket" }
```

`GET /v1/assets?kind=icon&q=rocket` gives the same list. Each entry has the
icon's `name` (for example `rocket`), its `tags` (`launch`, `release`,
`deploy`, ...), any older Lucide names in `aliases`, and its `license`. The best
match comes first: the exact name, then names that start with your words, then
tags. Several words must all match (`q: "chart up"`). Pages work like the other
lists (`limit`, `nextCursor`).

Templates take an icon by name in their `icon` prop, never as a file:

```json
{ "engine": "html", "template": "html-title", "props": { "headline": "Launch day", "icon": "rocket" } }
```

`html-title` and `hyperframes-title` draw it above the headline. The icon takes
the theme: its stroke is the accent colour (or the scene's `accent`), and the
stroke width follows the theme's `headingWeight`, so it is Lucide's own width
at the default weight 800, thinner in a light theme and heavier in a bold one.
An unknown name is refused when the manifest is saved or validated, at the
prop's path (`scenes.0.props.icon`), with a hint to search.

The files are drawn inline in the scene's page so they can take the theme's
colours. Each file goes through the same SVG allowlist as an upload first (see
[Security](#security)). The licence notices (ISC and MIT) sit next to the files
in the image (`node_modules/lucide-static/LICENSE`).

Operators can turn the built-in set off with `assets.builtins: false`
(`RENDERWELD_ASSETS_BUILTINS=false`, or `update_config` at runtime). Then
`list_assets` with `kind: "icon"` lists nothing, and a manifest that names an
icon is refused until the icon is removed.

## Sources: documents and data files

A reel is often made from something: a PDF report, a blog post, notes, a
spreadsheet of numbers. Store it next to the project, so the inputs stay with
the reel that was built from them. Upload it like any other asset, then list it
in the manifest's `sources` with an optional note:

```json
{ "tool": "upload_asset", "projectId": "q3", "assetId": "report", "filename": "q3-report.pdf", "dataBase64": "..." }
{ "tool": "upload_asset", "projectId": "q3", "assetId": "sales", "filename": "sales.csv", "dataBase64": "..." }
```

```json
"sources": [
  { "asset": "report", "note": "Q3 report; the figures on page 4" },
  { "asset": "sales" }
]
```

- **Two media types.** `document`: PDF, Markdown, plain text, and an HTML page
  saved as a file. `data`: CSV, TSV and JSON tables. They are stored and
  returned byte for byte, and never drawn, played or run: no engine loads
  them, HTML is kept as text, and a scene that lists one (`scene.assets`,
  `asset:<id>`) fails validation.
- **Type checked from the bytes.** A PDF must start with `%PDF-`; text must be
  UTF-8 without control characters; the file name's extension (`.md`, `.txt`,
  `.html`, `.csv`, `.tsv`, `.json`) or content type says which text format it
  is, and a file whose bytes are something else is refused with
  `415 unsupported_media_type` (an image sent as `text/csv`, an HTML page sent
  as Markdown, JSON sent as CSV). Without a name or type, JSON is recognised
  and other text is stored as plain text.
- **Data files are parsed on upload**, with strict limits: rows
  (`assets.dataMaxRows`, default 10 000), 64 columns, 1 000 characters a cell,
  JSON nested at most 8 levels. A malformed file is refused with
  `422 invalid_data_file` and the line (`line 7: 3 fields; the header has 4`).
  CSV and TSV: the first line names the columns; RFC 4180 quoting. JSON:
  `{ "columns": [...], "rows": [[...]] }`, an array of objects (one per row),
  or an array of arrays with the column names first. `get_asset` shows the
  rows and each column's name and kind in `metadata.data`.
- **Spreadsheet formulas stay text.** A cell such as `=HYPERLINK(...)` or
  `=SUM(A1:A9)` is stored as written and read as text; nothing evaluates it.
- **Read them back.** `GET /v1/assets/{id}/file` downloads the file as an
  attachment (`X-Content-Type-Options: nosniff`, a sandboxing
  `Content-Security-Policy`); an HTML document is sent as `text/plain`, so a
  browser shows its markup instead of running it. Over MCP, `get_asset` with
  `includeText: true` returns the text of a text document or data file (up to
  1 MB).
- **Delete** with `delete_asset` or `DELETE /v1/assets/{id}` (write scope).
  While a project's manifest lists the asset, the delete is refused with
  `409 asset_in_use` and the projects' ids; remove it from their `assets` and
  `sources` first. Renders already made keep their output.

### A chart from a stored data file: `dataAsset`

The chart templates (`bar-chart`, `line-chart`, `pie-chart`, `stat-grid`,
`table`) take their table inline in `data` or from a stored data file by its
manifest id in `dataAsset`, never both. Use `dataAsset` for real numbers: the
file is stored once, kept as a source, and the same file feeds every chart.

```json
{ "id": "revenue", "engine": "html", "template": "bar-chart", "durationSeconds": 5,
  "props": { "title": "Revenue by region", "dataAsset": { "asset": "sales" }, "label": "Region", "value": "Revenue" } }
{ "id": "units", "engine": "html", "template": "pie-chart", "durationSeconds": 5,
  "props": { "dataAsset": { "asset": "sales", "columns": ["Region", "Units"] }, "value": "Units" } }
{ "id": "detail", "engine": "html", "template": "table", "durationSeconds": 5,
  "props": { "dataAsset": { "asset": "sales", "columns": ["Region", "rev_usd"], "rename": { "rev_usd": "Revenue" }, "rows": { "from": 1, "count": 8 } } } }
```

- `asset`: the id of a `data` entry in the manifest's `assets`.
- `columns`: the file's columns to read, in order (2 to 8). Needed when the
  file has more than 8 columns.
- `rename`: display names for columns (`{ "file name": "chart name" }`). The
  mapping props (`label`, `value`, `x`, `series`, `context`, `show`,
  `formats`) name the columns after the rename.
- `rows`: `{ "from", "count" }`, counted from 1 under the header. Needed when
  the file has more than 24 rows; each chart has its own limit too (10 bars,
  8 table rows).

`validate_project` reads the file and runs the chart's own checks on its
table, with the path of the problem: `scenes.0.props.value` for a column that
is missing or holds text where numbers are needed,
`scenes.0.props.dataAsset.columns.1` for a column the file does not have,
`scenes.0.props.dataAsset` with the file's row for a cell the chart cannot
show. A render reads the same table before anything is drawn: the engine, the
render manifest and the scene clip cache see the numbers themselves, so a
different file always gives a fresh chart. Only the project's own data files of
its workspace are read, and each file is parsed once per content.

## 3. Sound: the audio bed

Audio assets are mixed by the media pipeline, not drawn by an engine. Put
music in `audio.music`, a voice-over in `audio.voice` and effects in
`audio.sfx` ([Manifest v0.2: audio](/docs/manifest/v0-2)). The sound inside a
video clip is not used.

## Video is frame-accurate

A video is never played in real time. Before a scene renders, the clip is
turned into the exact picture for each output frame:

- Picture `k` is the clip at `start + k / fps`, from its first frame. FFmpeg's
  `fps` filter samples it on an exact grid, so it is the source frame within
  half a frame of that time.
- Frame rates are exact fractions: 23.976 is 24000/1001 and 29.97 is
  30000/1001. A clip never drifts against the scene, however long it is,
  whatever its rate and the scene's.
- Rotation (phone video) is applied, and variable frame rate clips are
  resampled onto the same grid.
- A clip shorter than the scene holds its last frame.

Remotion, Motion Canvas and the html engine then show picture `k` at frame
`k` as an image. A Remotion frame-range chunk shows the same pictures as the
whole render. HyperFrames seeks `<video>` elements itself, frame by frame. The
tests check the frame numbers burnt into a test clip at 30, 29.97 and 23.976
fps, from in-points and inside frame ranges.

In the html engine that image replaces the element: `<video src="asset:clip">`
renders as `<img data-rf-video="...">` with the same class, id and inline
style. CSS that selects the clip by tag keeps working, because every rule
whose selector uses `video` as a type (`video { object-fit: cover }`,
`.pane > video`) also selects that image, in `<style>` and in the scene's
`css`, at the same specificity. Script that calls video methods (`play()`,
`currentTime`) has nothing to call: the frame is already the right picture.
HyperFrames keeps the `<video>` element.

## Security

- **Your project's files only.** A scene can use only the assets listed in its
  own manifest. The renderer copies just the files the scene uses into the
  scene's work folder, under names it makes up, and serves them by exact name.
  Path traversal has nothing to act on. An upload or import made with a
  `projectId` belongs to that project, and another project that lists its
  store id is refused (`asset_not_in_project`). Uploading the same bytes with
  that project's `projectId` adds it to the project too. Uploads made without
  a `projectId` are shared by every project in the workspace, like a brand
  kit. Workspaces never see each other's assets.
- **Checked again at render time.** The bytes are sniffed again and must match
  the manifest's `mediaType`. Sizes are limited: images to 16384 px a side and
  100 megapixels, videos to 8192 px a side and 3 hours. Files whose decoding
  fails, or that start after their end, fail the render with the asset's id.
- **SVG is rewritten** from an allowlist when it is uploaded, and again when it
  is rendered. Drawing elements and attributes stay. These are removed:
  scripts, event handlers, `<foreignObject>`, animation, links (the drawing
  inside is kept), references outside the file, and styles that load
  anything. Engines show uploaded SVG only as an image, where browsers run no
  scripts. Built-in icons are drawn inline, after the same allowlist, so no
  script, handler or reference outside the file reaches the page.
  The asset origin also sends `Content-Security-Policy: script-src 'none'`.
- **Decoded away from the server.** FFmpeg and ffprobe run as child processes
  without the server's secrets and with a time limit. Pictures are decoded by
  the engine's Chromium, which uses its sandbox where it is on (Remotion turns
  it off). In the release container, the container is the outer sandbox.
- **No network.** The html engine answers asset requests itself by request
  interception from an origin that never resolves (`rf-assets.invalid`), with
  no socket. Motion Canvas uses its loopback bundle server under a random
  path. Remotion gets a loopback server for the length of the render.
  HyperFrames reads files from the composition folder, behind its deny-all
  network sink. A test runs a whole four-engine render with assets under
  `strace` and finds no connection outside loopback.

## Limits

| What | Limit |
| --- | --- |
| Upload size | `limits.maxUploadBytes` (see `get_capabilities`) |
| Document | `assets.documentMaxBytes`, default 25 MB |
| Data file | `assets.dataMaxBytes` (default 5 MB), `assets.dataMaxRows` (default 10 000), 64 columns, 1 000 characters a cell, JSON 8 levels deep (`get_capabilities` `limits.sources`) |
| SVG | 2 MB, 50 000 nodes |
| Image | 16384 px a side, 100 MP |
| Video | 8192 px a side, 3 hours |
| Video pictures | Scaled to at most 1.5 times the frame's longer side (room for `cover`), never enlarged |
