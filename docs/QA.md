# Quality checks: thresholds and their sources

This page lists every automatic check the studio runs on a project or a finished render. For each one it gives the
threshold, where the number comes from and when that source was last read (#313). A number taken from a published
standard or guide cites it. A number the studio chose itself is marked **Studio default**, with the reason.

The numbers here and the numbers in the code must agree. `packages/core/test/qa-doc.test.ts` fails when they differ,
when a row loses its date, or when a row has neither a source link nor the words "Studio default". To change a
threshold, change the code, the row and its date together. Then record what you read in `research/SOURCES.md`.

The checks report; they do not rewrite the video. Each one either warns, recording the issue in the render manifest
and the API answer, or fails the render, as the "On a miss" column says. Settings named below change at runtime
(`update_config`, `PATCH /v1/config`; docs/CONFIG.md).

## Quality policy

Every gate records what it measured in the render manifest and `get_render_output`, whatever its mode. What a miss
does is set per gate on the server and can be overridden for one render (#294):

- picture (frozen, black, flashes, motion, loop, seek, text, missing glyphs): `render.qa.video` (`off`, `warn` by default, `fail`);
  `qa.video` for one render;
- loudness after the final encode: `render.audio.loudnessQa` (`warn` by default, `fail`); `qa.loudness`;
- masked sound effects: `render.audio.sfxMaskingQa` (`warn` by default, `fail`); `qa.sfxMasking`.

`render_project` (`POST /v1/projects/:id/renders`, MCP `render_project`) takes `qa: { mode, video, loudness,
sfxMasking }`: `mode` (`warn` or `fail`) sets every gate, and a gate named on its own wins over it, so
`{ "mode": "fail", "video": "warn" }` fails on sound only. The override is stored on the job, so `retry_job` uses it
again. `warn` delivers the video with the issues listed (it is what #294 calls `report`: the numbers are recorded
either way). `fail` fails the job with `qa_failed` (webhook `render.qa_failed`) and keeps the finished render for
inspection: `get_render_output` with the job's `params.runId` returns it, its files, its contact sheet and
`qaFailure.failures` (gate, rule, message), and the manifest's `checks` say `fail` for the gate. `retry_job` renders
the same run again and replaces the kept files. A broken file (metadata, decode, A/V sync) is a different failure,
`render_failed`, and is not kept. Captions are never a gate: their rules are warnings (below).

## Captions

Checked by `validate_project` (warnings, with the cue's path), by `get_captions` and `update_captions` (`qa`), and in
the render manifest (`captions.qa`). On a miss: a warning, never a failure, because a deliberately fast caption is the
author's call. Details: [CAPTIONS.md](CAPTIONS.md#quality-rules).

| Rule | Threshold | Source | Checked |
| --- | --- | --- | --- |
| `lineLength` | at most `captions.maxLineChars` characters per line: 16 to 42, default 42, or 32 on a portrait frame | Netflix English (USA) Timed Text Style Guide: "42 characters per line" (https://partnerhelp.netflixstudios.com/hc/en-us/articles/217350977). The portrait 32 is a Studio default: a narrow frame fits fewer characters at a readable size | 2026-11-25 |
| `lineCount` | at most 2 lines | Same guide: "Maximum two lines." | 2026-11-25 |
| `readingSpeed` | at most 20 characters per second | Same guide: "Adult programs: Up to 20 characters per second" (children's programmes: 17, not used) | 2026-11-25 |
| `minDuration` | at least 0.833 s on screen | Netflix Timed Text Style Guide, General Requirements: "Minimum duration: 5/6 (five-sixths) of a second per subtitle event" (https://partnerhelp.netflixstudios.com/hc/en-us/articles/215758617). Netflix's Subtitle Timing Guidelines say "20 frames (or 4/5 sec)"; 20 frames at 24 fps is 5/6 s, so the General Requirements figure is used | 2026-11-25 |
| `maxDuration` | at most 7 s on screen | General Requirements: "Maximum duration: 7 seconds per subtitle event" | 2026-11-25 |
| `gap` | at least 2 frames between cues | Netflix Subtitle Timing Guidelines: "Subtitles must have a minimum of 2 frames between them." (https://partnerhelp.netflixstudios.com/hc/en-us/articles/360051554394) | 2026-11-25 |
| `order` | cues in time order | Studio default: a structural check, no number | 2026-11-25 |
| `pastEnd` | no cue ends after the video | Studio default: a structural check, no number (the cue is cut at the end) | 2026-11-25 |
| caption safe area | portrait: 12 % top, 20 % bottom, 8 % sides; other shapes: 10 % on every side | Studio default (D-107): a margin that keeps burned-in captions clear of the common apps' buttons and captions; no platform publishes one | 2026-11-25 |

## Loudness

Measured on the final file after the encode (ITU-R BS.1770, FFmpeg `ebur128`).
Results are in `audio.qa`. On a miss: `render.audio.loudnessQa`, `warn` by default or `fail` (kept for inspection, [policy](#quality-policy)). Rules: `loudness.integrated` is the target plus or minus the
tolerance; `loudness.truePeak` is the ceiling; `loudness.lra` is reported and never enforced, because EBU R 128 does not
recommend Loudness Range for programmes under one minute. Details:
[public/manifest/audio.md](public/manifest/audio.md#loudness-presets).

| Preset | Integrated | Tolerance | True peak ceiling | LRA (reported) | Source | Checked |
| --- | --- | --- | --- | --- | --- | --- |
| `social` | -14 LUFS | 1 LU | -2 dBTP | 11 LU | Spotify loudness normalization: "We adjust tracks to -14 dB LUFS" and "If your master is louder than -14dB integrated LUFS, keep True Peak below -2dB" (https://support.spotify.com/us/artists/article/loudness-normalization/). YouTube, TikTok and Instagram publish no target; -14 LUFS for them is a convention | 2026-11-25 |
| `broadcast-ebu` | -23 LUFS | 1 LU | -1 dBTP | 20 LU | EBU R 128-2023: programme loudness -23.0 LUFS, true peak "shall not exceed -1 dBTP" (https://tech.ebu.ch/docs/r/r128.pdf) | 2026-11-23 |
| `broadcast-atsc` | -24 LUFS | 1 LU | -2 dBTP | 20 LU | ATSC A/85:2013 as summarised in ITU-R Report BS.2434-0 (https://www.itu.int/dms_pub/itu-r/opb/rep/R-REP-BS.2434-2018-PDF-E.pdf); atsc.org refused the download, and a July 2026 revision exists (VERIFY before broadcast delivery) | 2026-11-23 |
| `podcast` | -16 LUFS | 1 LU | -1 dBTP | 11 LU | Apple Podcasts audio requirements: "around -16 dB LKFS, with a +/- 1 dB tolerance" and true peak not above "-1 dB FS" (https://podcasters.apple.com/support/audio-requirements) | 2026-11-25 |

The 1 LU tolerance is Apple's figure. For `broadcast-ebu`, EBU R 128 allows plus or minus 1.0 LU only where the
target "is not achievable practically", so broadcast masters should land on -23.0. The limiter aims 0.5 dB under the
ceiling to leave room for the encoder's overshoot (Studio default, D-116).

## Silence

Measured on the final file after the encode, when the mix has music or a voice (FFmpeg `silencedetect`). A track of
sound effects alone is not checked: the gaps between them are the design. Results are in `audio.silence` and
`audio.qa`. Always a warning, never a failure: a pause can be deliberate.

| Rule | Threshold | Source | Checked |
| --- | --- | --- | --- |
| `audio.silence` | under -60 dB on every channel for 2 s or more | FFmpeg's `silencedetect` defaults ("default 0.001", an amplitude of -60 dB, and "default 2" seconds), read with `ffmpeg -h filter=silencedetect` on FFmpeg 6.1.1 and 5.1.9. Studio default to use them: 2 s of digital silence under a voice or music reads as a dropout. No published standard sets one | 2026-12-16 |

## A/V sync

Checked on every render with sound (`checks.avSync`). On a miss: the render fails.

| Rule | Threshold | Source | Checked |
| --- | --- | --- | --- |
| audio start | the audio starts within 1 ms of the video | ITU-R BT.1359-1 puts detectability at "about +45 ms to -125 ms" (https://www.itu.int/rec/R-REC-BT.1359); the studio allows far less because its own files have no reason to drift | 2026-11-23 |
| length | audio and video last the same within one frame | Same source; one frame (33 ms at 30 fps) is inside the detectable range | 2026-11-23 |

## Picture

Every finished render and preview is decoded once more (#294). Results: `checks.freeze`, `checks.black`,
`checks.flash`, `checks.motion`, `checks.loop`, `checks.seek`, `checks.glyphs` (#303) and `videoQa`. On a miss: `render.qa.video`, `warn` by default, `fail` (kept for inspection, [policy](#quality-policy)), or `off`. Details:
[public/manifest/formats.md](public/manifest/formats.md#picture-checks).

| Rule | Threshold | Setting | Source | Checked |
| --- | --- | --- | --- | --- |
| `video.freeze` | a picture unchanged for 3 s or more; noise tolerance -60 dB | `render.qa.freezeSeconds` | Studio default for the duration: a still held that long reads as a stuck video. FFmpeg's `freezedetect` defaults to 2 s, which flags ordinary holds on a title. The -60 dB tolerance is FFmpeg's default ("default 0.001"), read with `ffmpeg -h filter=freezedetect` on FFmpeg 6.1.1. Not reported inside a scene marked `qa: { hold: true }` (a deliberate still), nor inside a hold its template reports (#972: a built-in html template's settled card, from its page's animations, `videoQa.templateHolds`) when the still starts more than 20 % of the way from the scene's start to the hold; one that starts earlier (a stuck render) is reported whole. The stretch is still measured. The 20 % is a Studio default: on every component template's example at 640 x 360 (FFmpeg 6.1.1, local sandbox) the still started 43 % to 91 % of the way to the hold, because an ease-out entrance changes the picture below the noise tolerance over its last part; a scene stuck from its first frame starts at 0 % | 2026-12-17 |
| `video.black` | black for 0.5 s or more; a pixel at or under 10 % luma is black, a picture when 98 % of it is | `render.qa.blackSeconds` | Studio default for the duration: a fade through black is shorter. FFmpeg's `blackdetect` defaults to 2 s, which misses a late first element. The pixel and picture levels are FFmpeg's defaults ("default 0.1", "default 0.98"), read with `ffmpeg -h filter=blackdetect` on FFmpeg 6.1.1 | 2026-11-25 |
| `video.flash (sustained)` | at least 4 transitions (two flashes) in every one-second window for 5 s or more | fixed | EA IRIS README: an extended flash failure is "between 2-3 flashes per second in any given 5 consecutive seconds" (https://github.com/electronicarts/IRIS). Not a WCAG criterion; IRIS's own rule, and IRIS does not claim to certify compliance | 2026-11-25 |
| `video.flash` | more than 6 transitions (three flashes) in any one second; a transition is a change of at least 0.1 in relative luminance with the darker side below 0.80, or, for red, a move of more than 0.2 in CIE 1976 u'v' to or from saturated red (R/(R+G+B) at least 0.8, linear values), a cell under 0.005 relative luminance counting as neutral black; only flashing over 25 % of the picture counts | fixed | WCAG 2.2 SC 2.3.1 and its glossary: "no more than three general flashes and / or no more than three red flashes within any one-second period", a general flash is "a pair of opposing changes in relative luminance of 10% or more", "where the relative luminance of the darker image is below 0.80", "(25% of any 10 degree visual field on the screen)" (https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html). The red measure is that page's working definition: "one transition is either to or from a state with a value R/(R + G + B) that is greater than or equal to 0.8, and the difference between states is more than 0.2 (unitless) in the CIE 1976 UCS chromaticity diagram", with its XYZ and u'v' formulas (read from the W3C source, https://github.com/w3c/wcag/blob/main/understanding/20/three-flashes-or-below-threshold.html). The 0.005 black level is a Studio default: H.264 chroma noise on a dark red (sRGB 32, 8, 8) at 1080 x 1920 left 3,560 of 3,840 grid cells "saturated red" at relative luminance 0.0046 or less (FFmpeg 6.1.1, local sandbox) | 2026-12-16 |
| `video.motion` | no frame differs from the picture a second before by 0.4 or more for 3 s or more (mean change of a 32 x 32 luma grid, 8-bit levels); stretches already frozen are left out | `render.qa.lowMotionSeconds`, `render.qa.motionFloor` | Studio default, measured on 1080 x 1920 H.264 with FFmpeg 6.1.1 (local sandbox): heavy grain on a still 0.31, a blinking cursor 0.14, text drifting at 20 px/s 0.63. The floor sits just above the grain. No published standard sets one. Not reported inside a scene marked `qa: { hold: true }`, nor inside a template's hold under the same rule as `video.freeze` | 2026-12-17 |
| `video.loop` | for a project with `output.loop`: the change from the last frame back to the first is over 0.5 levels and over 2 times the 95th percentile of the video's own frame-to-frame change (32 x 32 luma grid) | fixed | Studio default: a seam below 0.5 levels is not visible, and one within twice the video's ordinary motion reads as part of it. No published standard sets one | 2026-11-26 |
| `video.seek` | 2 frames of each render (from scenes whose engine renders frame ranges), rendered again on their own, differ from the same frames of the video by more than 24 levels in any cell of a 64 x 64 luma grid | `render.qa.seekFrames` | Studio default, measured with Remotion's kinetic-title on FFmpeg 6.1.1 (local sandbox): the same frame differs by at most 3 levels at 1080 x 1920 and 10 at 320 x 568 (encoding noise); a frame that moves, by 16 to 71. No published standard sets one | 2026-11-26 |
| `text.missing_glyph` | a character drawn as its font's missing (`.notdef`) glyph: in html and HyperFrames scenes, the same advance and pixels as U+10FFFD or U+FFFFD drawn in the element's own fonts (no font maps those last private-use code points); in burned captions, a character libass reports it found in no font. Whitespace, control and format characters, combining marks and default-ignorable characters are not checked | `render.qa.video` (with the text check, `render.qa.textSeconds` above 0) | Studio default: a structural check, no number (a character no font has cannot be read). The method is D-175: measured in headless Chromium (Chrome Headless Shell 157.0.8103.78, local sandbox), U+20BB7 and other CJK Extension B characters drew exactly like U+10FFFD in Inter, DejaVu Sans Mono and serif, while Arabic, Hebrew, Hangul, kanji and the box-like U+25A1 and U+25AF did not; libass 0.17.1 prints `fontselect: failed to find any fallback with glyph 0x...` at FFmpeg's warning level (FFmpeg 6.1.1 and 5.1.9) | 2026-12-17 |

About the flash check:

- **Red.** Since #294 the red test is WCAG 2.1 and 2.2's working definition, a chromaticity change, which the W3C
  calls the working definition in the field, not normative text. It replaced WCAG 2.0's note 3, a change of more
  than 20 in (R-G-B) x 320, which no current standard asks for: it counted a red getting brighter or dimmer as a red
  flash and missed dark red against dark blue. The studio no longer uses it. EA IRIS still does, so the two can
  disagree near the threshold. CIE u'v' is undefined for black and the same for every brightness of a colour, so a
  cell darker than 0.005 relative luminance is treated as neutral (the white point, as every grey is): red against
  black still counts, and near-black encoding noise does not.
- **Area.** WCAG measures a quarter of a 10-degree field (341 x 256 pixels on a 1024 x 768 screen). The studio takes a
  quarter of the whole picture, from an 8 x 8 grid of averaged cells. A small flashing element therefore passes,
  even one that would cover a quarter of a viewer's central vision on a large screen.
- **Sustained flashing.** EA IRIS also marks an "extended flash failure": "between 2-3 flashes per second in any given 5
  consecutive seconds" (https://github.com/electronicarts/IRIS, read 2026-11-25). The studio reports it as a
  `video.flash` issue with `extended: true` (row `video.flash (sustained)` in the table above). A stretch already over three a
  second is reported once, as the failure above.
- **Not covered: harmful regular patterns.** ITU-R BT.1702-3 and Ofcom's guidance (Annex 1) fail more than five
  light-dark stripe pairs over 40 % of the screen when static, or 25 % when moving or reversing, and exempt smooth
  motion in one direction (as read for #294 on 2026-11-25). The studio does not check them (#294). A check worth trusting has to find stripes at any
  angle and spacing (spirals, checkerboards, grids), tell a pattern from lines of text or a table, which have the
  same regular light-dark structure, and track whether the pattern drifts one way or reverses. EA IRIS's detector,
  the open reference, needs a 2D Fourier transform, segmentation and colour-channel fallbacks over 2,000 lines of
  OpenCV and still tunes false positives on logos and wordmarks; FFmpeg 5.1 has no filter that counts stripes. A
  coarse version would flag text-heavy reels or miss real gratings, so none ships. Video for broadcast should still
  go through a dedicated analyser.

## Layout defaults

These shape every built-in template rather than check a result. Details:
[public/manifest/formats.md](public/manifest/formats.md#safe-areas).

| Default | Value | Source | Checked |
| --- | --- | --- | --- |
| action safe area | 3.5 % on every side | EBU R 95 v1.1: "The action safe area is 3.5% and the graphics safe area is 5%" (https://tech.ebu.ch/docs/r/r095.pdf); ITU-R BT.1848-1 gives the same margins | 2026-11-23 |
| title safe area | 5 % on every side | Same sources | 2026-11-23 |
| app overlay zone (tall video) | 14 % top, 35 % bottom, 6 % sides, for frames at least 1.6 times as tall as wide | Studio default: a conservative margin that clears the common social apps' buttons and captions. No platform publishes one, and they change it (VERIFY per platform before quoting a number for one) | 2026-11-23 |
| music ducking | 18 dB under speech, 120 ms attack, 400 ms release, speech above -40 dBFS | Studio default (D-116): no published standard sets a ducking depth; tune `music.ducking` per project | 2026-11-25 |
| music ducking under sound effects | off (`render.audio.sfxDuckingDb` 0); when on, 8 dB, 40 ms attack ending at the cue, 300 ms release | Studio default (#930): no published standard; a short dip under a hit or a whoosh, shallower than under speech; tune `music.sfxDucking` per project | 2026-12-16 |

## Pan and zoom

Checked by `validate_project` for every `motion` of a template's picture, layout pane or device screen (#436),
as warnings with the path of the `motion`, never failures. The pixel size of each picture that moves is read from its
file (ffprobe) on a stored project; the checks that need it are left out without it. Details:
[public/manifest/assets.md](public/manifest/assets.md#pan-and-zoom).

| Rule | Threshold | Source | Checked |
| --- | --- | --- | --- |
| `motion.edge` | with `cover`, a scale under 1 at any frame; with `contain` or `blur-fill`, a scale under 1 when the picture fills its box at the fit | Studio default: a structural check, no number (the picture no longer covers its box) | 2026-12-17 |
| `motion.scale` | a scale change over 20 % per 5 s, averaged over the move | Studio default: rule 8 of the camera-language skill ("scale change of 20 % or less per 5 s"); no published source for the number was found | 2026-12-17 |
| `motion.pan` | the picture under the frame's centre crossing the frame in under 7 s at the move's fastest point, at the output and each variant | Studio default: rule 6 of the camera-language skill (at least about 7 s to cross the frame at 24 fps), which names RED's camera panning speed guide; that guide was not re-read for this check (VERIFY). Applied at every frame rate, the stricter reading | 2026-12-17 |

## Not checked yet

The craft catalogue in #313 lists more gates than the studio measures. These have a source but no check yet, so they
are guidance in the skills, not a gate:

- text contrast at least 4.5:1 (WCAG 2.2 SC 1.4.3);
- a picture-to-sound offset inside the BT.1359-1 range within a scene, not only at the file's start;
- voice-over at most 160 words a minute, and motion, camera and physics rules beyond the pan and zoom of template media;
- text overflow in Remotion and Motion Canvas scenes, which draw text without a DOM page to measure (`video.text`
  checks html and HyperFrames scenes; the built-in templates fit their text by construction, D-108).
