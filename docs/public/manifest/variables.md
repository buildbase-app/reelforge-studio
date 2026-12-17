---
title: "Templates with variables"
description: "Make a RenderWeld manifest a template: declared variables with types and defaults, {{name}} placeholders, if on any object, scenes repeated per list item, resolve_project to check values, and render_project with values."
folder: "manifest"
slug: "variables"
order: 6
tags: [manifest, reference, templates]
---

# Templates with variables

A manifest that declares `variables` is a template. The same project then
renders with different text, numbers, colours, pictures and scene lists,
without editing the manifest each time.

```json
{
  "schemaVersion": "0.2",
  "projectId": "offer",
  "title": "Offer for {{name}}",
  "output": { "width": 1080, "height": 1920, "fps": 30, "format": "mp4" },
  "variables": {
    "name": { "type": "text", "default": "Ada", "required": true, "maxChars": 40 },
    "accent": { "type": "colour", "default": "#ff6600" },
    "pro": { "type": "boolean", "default": false },
    "logo": { "type": "asset", "default": "ast-0123456789abcdef" },
    "steps": {
      "type": "list",
      "default": [{ "step": "Sign up" }],
      "items": { "step": { "type": "text", "maxChars": 40 } },
      "maxItems": 6
    }
  },
  "assets": [{ "id": "logo", "uri": "{{logo}}", "mediaType": "image" }],
  "scenes": [
    { "id": "hello", "engine": "html", "template": "html-title", "durationSeconds": 3,
      "props": { "headline": "Hello {{name}}", "accent": "{{accent}}", "logo": { "asset": "logo" } } },
    { "id": "pro", "if": "pro", "engine": "html", "template": "html-title", "durationSeconds": 2,
      "props": { "headline": "Pro plan" } },
    { "id": "step", "repeat": "steps", "engine": "html", "template": "html-title", "durationSeconds": 2,
      "props": { "kicker": "Step {{index}}", "headline": "{{item.step}}" } }
  ]
}
```

## Variables

Each variable has a `type` and a `default`. The template as stored renders
with its defaults, so `validate_project`, previews and `render_project`
without values work as for any project, and the project list shows the
defaults' title, scene count and length.

| Type | Value | Notes |
| --- | --- | --- |
| `text` | a string | `maxChars` (default and cap 5000) |
| `number` | a finite number | |
| `boolean` | `true` or `false` | |
| `colour` | `#rgb`, `#rrggbb` or `#rrggbbaa` | |
| `url` | an `https://` URL, at most 2048 characters | shown as text; nothing is fetched |
| `asset` | a stored asset id `ast-<16 hex digits>` (or `asset://ast-...`) | goes alone in the `uri` of an entry of `assets`; the file must be in your workspace, usable by the project, and of the entry's `mediaType` |
| `list` | an array of objects | `items` names each field (text, number, boolean, colour or url, with an optional `default`); `maxItems` (default and cap 50); used with `repeat` |

`required: true` means a call that passes values must give this one. A value
for an undeclared variable is refused, so a typo is caught. Names start with a
letter and have up to 40 letters, digits and underscores; `item` and `index`
are reserved. A template declares 1 to 50 variables; one set of values is at
most 64 KB of JSON.

## Placeholders

`{{name}}` (spaces inside the braces allowed) can appear in any string of the
manifest except `schemaVersion`, `projectId`, the variables themselves, and
the `html` and `css` of source scenes.

- A string that is exactly one placeholder takes the value with its type:
  `"durationSeconds": "{{seconds}}"` becomes a number, `"loop": "{{loop}}"` a
  boolean.
- Inside longer text the value is written as text: `"Hello {{name}}"`.
- A value is inserted as data and never read again for placeholders: a name
  of `"{{other}}"` stays those characters.
- Write `\{{` for two literal braces (in JSON: `"\\{{"`).
- Object keys are never substituted.

Placeholders are not substituted in a source scene's `html` or `css`: a value
there could become markup or script. A placeholder of a declared variable in
them is an error; put the text in a template's props, which every engine
escapes as usual. Values pass the same checks as any manifest: a text value in
a colour prop must still be a colour, a headline still has its template's
length limit.

## `if`

Any object of a template except the manifest itself can have `if`: a scene, an
item of a props list, a sound effect cue, an asset. When the condition is
false the object is left out (from its list, or its key from the object that
holds it).

| Condition | True when |
| --- | --- |
| `"pro"` | the value is set and not `false`, `0`, `""` or an empty list |
| `"!pro"` | the opposite |
| `{ "var": "plan", "equals": "business" }` | the value equals (same type) |
| `{ "var": "plan", "notEquals": "free" }` | the value differs |

There is nothing else: no expressions, no comparisons other than equality, and
nothing is evaluated.

## `repeat`

A scene with `repeat: "<list variable>"` becomes one scene per item, in order.
Inside it, `{{item.<field>}}` is the item's field and `{{index}}` its position
from 1. The scene id becomes `<id>-<index>` (`step-1`, `step-2`), unless the
id has a placeholder of its own. `if` on a repeated scene is checked per item
and may test `item.<field>`. A list with no items leaves the scene out.

## Checking and rendering

- `resolve_project { projectId, values }` (MCP; REST
  `POST /v1/projects/:id/resolve`, read scope) returns the manifest the values
  render, with its validation report. Nothing is rendered or stored.
- `validate_project`, `plan_render`, `approve_render_plan`, `preview_scene`
  and `render_project` take the same `values`. A render job keeps the values
  it was started with (`job.params.values`) and renders the project version it
  was queued for.
- Problems are reported at once, as `422 invalid_manifest` with
  `details.issues`: a bad value at `values.<name>`, and a resolved value the
  schema refuses at the placeholder's path in the template, with `variable`
  and `(from {{name}})` in the message. In a repeated scene the message names
  the item. Template mistakes (an undeclared name, `{{item.x}}` outside a
  repeated scene, an asset variable outside an asset's `uri`, a `{{` that
  opens nothing) are found in every branch, including those the defaults
  leave out.

To render a template for many sets of values at once (inline rows, a CSV,
TSV or JSON data file, or a URL), use [`render_batch`](batches.md).

`get_project` returns the template itself. Updating it (`update_project`,
`add_scene`, ...) works as for any project; each save checks the template
with its defaults.

## Limits

- A branch the defaults leave out is checked for template mistakes, but its
  resolved content is validated only when values include it.
- Fields of list items cannot be assets.
- A voice track generated from `audio.voice.text` is not generated again per
  set of values.
