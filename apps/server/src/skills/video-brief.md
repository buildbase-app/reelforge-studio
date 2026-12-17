---
name: video-brief
title: Video brief
description: Turn a request into a written brief before building anything, so the manifest comes from the user's answers, not from guesses. Use when a new video starts, or when its goal, platform or length changes.
---
# Video brief

**Use when:** a new video starts, or the goal, platform or length changes.
A model fills every gap you leave with a default, and defaults are what make
videos look generic. Ask, or write the default down and mark it assumed.

## Rules
1. Never infer the goal, audience, platform or length from style words
   ("modern", "engaging"). Ask, or state the default and label it *assumed*.
2. Ask only what the request has not already answered, in one message: at
   most about eight questions (group related topics), each with a suggested
   default the user can accept with "yes". The topics:
   goal (one sentence: "after watching, <who> will <do what>"), audience and
   language, where it is posted (platform, organic or paid), size or sizes,
   length, tone (three adjectives, each turned into something measurable such
   as pace or colour), brand (which brand kit, when the workspace has any:
   `list_brand_kits`; otherwise logo, colours, fonts), the one call to action,
   captions (burned, sidecar file, both, which languages), voice (human or
   synthetic, accent, pace), music (licence source) and anything that must
   appear word for word.
3. Take sizes and limits from the platform's current spec, not from memory.
   Size is never assumed: if the user did not say, ask; there is no "usual"
   aspect ratio.
4. Every factual claim in the video traces to a source the user gave you;
   otherwise leave it out. Never invent numbers, quotes or testimonials.
5. Record the licence of every asset you add (music, fonts, footage, images,
   a voice or likeness). A cloned or synthetic voice of a real person needs
   that person's consent, from the user.
6. If the video shows realistic synthetic people or events, decide with the
   user how it will be disclosed on the platform it goes to.
7. List the deliverables: every size, language, caption file and cut-down.
8. Read the brief back as a short table and wait for an explicit yes before
   writing scenes. Keep open questions listed; do not resolve them yourself.

## In RenderWeld
- Call `brief_check` before designing (`manifest` for a draft, `projectId`
  once saved). It returns the open questions ranked by impact, each with the
  field it fills, why it matters, options and a default, and flags values
  nobody chose (`kind: "assumed"`: a size with no platform, the default
  theme, no captions, voice or music) and contradictions (`"ambiguous"`: a
  size the platform does not use, a length the scenes or voice-over do not
  fit, captions with no language). When the client supports MCP
  elicitation it asks the person itself and saves the answers; otherwise ask
  the person those questions, then record them with `brief_check { answers }`
  so they land in `brief.answered` and are not asked again.
- The `brief_intake` prompt asks the open questions in one message; use it.
- Store the answers in the manifest `brief`: `goal`, `audience`, `cta` (the
  one call to action), `style`, `platform`, `targetSeconds`, `language`.
  `validate_project` warns when the total length is more than 10 % off
  `targetSeconds`, and while required brief questions are open. With
  `brief.strict: true` (or the server's `validation.briefStrict: fail`)
  `render_project` refuses (error code brief_incomplete) until they are answered.
- Tone goes in as numbers, not adjectives: `brief.colorTemperatureK`
  (kelvin, 1000 to 12000: 3200 warm, 5600 daylight, 7500 cool),
  `brief.lensMm` (full-frame focal length: 24 wide, 50 natural, 85 close),
  `brief.pace` (`bpm` the cuts follow, `beatOffsetFrames`, `shotSeconds`
  average scene length) and the theme's motion tokens (see
  `motion-design`). `brief.style` keeps notes; `validate_project` names each
  style word in it ("warm", "snappy", "cinematic", "fast"...) that no number
  backs, with the field to set, and refuses it in strict mode
  (`brief.strictStyle: true`, or the server's `validation.styleWords`).
  Kelvin and lens are direction for footage you film, pick or generate: the
  renderer applies no grade and has no lens. It checks the pace: a cut off
  the beat grid, or scenes far from `shotSeconds`, is a warning.
- `brief.tone` is one of three words, each a starting point of numbers you
  then set (studio presets, not measured rules; change any of them):
  - `calm`: theme `motionSpeed` 0.8, `motion.ease` "out-cubic",
    `motion.spring` { dampingRatio 1, frequency 1.2 },
    `brief.pace.shotSeconds` 5; crossfades of 0.4-0.6 s.
  - `friendly`: `motionSpeed` 1.1, "out-quint", spring { 0.5, 2 },
    `shotSeconds` 3.5; short crossfades or slides of 0.3 s.
  - `energetic`: `motionSpeed` 1.5, "out-expo", spring { 0.6, 3 },
    `shotSeconds` 2; cuts, or pushes of 0.2 s.
  `validate_project` warns while a tone has no motion or pace numbers, and
  when the theme's speed runs against it (energetic on a theme slower than 1).
  Other tone words ("trustworthy", "welcoming") go in `brief.style`.
- `brief.platform` changes the safe areas of tall frames (see
  `layout-and-type`). Extra sizes are `variants`; each may set its own
  `platform`.
- Asset licences go in `upload_asset` / `add_asset_from_url` (`license`);
  `validate_project` warns about assets without one.
- Store what the reel is made from: upload the user's PDF, notes, post or
  spreadsheet (`upload_asset` with `projectId`) and list it in the manifest's
  `sources` (`[{ "asset", "note" }]`), so the inputs stay with the reel.
- Real numbers come from a stored data file: upload the user's CSV, TSV or
  JSON once and point each chart at it with `dataAsset` (`get_asset` lists its
  columns), instead of retyping numbers into `data`.
- Captions: `update_captions { mode }`; voice: `generate_voice` needs the
  user's agreement to the cost (`acknowledgeCost: true`).

## Signs of a generic, machine-made video
- A silent default size and length nobody asked for.
- Tone words with no numbers behind them (`validate_project` lists them); an "energetic" reel at the same speed and shot length as a calm one; invented statistics.
- Default "upbeat" music chosen without the user.

## Before you render
- [ ] Goal sentence, audience, platform, size(s), length and the call to action are the user's, or marked assumed and confirmed.
- [ ] Caption mode, voice and music decided with the user; every asset has a licence.
- [ ] Every claim has a source; disclosure decided where it applies.
- [ ] `brief_check` has no required question open, and the user said yes to the brief.

## Sources
- OpenAI, Sora 2 prompting guide: unstated details are invented by the model (developers.openai.com/cookbook/examples/sora/sora2_prompting_guide).
- US FTC, advertising substantiation policy (ftc.gov).
- YouTube and TikTok policies on labelling realistic synthetic content (support.google.com/youtube/answer/14328491; tiktok.com/transparency).
