---
title: "Brief checklist"
description: "What a RenderWeld video brief needs before anything is designed, a good and a bad brief, and the questions brief_check asks for each."
folder: cookbook
slug: brief-checklist
order: 2
tags: [cookbook, mcp, agents, brief]
---

# Brief checklist

Most bad videos start from a brief with guesses in it. An agent that fills a gap
on its own picks the defaults every model picks: vertical, 15 seconds, upbeat,
no call to action. RenderWeld's `brief_check` lists what a brief leaves open as
questions, most important first, before anything is designed.

## The checklist

| Question | Goes to | Required |
| --- | --- | --- |
| After watching, who will do or remember what? | `brief.goal` | yes |
| Who is it for? | `brief.audience` | yes |
| Where is it published? | `brief.platform` | yes |
| What size and aspect ratio (several sizes are variants)? | `output`, `variants` | yes |
| How long? | `brief.targetSeconds` | yes |
| Which language? | `brief.language` | when there are captions or a voice |
| The one call to action, or none | `brief.cta` | no |
| Tone: calm, friendly or energetic | `brief.tone` | no |
| Brand: a brand kit of the workspace, or colours, fonts and logo | `brandKit`, or `theme` and assets | no |
| Captions: off, burned, sidecar or both | `captions.mode` | no |
| Voice-over: none, a recording, or a synthetic voice | `audio.voice` | no |
| Music: none, or a licensed track | `audio.music` | no |
| Facts, numbers or names that must appear exactly | scenes | no |

There is no default size. A video for YouTube is 16:9, a LinkedIn post is often
1:1 or 4:5, a website banner can be 21:9. `brief_check` asks about a size that
no platform explains, whatever its shape.

## How an agent uses it

1. Before designing, the agent calls `brief_check` with what it knows: a draft
   (`manifest: { brief: {...} }`) or a saved project (`projectId`).
2. If your client supports MCP elicitation, you see the questions as a form
   and your answers are saved. Otherwise the agent asks you in one message.
3. The agent records your answers with `brief_check { answers }`. They go into
   `brief.answered` and the fields they map to, and are not asked again.

Each question has an `id`, the `field` it fills, `why` it matters, `options`
and a `default` (what is used if you say "you decide"). Its `kind` is
`missing` (no value), `ambiguous` (values that contradict each other) or
`assumed` (a value nobody chose).

REST: `POST /v1/projects/:id/brief-check`, or `POST /v1/brief-check` with
`{ "manifest": {...} }` for a draft. Recording answers needs the `write` scope.

## A bad brief

> Make an engaging video for our new app. Ten seconds.

The agent's draft has 12 scenes of 2 s, 1080x1920, burned captions, and no
audience, platform or language:

```json
{
  "brief": { "goal": "make an engaging video for our new app", "targetSeconds": 10 },
  "output": { "width": 1080, "height": 1920 },
  "captions": { "mode": "burned" },
  "scenes": ["12 scenes of 2 s"]
}
```

`brief_check` answers `complete: false` and asks, in this order:

| Rank | id | kind | Asks |
| --- | --- | --- | --- |
| 1 | `length-scenes` | ambiguous | The scenes add up to 24 s but the brief says 10 s; 12 scenes in 10 s leaves under 1 s a scene. Which length is right? |
| 2 | `platform` | missing | Where will it be published? One place or several? |
| 3 | `size` | assumed | The manifest says 1080x1920 (9:16), but no platform says why. Is that the size you want? |
| 4 | `audience` | missing | Who is it for? |
| 5 | `language` | ambiguous | Which language is captioned? The captions need one. |
| 6 | `cta` | missing | The one call to action, or none? |
| 7 | `style` | missing | Calm, friendly or energetic? |
| 8-11 | `brand`, `voice`, `music`, `content` | assumed / missing | The default theme with no brand kit, no voice, no music, and anything that must appear exactly |

The first five are required. "Engaging" is not a goal: it says nothing about
who acts or what they do, so the agent asks rather than inventing one.

## A good brief

> A 30-second LinkedIn video, 4:5, for operations leads at mid-size logistics
> companies who run their planning in spreadsheets. After watching they book a
> 20-minute demo at example.com/demo. English, burned captions, calm, our brand
> theme, no voice-over and no music. Use the 38 % figure from our 2026 customer
> survey exactly.

```json
{
  "brief": {
    "goal": "Operations leads book a 20-minute demo after watching",
    "audience": "Operations leads at mid-size logistics companies who plan in spreadsheets",
    "platform": "linkedin",
    "targetSeconds": 30,
    "language": "en",
    "cta": "Book a demo at example.com/demo",
    "tone": "calm",
    "answered": { "voice": "none", "music": "none", "content": "the 38 % figure from our 2026 customer survey, exactly" }
  },
  "output": { "width": 1080, "height": 1350 },
  "theme": "acme",
  "captions": { "mode": "burned" },
  "scenes": ["5 scenes of 6 s"]
}
```

`brief_check` answers `complete: true` with no questions. Each answer is the
person's, so nothing is a guess.

## Make the brief a gate

By default open required questions are one warning in `validate_project`, and
renders run as before. To make them block the render:

- for one project: `brief.strict: true`;
- for the whole server: `validation.briefStrict: fail` (`update_config`,
  `PATCH /v1/config` or `RENDERWELD_VALIDATION_BRIEF_STRICT`).

`render_project` then answers `422 brief_incomplete` with the open questions
until they are answered. Previews still run, so you can look at a draft while
you decide. `validation.briefStrict: off` turns the check off.
