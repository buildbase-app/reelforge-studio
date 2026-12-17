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

## Result (final run, this branch)

All checks pass ([report.json](report.json)). Six distinct catalogue templates; no raw HTML; every render 0 errors
and 0 warnings in `validate_project`. The run used the 20 component templates on 647a2d8; main has since added six more
(`pie-chart`, `table`, `compare`, `device-frame`, `chat`, `poll`), and the briefs were not re-run for them.

| Run | Scenes (from the rendered manifest) | Length | Frames | Theme | Agent |
| --- | --- | --- | --- | --- | --- |
| explainer-16x9 | html-title 4.5 s, numbered-steps 7.5 s, icon-row 4.5 s, big-number 5.5 s, cta-end-card 5 s | 27 s | 810 | custom on `midnight` | 20 turns, $1.04, 164 s |
| howto-1x1 | html-title 3 s, big-number 3 s, big-number 3 s, icon-row 3 s, big-number 3 s, checklist 5 s | 20 s | 600 | custom on `default` | 26 turns, $0.89, 177 s |
| launch-9x16 | html-title 3 s, big-number 2.5 s, icon-row 3.5 s, feature-card 3.5 s, cta-end-card 2.5 s | 15 s | 450 | custom on `default` | 16 turns, $0.73, 118 s |

Catalogue templates used: numbered-steps, icon-row, big-number, cta-end-card, checklist, feature-card (plus the older
`html-title`). Every run read the props schemas of the templates it chose with one `list_templates { templates: [...] }`
call (the launch agent left out `big-number` and wrote it from its example in `get_capabilities`), and made exactly
one failed call: `brief.tone`, a field the manifest does not have.

| Check | Result |
| --- | --- |
| Briefs name no template | pass |
| Every render succeeded (metadata, decode, duration) | pass |
| Output size matches the brief (1920x1080, 1080x1080, 1080x1920) | pass |
| No raw HTML/CSS scene | pass |
| At least five distinct catalogue templates | pass (6) |
| Length inside the brief | yes, all three |
| Render QA warnings | explainer: `video.freeze` x3 (settled scenes held 3.8-4.1 s), `video.motion` (hook), `video.black` (1.4 s at the start of the steps scene); howto: `video.motion` (the last 3 s of the checklist); launch: none |

Contact sheets (two frames per scene, while it enters and settled):

![explainer-16x9](explainer-16x9.jpg)

![howto-1x1](howto-1x1.jpg)

![launch-9x16](launch-9x16.jpg)

## Earlier runs, and what they found

Each line is a full run of the three briefs with the same script; the code changed between them.

| Run | Code | Distinct catalogue templates | Raw HTML | Turns / cost (explainer, howto, launch) |
| --- | --- | --- | --- | --- |
| 1 | main (4448e44) | 4 | yes (howto) | 16 / $0.88, 30 / $0.93, 14 / $0.51 |
| 2 | + `list_templates` by id | 5 | no | 23 / $1.12, 23 / $0.79, 33 / $1.05 |
| 3 | + numbered-steps fix | 4 | yes (launch) | 17 / $0.71, 22 / $0.81, 34 / $1.32 |
| 4 (above) | + scenes hold their end, rebased on 647a2d8 | 6 | no | 20 / $1.04, 26 / $0.89, 16 / $0.73 |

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

Not fixed here, seen in the runs:

- `brief.tone` was refused in every run; agents reach for it before `brief.style`. The brief fields belong to #311.
- Agents judged text that touches the safe-area outline in `get_frames { overlay: "safe" }` at thumbnail size as
  overflow twice (checklist in run 1, cta-end-card in run 3). Measured at full size the text is inside: fit-to-box
  sizes the text to the full width of the safe box, so it touches the line (cta-end-card: ink at x 65-1012, box
  65-1015 at 1080x1920).

## Review of the three videos

What works: each reel has one idea per scene, a single accent colour on a tinted dark background, readable type
inside the safe area, and no gradients, glows, emoji or badges beyond the theme's kicker chip. The odometer
(`big-number`) carries the numbers well ("3 min 40 s", "5 days" counting down to "3 days"), the checklist ticks in
order, and every video now ends on its last scene instead of an empty frame.

Problems, honestly:

- **Top-anchored layouts leave the lower half empty on 16:9 and 9:16.** `html-title`, `numbered-steps` and `icon-row`
  sit in the upper part of the safe area while `big-number`, `feature-card` and `cta-end-card` are centred, so the
  content jumps between top and middle from cut to cut, and the explainer's steps scene uses about 40 % of the frame.
- **Quiet motion for long scenes.** After the entrance every template holds still, so scenes over about 4 s trip the
  freeze check (explainer: steps 7.5 s, number 5.5 s, end card 5 s). The end card now holds to the last frame, which
  is deliberate; the agent did not mark it `qa.hold`.
- **Templates stretched past their job.** The howto agent used `big-number` three times for checks that are not
  numbers ("25" with the suffix "-30 s" for a range, "1. Let the machine fully warm up" as a label), and the launch
  agent `icon-row` and `feature-card` for facts a single card would carry. That is the agent's choice, but the
  catalogue has no "single fact" card between `html-title` and `big-number`.
- **`html-title` is still the default hook in every run** (one scene per reel now, against six in the first howto
  run). It is a good hook; the variety comes from the scenes after it.
- **"Energetic" looks like "calm".** The launch reel uses the same type scale, easing and dark palette as the
  explainer; only the accent hue differs. Pace and energy are not something the templates express yet.
- The `video.black` warning in the explainer (1.4 s at the start of the steps scene) is the dark navy background with
  small text arriving; the frames show the title and first step on screen by then.
