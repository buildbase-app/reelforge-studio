---
title: "Brand kits"
description: "Keep a brand in one versioned resource: logos for light and dark backgrounds, the palette by role, fonts with licence notes, voice and tone, music direction, an end card, a watermark and rules that can be checked. Create, read, update, archive and restore kits over REST and MCP, one set per workspace."
folder: "manifest"
slug: "brand-kits"
order: 8
tags: [manifest, reference, brand, themes, workspaces]
---

# Brand kits

A brand kit holds one brand in one place: its logos, colours, fonts, voice,
music direction, end card, watermark and its rules. Each workspace has its own
kits, so an agency can keep one kit per client and no client sees another's.
Every change saves a new version, and older versions can still be read.

An agent should ask which brand a video is for, or read the kits with
`list_brand_kits`, before it designs anything.

## What a kit holds

| Field | What it is |
| --- | --- |
| `name`, `description` | The brand, for example "Acme" or "Acme, spring campaign". |
| `theme` | Theme tokens: `colors` (the palette by role: `background`, `surface`, `text`, `mutedText`, `accent`, `accent2`), `fontFamily`, `headingWeight`, `radius`, `spacing`, `motionSpeed`, `motion` (easing and spring) and `captionStyle`. They are the same tokens as a [theme](templates.md). |
| `logos.onLight`, `logos.onDark` | The logo for light backgrounds and the logo for dark backgrounds. Each is a stored image (`asset: "ast-..."`) and an optional `safeSpace`: the clear space around the logo, as a share of its height. `safeSpace` is guidance for agents and reviewers. The studio does not draw it. |
| `fonts` | Up to 8 stored font files (`asset`), each with an optional `licenseNote`. Name the family in `theme.fontFamily`. See [Fonts](fonts.md). |
| `voice` | `provider` and `voiceId` for text-to-speech, `tone` (`calm`, `friendly` or `energetic`, as `brief.tone`) and `notes`: voice and tone in words, for whoever writes the copy. |
| `glossary` | The brand's names: exact spellings and how the voice says them, in the same form as the project glossary. |
| `musicMood` | Music direction in words, for example "warm acoustic, 90-110 bpm, no vocals". The studio picks no music itself. |
| `endCard` | A closing scene: `template` (`cta-end-card`, `outro` or `logo-reveal`), `durationSeconds` and `props`. The props are checked against the template when the kit is saved. |
| `watermark` | The logo in a corner of each scene: `logo` (`auto`, `on-light` or `on-dark`), `corner` and `size` (layout units, as the `logo` prop). |
| `rules` | Checks a project can be held to: `allowedColors`, `minLogoSize`, `requireEndCard`, `bannedWords`, `maxFontFamilies`, `minContrast` and `strict`. |

Text fields are plain text. Control characters are refused. Text is never put
into markup: names and notes come back exactly as they were written. Theme
tokens keep their own character rules (a `fontFamily` holds only letters,
digits, spaces, commas, quotes, dashes and dots).

### Files

Logos and fonts are files in the asset store. Upload them first with
`upload_asset` (or `POST /v1/assets`) **without** `projectId`, so that every
project in the workspace may use them. A kit is refused, with the path of each
problem, when an id:

- is not a stored file of this workspace (an id from another workspace reads
  exactly like one that does not exist);
- is not an image (logos) or a font (fonts);
- belongs to one project.

An SVG logo is stored sanitised, like every SVG upload: scripts, event
handlers and remote references are removed.

### Warnings when a kit is saved

`create_brand_kit` and `update_brand_kit` return `warnings`:

- `text` or `mutedText` under the contrast minimum against `background` or
  `surface`: 4.5:1 (WCAG 2.2 AA), or `rules.minContrast`;
- palette colours that the kit's own `rules.allowedColors` leave out.

## Create a kit

```json
{
  "tool": "create_brand_kit",
  "brandKit": {
    "name": "Acme",
    "theme": {
      "colors": { "background": "#101418", "surface": "#1b2128", "text": "#f4f1ea", "mutedText": "#c8c2b6", "accent": "#e4572e" },
      "fontFamily": "Acme Sans, Inter, sans-serif"
    },
    "logos": { "onDark": { "asset": "ast-1f0c2a9b7d3e4c55", "safeSpace": 0.5 } },
    "fonts": [{ "asset": "ast-8a1b2c3d4e5f6071", "licenseNote": "SIL OFL 1.1" }],
    "voice": { "provider": "elevenlabs", "voiceId": "your-voice-id", "tone": "friendly", "notes": "Plain words, second person." },
    "endCard": { "template": "cta-end-card", "props": { "headline": "Try Acme today", "action": "acme.example", "mark": { "asset": "brand-logo" } } },
    "rules": { "requireEndCard": true, "bannedWords": ["cheap"], "minLogoSize": 8 }
  }
}
```

The answer is the kit (`id` such as `bk_m3x1abc2de34f5`, `version: 1`,
`status: "active"`) and its `warnings`. Over REST, send the same fields as the
body of `POST /v1/brand-kits`.

## Read, update, archive

| Task | MCP | REST |
| --- | --- | --- |
| List kits (newest first, in pages) | `list_brand_kits { limit, cursor, includeArchived }` | `GET /v1/brand-kits?limit=&cursor=&includeArchived=true` |
| Read a kit | `get_brand_kit { brandKitId, version }` | `GET /v1/brand-kits/:id?version=N` |
| Save a new version | `update_brand_kit { brandKitId, patch, expectedVersion }` | `PATCH /v1/brand-kits/:id` with a JSON merge patch; `If-Match: N` or `?expectedVersion=N` |
| Archive | `archive_brand_kit { brandKitId }` | `POST /v1/brand-kits/:id/archive` |
| Restore | `restore_brand_kit { brandKitId }` | `POST /v1/brand-kits/:id/restore` |

An update is a JSON merge patch of the newest version: `null` removes a field,
and arrays (`fonts`, `rules.bannedWords`, `rules.allowedColors`) are replaced
whole. With `expectedVersion`, the update is refused with `version_conflict`
when someone saved a newer version first. Read the kit again and apply your
change to it.

An archived kit leaves the default list. Nothing is deleted: its versions can
still be read, and `restore_brand_kit` brings it back.

## Who can do what

- Reading kits needs the `read` scope.
- Creating, updating, archiving and restoring kits needs `admin`. The rules
  are the workspace's guard rails, so a key that only builds videos cannot
  loosen them.
- Every change is written to the audit log (`brand_kit.create`,
  `brand_kit.update`, `brand_kit.archive`, `brand_kit.restore`, target type
  `brand_kit`).
- Kits belong to one workspace. Another workspace's kit id answers 404.
