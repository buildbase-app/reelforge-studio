# Headless agent run on three briefs (#382)

The last acceptance item of #382: "A headless agent run (as in #16) on three different briefs uses at least five
distinct templates without writing raw HTML." This page records the run, what it found, the product fixes it led to,
and a review of the three videos.

## How to run it

```bash
export RENDERWELD_CHROMIUM_PATH=/path/to/chrome-headless-shell
e2e/agent/templates-acceptance.sh            # WORK=<dir> keeps the scratch files, OUT=<dir> the report and sheets
```

`e2e/agent/templates-acceptance.sh` starts the server from this checkout with a fresh data directory, licence mode
off and a freshly generated API key (written only to `$WORK`, mode 600, never printed), writes an MCP config, and runs
Claude Code headless once per brief:

```bash
claude -p "<prompt>" --tools "" --mcp-config mcp.json --strict-mcp-config \
  --allowedTools mcp__reelforge --max-turns 40 --output-format stream-json --verbose
```

`--tools ""` leaves the agent no built-in tool (no Bash, no Read), and it runs from an empty directory so no
repository `CLAUDE.md` or `AGENTS.md` reaches it: the RenderWeld MCP tools are all it has. The prompt
(`templates-acceptance.mjs prompt <id>`) gives the brief from `e2e/agent/briefs.json`, the frame size, "no voice,
music or captions", the project id, and asks it to plan, render and wait. It names no template; the checker fails if
any brief contains a template id, its id as words, or a catalogue title.

`templates-acceptance.mjs check` then reads each project's newest finished render over the REST API: the render's
`render-manifest.json` (the manifest exactly as rendered, and each scene's engine and template), the render checks,
`videoQa`, and `validate_project` on the current version. It downloads the video to `$WORK`, extracts a contact sheet
with FFmpeg (two frames per scene: while it enters, and settled), and writes `report.json`. It passes when every render
passed its metadata, decode and duration checks, every output has the requested size, no scene has `html`/`css` or
lacks a template, and the runs together used at least five distinct catalogue templates (those with `jobs` in
`list_templates`). `URL=... KEY_FILE=...` points it at a server that is already running (for example the dev image);
`CHECK_ONLY=1` repeats only the checks. Nothing leaves the machine but the agent's own calls to the model.

## The briefs

| Brief | Frame | Length asked | Content |
| --- | --- | --- | --- |
| `explainer-16x9` | 1920x1080 | 25-30 s | Product explainer for a self-hosted backup box for small accounting firms: how it works (plug in, choose folders, copies every 15 min to a second box), one number to remember (restore in 3 min 40 s), book a demo. Calm. |
| `howto-1x1` | 1080x1080 | 20 s | Feed post for new home espresso owners: the five things to check before every shot (warm-up, 18 g, level tamp, warm cup, 25-30 s timer), easy to save. Friendly. |
| `launch-9x16` | 1080x1920 | 15 s | Reel announcing a community bike repair cafe in Leeds opening in 3 days (date, address, free entry, tools and mechanics), ending on the handle and site. Energetic. |

Full text: [`e2e/agent/briefs.json`](../../../e2e/agent/briefs.json). The products and handles are invented.

## Result (latest run, after #972)

All checks pass ([report.json](report.json)). Six distinct catalogue templates; no raw HTML; no failed tool call; every
render passed every picture check (0 render QA warnings). Run on 9950515 plus the #972 changes, with all 26 component
templates in the catalogue.

| Run | Scenes (from the rendered manifest) | Length | Frames | Theme and tone | Agent |
| --- | --- | --- | --- | --- | --- |
| explainer-16x9 | html-title 4 s, numbered-steps 8.5 s, icon-row 4 s, html-title 6 s, cta-end-card 5 s | 27.5 s | 825 | custom on `default`; `tone: calm`, motionSpeed 0.85, ease out-cubic, shotSeconds 5.5 | 13 turns, $0.92, 115 s |
| howto-1x1 | html-title 3 s, numbered-steps 10.5 s, checklist 6.5 s | 20 s | 600 | custom light theme on `default`; `tone: friendly`, motionSpeed 1.1, ease out-quint, spring 0.5 / 2 Hz | 24 turns, $0.94, 153 s |
| launch-9x16 | big-number 2.5 s, html-title 2.5 s, icon-row 3.5 s, feature-card 3.5 s, cta-end-card 3 s | 15 s | 450 | custom on `midnight`; `tone: energetic`, motionSpeed 1.3, ease out-expo, shotSeconds 3 | 18 turns, $0.71, 83 s |

Catalogue templates used: numbered-steps, icon-row, cta-end-card, checklist, big-number, feature-card (plus
`html-title`). Every agent set `brief.tone` and numbers for it on its first `create_project` (the howto agent added
its pace, speed and spring after `validate_project` named the missing pace). Total cost of the run: $2.57.

| Check | Result |
| --- | --- |
| Briefs name no template | pass |
| Every render succeeded (metadata, decode, duration) | pass |
| Output size matches the brief (1920x1080, 1080x1080, 1080x1920) | pass |
| No raw HTML/CSS scene | pass |
| At least five distinct catalogue templates | pass (6) |
| Length inside the brief | yes, all three |
| Render QA warnings | none. Measured stills: explainer 7.07-12.13 s, 17.6-21.93 s and 23.5-27.5 s, howto 7-13.53 s and 16.6-19.63 s, each inside a hold its template reported (`videoQa.templateHolds`), so not reported |

Contact sheets (two frames per scene, while it enters and settled):

![explainer-16x9](explainer-16x9.jpg)

![howto-1x1](howto-1x1.jpg)

![launch-9x16](launch-9x16.jpg)

The run before #972 (run 4 below) is kept in [run4/](run4/report.json) with its sheets.

## Earlier runs, and what they found

Each line is a full run of the three briefs with the same script; the code changed between them.

| Run | Code | Distinct catalogue templates | Raw HTML | Turns / cost (explainer, howto, launch) |
| --- | --- | --- | --- | --- |
| 1 | main (4448e44) | 4 | yes (howto) | 16 / $0.88, 30 / $0.93, 14 / $0.51 |
| 2 | + `list_templates` by id | 5 | no | 23 / $1.12, 23 / $0.79, 33 / $1.05 |
| 3 | + numbered-steps fix | 4 | yes (launch) | 17 / $0.71, 22 / $0.81, 34 / $1.32 |
| 4 ([run4/](run4/report.json)) | + scenes hold their end, rebased on 647a2d8 | 6 | no | 20 / $1.04, 26 / $0.89, 16 / $0.73 |
| 5 (above) | + #972: template holds in the picture checks, `brief.tone`, one number in big-number, opener guidance; on 9950515 | 6 | no | 13 / $0.92, 24 / $0.94, 18 / $0.71 |

A first try before these ran the agent in the repository with the built-in tools allowed; it used `jq` through Bash
to read a saved tool result, so the script now passes `--tools ""` and runs from an empty directory.

1. **The catalogue was unreadable through MCP.** `list_templates` without a filter is 114 KB. Claude Code refuses an
   MCP result over 25,000 tokens and saves it to a file the agent cannot open, so in run 1 no agent saw a props
   schema: they wrote scenes from the `get_capabilities` summaries, the howto reel used `html-title` six times, and
   the agent replaced its `checklist` recap with raw HTML. Fix: `list_templates` takes `templates` (ids) and `job`
   (REST `?template=a,b&job=data`), and the tool description, workflow guide and `plan_reel` prompt say to pick from
   `get_capabilities` and read the schemas by id (D-159). From run 2 on every agent did that on its first call.
2. **A false text-overflow warning on numbered-steps.** On wide frames the accent line that runs from one step number
   to the next made the step's box report text running out of it (`video.text`). In run 1 the explainer agent
   shortened good copy because of it, saw the warning come back, and checked the frames by hand. Fix: the number is its own block, so the line is not part of a text box;
   a new test renders every example of every component template at 480x270 with the text check (the existing one only
   rendered tall frames).
3. **Every component template faded to an empty frame at the end of every scene.** Run 3's launch agent replaced
   `cta-end-card` with raw HTML: "The template faded to blank, so the video ended on an empty frame", and dropped its
   push transitions because "each template fades out at its end, so the transitions only moved empty frames". The
   run 1 howto agent gave the same reason for its checklist. Fix: the timeline marks a scene `holdEnd` when it ends the
   video or the next scene comes in with a transition, and the component templates then skip their exit animation;
   a scene cut to the next still leaves. Entrances and all other pixels are unchanged. The last frame of each final
   video above shows its last scene (luma up to 235-245, not the empty background).

Not fixed in runs 1-4, seen in them (#972 took these up; see the review below):

- `brief.tone` was refused in every run; agents reach for it before `brief.style`.
- Agents judged text that touches the safe-area outline in `get_frames { overlay: "safe" }` at thumbnail size as
  overflow twice (checklist in run 1, cta-end-card in run 3). Measured at full size the text is inside: fit-to-box
  sizes the text to the full width of the safe box, so it touches the line (cta-end-card: ink at x 65-1012, box
  65-1015 at 1080x1920).

## Review of the three videos

### Run 4 (before #972)

What worked: each reel had one idea per scene, a single accent colour on a tinted dark background, readable type
inside the safe area, and no gradients, glows, emoji or badges beyond the theme's kicker chip. The odometer
(`big-number`) carried "5 days" counting down to "3 days", the checklist ticked in order, and every video ended on its
last scene instead of an empty frame. The problems found are the six items of #972:

1. Top-anchored layouts seemed to leave the lower half empty on 16:9 and 9:16, and the content to jump between top
   and middle from cut to cut.
2. After the entrance every template held still, so scenes over about 4 s tripped the freeze check (explainer: three
   `video.freeze`, one `video.motion`; howto: one `video.motion`).
3. The howto agent used `big-number` for checks that are not one number ("25" with the suffix "-30 s"; the explainer
   wrote "3" with "min 40s").
4. "Energetic" looked like "calm": same speed, easing and pace; only the accent hue differed.
5. Every run made one failed call: `brief.tone`, a field the manifest did not have.
6. Every run opened on `html-title`.

### Run 5 (after #972), item by item

1. **Vertical balance: declined, measured.** On the run 4 sheets every settled scene's content is centred in the
   content safe area: 0.50-0.52 of the frame height on 16:9 and 1:1, 0.38-0.41 on 9:16, where the safe area runs from
   14 % to 65 % of the height (its middle is 0.395) because the lower 35 % is the social-app zone (buttons and the
   post's caption, D-108). The same holds for every component template's proof sheet (within 3 % of the safe area's
   middle, except the lower third, the title over media and the ticker, which sit low by their job). What reads as
   "top-anchored" is the entering frames of list templates: steps and icons still to come keep their room, so the
   heading starts high and does not move (run 5: numbered-steps mid-entry at 0.26 on 1:1, icon-row at 0.30 on 9:16,
   settled at 0.50 and 0.39). Moving every block (optical centring, or the frame's middle on tall frames) would push
   9:16 content into or towards the app zone, or make headings move as items arrive. A formats test now holds every
   centred template within 4 % of the middle at 16:9, 1:1, 4:5 and 9:16 (it fails a top-anchored icon-row by 26 %).
2. **Freeze on long holds: fixed in the check.** The html engine reports where a built-in template is at rest (from
   its page's animations), and the freeze and low-motion checks do not report a still inside that hold once the
   entrance has moved. Run 5 measured five stills of 3-6.5 s, all inside their template's hold, and reported none; a
   scene stuck from its first frame is still reported (test VQA-13).
3. **big-number: fixed.** Digits in its prefix or suffix are refused with where a range or a time in two units goes.
   No agent tried; the explainer agent put "3 min 40 s" in an `html-title` with a kicker instead of an odometer that
   rolls only the "3". The howto agent used numbered-steps for the five checks.
4. **Tone: fixed.** `brief.tone` maps to numbers the agent is told to set. Run 5: calm at motionSpeed 0.85 with
   out-cubic and 5.5 s shots; friendly at 1.1 with out-quint and a spring; energetic at 1.3 with out-expo and 3 s
   shots. The energetic reel's entrances now run about 1.5 times as fast as the calm one's. The palette is still the
   brand's, not the tone's, and the type scale does not change with tone.
5. **`brief.tone`: accepted.** No failed tool call in run 5 (run 4: one per run).
6. **Openers: guidance improved.** The launch reel opened on `big-number` ("3 days"); the explainer and howto reels
   still opened on `html-title`, which suits a statement hook. Guidance only, as intended.

Still seen in run 5:

- The howto reel has three scenes (3 s, 10.5 s for five steps, 6.5 s). When the pace check warned (in the answer to `update_project`) that they
  average 6.7 s against the friendly preset's `shotSeconds` 3.5, the agent changed the number to 6.5 instead of
  cutting shorter scenes: the check keeps the number honest, not the pace.
- The launch agent used `html-title` for the brand right after the hook, and `icon-row` and `feature-card` for facts
  a single card would carry. The catalogue still has no "single fact" card between `html-title` and `big-number`.
- The energetic agent kept 3 s shots (preset 2 s) and set its own speed (1.3, preset 1.5); the presets are starting
  points.
