import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { X86_CPU_BASELINE, cpuBaselineArgs, encodeAudioOnly, hostCpuArgs, matroskaBitexact, measureLoudness, mixAudio, normaliseLoudness, resolveTools, run, type Tools } from '../src/index';

/**
 * Determinism of the FFmpeg side (#311, D-150): the CPU baseline for audio commands, and Matroska's random UIDs.
 * The cross-host case is emulated on this host: a wrapper starts FFmpeg with only the SSE4.2 baseline, as on a CPU
 * without AVX2 and FMA3, and the audio must come out the same as FFmpeg run normally here. On a CI host that has no
 * AVX2 the two runs are the same code either way and the comparison proves nothing (it still passes).
 */
let dir: string;
let tools: Tools;
beforeAll(() => {
  tools = resolveTools();
  dir = mkdtempSync(join(tmpdir(), 'renderweld-determinism-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
const FLAGS = 'fpu vme de pse tsc msr pae mce cx8 apic sep mtrr pge mca cmov pat pse36 clflush mmx fxsr sse sse2 ss ht syscall nx pdpe1gb rdtscp lm constant_tsc rep_good nopl xtopology cpuid pni pclmulqdq ssse3 fma cx16 pcid sse4_1 sse4_2 x2apic movbe popcnt aes xsave avx f16c rdrand hypervisor lahf_lm abm avx2';

describe('CPU baseline for audio (D-150)', () => {
  it('holds an x86-64 host with every SSE4.2-level set to exactly those sets', () => {
    expect(cpuBaselineArgs(`processor\t: 0\nflags\t\t: ${FLAGS}\n`, 'x64')).toEqual(['-cpuflags', X86_CPU_BASELINE]);
    expect(X86_CPU_BASELINE).not.toMatch(/avx|fma/);
  });
  it('leaves FFmpeg alone where the baseline would add a set the CPU lacks, on arm64 and without /proc/cpuinfo', () => {
    expect(cpuBaselineArgs(`flags\t\t: ${FLAGS.replace(' sse4_2', '')}\n`, 'x64')).toEqual([]);
    expect(cpuBaselineArgs(`Features\t: fp asimd evtstrm aes pmull sha1 sha2 crc32\n`, 'arm64')).toEqual([]);
    expect(cpuBaselineArgs(null, 'x64')).toEqual([]);
    expect(cpuBaselineArgs('processor : 0\n', 'x64')).toEqual([]);
  });
  it('the flags are accepted by this FFmpeg and ffprobe', async () => {
    for (const bin of [tools.ffmpeg, tools.ffprobe]) await run(bin, [...hostCpuArgs(), '-hide_banner', '-version'], 'test');
  });

  it('the mix, the loudness normalisation and the AAC encode are the same as on a host without AVX2/FMA3', async () => {
    const music = join(dir, 'music.wav');
    const voice = join(dir, 'voice.wav');
    // Music: a chord with noise; voice: a gated tone. Synthetic and lossless, so only the processing can differ.
    await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=4', '-f', 'lavfi', '-i', 'sine=f=331:d=4', '-f', 'lavfi', '-i', 'anoisesrc=d=4:c=pink:a=0.05:seed=7', '-filter_complex', 'amix=inputs=3:normalize=0', '-ar', '44100', music], 'fixture');
    await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', "sine=f=700:d=2.5,volume='if(lt(mod(t,0.5),0.3),1,0)':eval=frame", '-ar', '22050', voice], 'fixture');
    const sse = join(dir, 'ffmpeg-sse');
    writeFileSync(sse, `#!/bin/sh\nexec "${tools.ffmpeg}" -cpuflags ${X86_CPU_BASELINE} "$@"\n`);
    chmodSync(sse, 0o755);
    const target = { integrated: -14, truePeak: -2, lra: 11 };
    const chain = async (ffmpeg: string, tag: string) => {
      const mix = join(dir, `mix-${tag}.wav`);
      await mixAudio({ ffmpeg, ffprobe: tools.ffprobe, out: mix, totalSeconds: 4, music: { file: music, volume: 0.6, fadeInSeconds: 0.5, fadeOutSeconds: 1 }, voice: { file: voice, volume: 1, startSeconds: 0.7 }, sfx: [] });
      const measured = await measureLoudness(ffmpeg, mix, target);
      const norm = join(dir, `norm-${tag}.wav`);
      await normaliseLoudness({ ffmpeg, input: mix, out: norm, target, measured });
      const aac = join(dir, `audio-${tag}.m4a`);
      await encodeAudioOnly({ ffmpeg, input: norm, out: aac, codecArgs: ['-c:a', 'aac', '-b:a', '192k'], seconds: 4 });
      return { mix: sha(mix), measured, norm: sha(norm), aac: sha(aac) };
    };
    const here = await chain(tools.ffmpeg, 'here');
    const baseline = await chain(sse, 'sse');
    expect(here).toEqual(baseline);
  }, 60_000);
});

describe('Matroska and WebM (D-150)', () => {
  it('derives the UIDs from the content: no random bytes in WebM or MKV, nothing added to MP4 or MOV', () => {
    expect(matroskaBitexact('/x/final.webm')).toEqual(['-fflags', '+bitexact']);
    expect(matroskaBitexact('master.mkv')).toEqual(['-fflags', '+bitexact']);
    expect(matroskaBitexact('final.mp4')).toEqual([]);
    expect(matroskaBitexact('final.mov')).toEqual([]);
  });
});
