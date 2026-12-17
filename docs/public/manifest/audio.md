---
title: "Audio: loudness, mixing and toggles"
description: "How RenderWeld mixes and finishes a render's audio: loudness presets and their sources, platform recommendations, ducking of music under the voice, fades, bus gains, the on/off toggles and muted renders, and the checks after the final encode."
folder: "manifest"
slug: "audio"
order: 4
tags: [manifest, reference, audio]
---

# Audio: loudness, mixing and toggles

Every render mixes its audio once over the whole timeline, normalises it to a
loudness preset, encodes it to AAC and then measures the finished file again.
This page covers what you can set and why the defaults are what they are.

## What happens in a render

1. **Mix.** Music, voice and sound effects are mixed into one 48 kHz stereo PCM
   track as long as the video, before any encoding. Scene joins (and the chunk
   seams of a fanned-out render) never cut the audio, so they cannot click.
2. **Measure and normalise.** FFmpeg's `loudnorm` measures the mix (pass 1),
   then applies the gain that reaches the preset's integrated loudness using the
   measured values (pass 2, `linear=true`): `normalisation: "linear"`.
   When that gain would push the true peak over the ceiling (a quiet bed with
   short loud sound effects, whose transients set the peak), the gain is
   followed by a true-peak limiter instead: FFmpeg's `alimiter` at 4x
   oversampling (192 kHz), with its look-ahead delay compensated so the audio
   stays in sync, at 0.3 dB under the true-peak target. Limiting lowers the
   integrated loudness, so the limited mix is measured again and the gain
   corrected until it is within 0.2 LU of the target (a few passes over the
   audio only): `normalisation: "limited"`, with `audio.loudness.limiter`
   (`ceilingDb`, `passes`). Renders made by older versions may report
   `"dynamic"` (loudnorm's own dynamic mode, which could miss the target by
   about 2 LU on such mixes). The true-peak target is 0.5 dB under the ceiling
   to leave room for the AAC encoder's overshoot.
3. **Encode** to AAC, 192 kb/s, 48 kHz (MP4; the other formats carry their
   own audio codec, see [Output formats](/docs/manifest/formats#output-formats)).
4. **Verify** the delivered file, such as `final.mp4` (after the caption burn-in, if any) with
   FFmpeg's `ebur128` meter: integrated loudness, true peak and loudness range
   go into the render manifest (`audio.loudness.measured`) and into
   `get_render_output` (`audio`).

## Loudness presets

| Preset | Integrated | True peak ceiling | LRA guidance | Use it for |
| --- | --- | --- | --- | --- |
| `social` (default) | -14 LUFS | -2 dBTP | 11 LU | Reels, Shorts, TikTok, web players |
| `broadcast-ebu` | -23 LUFS | -1 dBTP | 20 LU | European broadcast, EBU R 128 delivery |
| `broadcast-atsc` | -24 LKFS | -2 dBTP | 20 LU | North American broadcast, ATSC A/85 |
| `podcast` | -16 LUFS | -1 dBTP | 11 LU | Audio-first and podcast video |
| `off` | the mix as it is | | | You master the audio yourself |

LUFS and LKFS are the same unit (ITU-R BS.1770). The **QA rule** checks the
delivered file: integrated loudness within ±1 LU of the target and true peak at
or under the ceiling. By default a miss is a warning in the render manifest
(`audio.qa`); with `render.audio.loudnessQa: fail` (or `render_project`'s
`qa: { loudness: "fail" }`) it fails the render, which is kept for inspection
([quality policy](../../QA.md#quality-policy)). The
loudness range is only ever a warning and is never compressed to meet the
guidance: EBU R 128 itself does not recommend LRA for programmes under one
minute, which most reels are.

If a peak-limited mix still misses, the QA message says so and what to change:
lower the sound effects (`audio.gainDb.sfx` or an effect's `volume`) or raise
the bed, then render again.

**Why -2 dBTP for `social`.** Platforms transcode every upload again (AAC or
Opus at their own bitrates), and lossy encoding raises true peaks. Spotify,
the one large platform that publishes its rule, asks for -1 dBTP in general and
-2 dBTP for masters louder than -14 LUFS. -2 dBTP keeps a reel clean after the
platform's encode.

### Where the numbers come from

Read and checked on 2026-11-23.

- **EBU R 128 (2023)**: target -23.0 LUFS (±1.0 LU where it cannot be met
  exactly, e.g. live), true peak not above -1 dBTP; Loudness Range "not
  recommended" for programmes under one minute. EBU R 128 s2 (2023) for
  streaming: stream at -23 LUFS, or adapt to -20 to -16 LUFS for mobile
  listening.
- **ATSC A/85:2013** (referenced by the US CALM Act rules): -24 LKFS with about
  ±2 dB measurement tolerance, true peak -2 dBTP (from ITU-R BS.2434's summary
  table; ATSC published an
  A/85 revision in July 2026: check the current revision before relying on it
  for delivery).
- **Apple Podcasts**: about -16 dB LKFS ±1 dB, true peak not above -1 dBFS,
  measured per BS.1770-5, before encoding.
- **Spotify**: plays back at -14 LUFS by default; masters at most -1 dBTP, -2
  dBTP when louder than -14 LUFS.
- **AES TD1004** (via ITU-R BS.2434): -16 to -20 LKFS for audio streaming.

### Platform recommendations

| Where it goes | Preset | Notes |
| --- | --- | --- |
| Instagram Reels, TikTok, YouTube Shorts, Facebook, X, LinkedIn | `social` | None of these publishes a loudness target. -14 LUFS is the widely used convention, not an official number. Platforms that normalise are reported to turn loud videos down but not quiet ones up (secondary sources; check each platform), so a render under the target just sounds quiet |
| Your own website or app player | `social` | Browsers do not normalise |
| Spotify video podcasts | `social` or `podcast` | Spotify's published default is -14 LUFS |
| Apple Podcasts, podcast hosts | `podcast` | |
| Broadcast in Europe | `broadcast-ebu` | Delivery specs differ per broadcaster: check theirs |
| Broadcast in the US and Canada | `broadcast-atsc` | Check the network's delivery spec |

## Setting the preset

The preset of a render is, first found wins:

1. `render_project`'s `audio.loudness` (REST: `POST /v1/projects/:id/renders`
   with `{ "audio": { "loudness": "broadcast-ebu" } }`);
2. the manifest's `audio.loudness`;
3. the server setting `render.audio.loudness` (`RENDERWELD_RENDER_AUDIO_LOUDNESS`,
   or at runtime with `update_config` / `PATCH /v1/config`), default `social`.

## Mixing

```json
"audio": {
  "music": { "asset": "music", "volume": 0.8, "fadeInSeconds": 0.25, "fadeOutSeconds": 1,
             "ducking": { "depthDb": 18, "attackMs": 120, "releaseMs": 400 },
             "sfxDucking": { "depthDb": 8 } },
  "voice": { "asset": "voice", "startFrame": 15 },
  "sfx": [{ "asset": "whoosh", "atFrame": 90 }],
  "gainDb": { "music": -3, "voice": 0, "sfx": -2 },
  "loudness": "social"
}
```

- **Buses.** `voice`, `music` and `sfx` each have a gain in dB (`gainDb`,
  -60 to +12, default 0), applied after each track's own `volume`. The loudness
  preset then sets the level of the whole mix, so bus gains set the balance,
  not the final loudness.
- **Fades.** Music fades in over `fadeInSeconds` (default 0.25 s) and out over
  `fadeOutSeconds` (default 1 s). The voice and every sound effect get short
  edge fades (10 ms and 5 ms), and the whole mix 10 ms at both ends, so a sound
  that starts or stops on a non-zero sample, or a player that loops the reel,
  does not click.

### Sound effects that cannot be heard

An agent cannot listen, so every render with sound effects over music or a
voice measures each cue against what plays under it. It compares two levels,
both RMS over the cue's first half second (or all of it when shorter, at least
50 ms):

- the cue's own level: its file at its `volume` and the `sfx` bus gain;
- the bed under it: the mix without sound effects (music and voice with their
  volumes, fades, bus gains and ducking).

A cue less than `render.audio.sfxMaskingDb` (default 3 dB) over the bed gets an
issue in `audio.qa.issues`. By default it is a warning and the render still
succeeds; with `render.audio.sfxMaskingQa: fail` (or `render_project`'s
`qa: { sfxMasking: "fail" }`) the render fails with the same message and is kept
for inspection:

```json
{ "rule": "sfx.masked", "severity": "warn", "cue": 0, "asset": "whoosh", "atSeconds": 2.5,
  "marginDb": -14.2, "suggestedVolume": 2, "suggestedDuckingDb": 21,
  "message": "sound effect 0 (\"whoosh\" at 2.5 s) is 14.2 dB under the music and voice under it (first 0.5 s; wanted at least 3 dB over), so it will barely be heard: raise its volume to 2 (now 0.5) and lower the music by about 8 dB (audio.music.volume or audio.gainDb.music), or raise audio.gainDb.sfx; or duck the music under sound effects (audio.music.sfxDucking: { \"depthDb\": 21 })" }
```

Two fixes are suggested; either one clears the issue:

- `suggestedVolume` is the cue volume that puts it 3 dB past the threshold. A
  cue volume stops at 2, so when 2 is not enough, the message also says how much
  to lower the music.
- `suggestedDuckingDb` is the depth of ducking under sound effects (see below)
  that does the same. Ducking lowers the bed under the cue by exactly its depth,
  so the margin grows by that much. It is left out when only a voice plays
  under the cue (only the music ducks) or when more than 24 dB would be needed. `checks.sfx` is `warn` when any cue is masked, `pass`
otherwise, and `skipped` when no sound effect plays over music or a voice. Each
cue's figures are in `audio.sfxAudibility` (`cueDb`, `bedDb`, `marginDb`,
`windowSeconds`). The check needs no model: FFmpeg's `astats` on the stems the
mixer already has. The bed it measures is ducked as it will play, so a cue that
ducking makes audible passes.

`validate_project` (MCP, and `POST /v1/projects/{id}/validate`) runs the same
measurement before you render, on a server that renders itself: each masked cue
is a warning at `audio.sfx.N` with the message the render would give, or an
error when `render.audio.sfxMaskingQa` is `fail`. It takes about as long as
mixing the music once. `render_project` does not repeat it before queueing; the
render measures again.

### Ducking

`music.ducking: true` lowers the music while someone speaks, with the defaults
below; an object tunes it; `false` (default) leaves the music alone.

| Setting | Default | Meaning |
| --- | --- | --- |
| `depthDb` | 18 | How far the music goes down under speech (0 to 40 dB) |
| `attackMs` | 120 | Ramp down; it ends where the speech starts |
| `releaseMs` | 400 | Ramp back up after the speech ends |
| `thresholdDb` | -40 | Voice level (dBFS) under which the voice counts as a pause |

How it works: the voice file is scanned for speech (FFmpeg `silencedetect`,
pauses of at least 0.2 s under `thresholdDb`), and the music gets a volume
curve that goes down by `depthDb` over each speech segment. Because the whole
voice is known before mixing, the ramp down finishes *before* the first
syllable, which a live sidechain compressor cannot do; and the depth is exactly
what you set, whatever the voice's level. Pauses shorter than attack + release
keep the music down, so it does not pump between words. The segments are in
the render manifest (`audio.ducking.windows`). The threshold is in dBFS of the
voice file as uploaded; a very quiet voice file may need a lower threshold.

### Ducking under sound effects

`music.sfxDucking` dips the music under every sound effect, so a whoosh on a cut
or a hit on a card is heard over a loud bed:

| Setting | Default | Meaning |
| --- | --- | --- |
| `depthDb` | 8 | How far the music goes down under a cue (0 to 24 dB) |
| `attackMs` | 40 | Ramp down; it ends where the cue starts |
| `releaseMs` | 300 | Ramp back up after the cue's file ends |

`true` uses the defaults, an object tunes them, and `false` turns it off. Left
unset, it follows the server setting `render.audio.sfxDuckingDb` (default 0,
off), with the attack and release above. Like voice ducking, it is a volume
curve on the music computed from the cue times and each file's length, not a
compressor listening to the effects: the dip is exactly `depthDb`, it is down
before the cue's first sample, and the same project always mixes the same.
Cues closer together than attack + release share one dip. Where a cue plays
during speech, the music goes to the deeper of the two duckings, never their
sum. The windows are in the render manifest (`audio.sfxDucking.windows`).

Ducking does not change the loudness target: normalisation runs after the mix,
so the finished file still meets the preset (and its true-peak limit). It makes
the cue stand out; it does not make it louder. A cue far under the bed may need
a higher `volume` as well.

## Toggles and mute

Turn a bus off without removing it from the manifest, for the project or for
one render:

```json
"audio": { "enabled": { "music": false }, "mute": false }
```

`render_project` takes the same as `audio: { mute, voice, music, sfx, loudness }`,
which wins over the manifest. Examples: `{ "music": false }` for a voice-only
cut, `{ "sfx": false }`, `{ "mute": true }` for a silent autoplay version.
Captions are switched separately (`captions`).

### Ducking and gains for one render

`render_project`'s `audio` also takes the mix settings, so one project can be
rendered with a quieter bed or a shallower dip without editing the manifest:

```json
{ "audio": { "ducking": { "depthDb": 10 }, "gainDb": { "music": -6, "voice": 2 } } }
```

- `ducking`: `false` turns the music's ducking under the voice off for this
  render, `true` turns it on (with the manifest's settings, or the defaults), and
  an object is laid over the manifest's settings field by field (`depthDb` 0 to
  40, `attackMs` 5 to 2000, `releaseMs` 20 to 5000, `thresholdDb` -80 to -10).
- `gainDb`: `{ voice, music, sfx }` in dB (-60 to +12); each bus named replaces
  the manifest's `audio.gainDb` for that bus, the others keep theirs.

Values out of range are refused before anything is queued (`400`). The render
manifest records what the render asked for (`audio.overrides`) next to what
it used (`audio.gainDb`, `audio.ducking` with its depth and windows). Loudness
normalisation still runs after the mix, so these change the balance, not the
loudness of the finished file (use `loudness: "off"` to hear the raw mix). The
scene clip cache never depends on audio (audio is mixed at assembly), so a
render that changes only the audio reuses every scene clip.

## A voice with a script and no audio

A voice track with `text` but no `asset` would play nothing where the voice
should speak. `render_project`, `render_batch` and a whole-project
`preview_scene` refuse it with `422 voice_not_generated` (`details.path`
`audio.voice.asset`), unless that render plays no voice:

- generate it: `generate_voice` runs the TTS provider and writes
  `audio.voice.asset` (or upload a recording and set the asset yourself);
- or leave the voice out: `audio.enabled.voice: false` in the manifest,
  `audio: { voice: false }` or `audio: { mute: true }` on the render;
- an output without audio (GIF, PNG sequence) and a preview of one scene
  (always silent) are not refused.

`validate_project` keeps reporting it as a warning at `audio.voice.asset`, so an
agent sees it while it is still writing the script.

**A muted render** carries, depending on the server setting
`render.audio.mutedTrack`:

- `silent` (default): a valid silent AAC track. Safest: some players, editors
  and upload pipelines expect an audio stream, and it keeps every render of a
  project the same shape.
- `none`: no audio stream. Smaller and honest about having no sound; most
  social platforms accept it, but some ad and broadcast ingest specs require a
  stream (check with the destination).

A silent or muted track is not normalised (there is nothing to measure), and the
loudness QA rule is skipped (`checks.loudness: "skipped"`).

## A/V sync

Every render checks that the audio starts at 0 like the video (no start offset
or edit-list shift) and that audio and video last the same within one frame.
ITU-R BT.1359-1 puts the detectability of a sound/picture offset at about
+45 ms (sound early) to -125 ms (sound late); one frame (33 ms at 30 fps) is
inside it. A mismatch fails the render (`checks.avSync`).

## Silent stretches

When the mix has music or a voice, the final file is checked for silence:
under -60 dB on every channel for 2 s or more (FFmpeg `silencedetect` at its
defaults). Each stretch is an `audio.silence` warning with its start and end
in seconds, never a failure, since a pause can be deliberate. A track of sound
effects alone is not checked.

```json
{ "rule": "audio.silence", "severity": "warn", "startSeconds": 2, "endSeconds": 5.02,
  "message": "the audio is silent (under -60 dB) for 3.02 s, from 2.00 s to 5.02 s: ..." }
```

## FFmpeg versions

The audio pipeline runs on FFmpeg 5.1 (Debian bookworm, the release image) and
6.1; both are tested. Before the first mix a render checks, once per FFmpeg
binary, that every filter and option it needs works, and fails with the missing
one named if not. The video is encoded first and the audio muxed in a second
pass with the video stream copied: FFmpeg 5.1 ends every stream of an output
when one reaches its frame limit, which would cut the audio short.

## In the render manifest

`audio` in `render-manifest.json` has the tracks that played, `toggles`,
`gainDb`, `ducking` (with the speech windows), `overrides` (the render's own
`ducking` and `gainDb`, when it set them), `sfxDucking` (with the cue
windows), `loudness` (`preset`, `target`,
`input` as measured before normalisation, `normalisation`, `gainDb`, `limiter`, `measured`
after the final encode), `avSync`, `sfxAudibility` (each sound effect against its
bed), `silence` (the silent stretches, with the threshold) and `qa` (`ok`,
`mode`, `issues`). `checks` has `avSync`, `loudness` and
`sfx`. `get_render_output` repeats the essentials as `audio`.
