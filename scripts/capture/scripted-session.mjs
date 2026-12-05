#!/usr/bin/env node
// A scripted agent session for the agent-session walkthrough: no language
// model, a script plays the agent. It connects to a running RenderWeld over
// MCP (the official SDK, Streamable HTTP), makes the four-engine tutorial
// reel with the same tool calls an agent makes (list_templates,
// create_project, validate_project, render_project, get_job until done,
// get_render_output), downloads the reel and writes the fixture the replay
// plays, marked `scripted: true`. Every tool call, result and the reel are
// real; the prompt and the agent's short lines are written for the demo, and
// the replay says so.
//
//   RENDERWELD_URL=http://127.0.0.1:4321 RENDERWELD_API_KEY=rf_... \
//     node scripts/capture/scripted-session.mjs <out-dir>
//
// Writes <out-dir>/final.mp4 and scripts/capture/fixtures/agent-session-multi-engine.json
// (or the path in FIXTURE_OUT). Then:
//   pnpm capture --only videos --store-dir ../reelforge-selling-public-site --reel <out-dir>/final.mp4

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { summarizeInput, summarizeResult } from './fixture-from-transcript.mjs';
import { maskText, stableJson } from './lib.mjs';
import { REPO_ROOT } from './run.mjs';
import { FIXTURE } from './steps/videos.mjs';

export const PROJECT_ID = 'renderweld-four-engines';
export const PROMPT =
  'Make a 9-second vertical reel (1080x1920, 30 fps) that mixes all four render engines: remotion (kinetic-title, 2 s), motion-canvas (animated-explainer, 3 s), html (html-title, 2 s), hyperframes (hyperframes-title, 2 s). Validate it, render it, wait for the job and give me the render.';

/** The reply the scripted agent gives, from the run's real values. */
export function scriptedReply({ projectId, jobId, renderId, durationSeconds, frames, width, height, fps, checks }) {
  const passed = Object.entries(checks ?? {})
    .filter(([, v]) => v === 'pass')
    .map(([k]) => k);
  return [
    'The four-engine reel is rendered.',
    '',
    `- **Project id:** \`${projectId}\``,
    `- **Job id:** \`${jobId}\``,
    `- **Render id:** \`${renderId}\``,
    `- **Duration:** ${durationSeconds} s, ${frames} frames (${width}x${height}, ${fps} fps)`,
    `- **Checks passed:** ${passed.join(', ') || 'none reported'}`,
  ].join('\n');
}

async function main() {
  const base = (process.env.RENDERWELD_URL ?? 'http://127.0.0.1:4321').replace(/\/$/, '');
  const key = process.env.RENDERWELD_API_KEY;
  const [outArg] = process.argv.slice(2);
  if (!key || !outArg) {
    console.error('usage: RENDERWELD_API_KEY=rf_... node scripts/capture/scripted-session.mjs <out-dir>');
    return 2;
  }
  const out = resolve(outArg);
  mkdirSync(out, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'examples/tutorials/multi-engine.json'), 'utf8'));
  manifest.projectId = PROJECT_ID;
  manifest.title = 'One reel, four engines';

  const client = new Client({ name: 'renderweld-scripted-session', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));

  const t0 = Date.now();
  const tools = [];
  async function call(name, args = {}) {
    const at = (Date.now() - t0) / 1000;
    const r = await client.callTool({ name, arguments: args });
    const seconds = (Date.now() - t0) / 1000 - at;
    const text = r.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
    if (r.isError) throw new Error(`${name} failed: ${text.slice(0, 1500)}`);
    tools.push({ at: Math.round(at * 10) / 10, input: summarizeInput(name, args), name, result: summarizeResult(name, r.content), seconds: Math.round(seconds * 10) / 10 });
    console.log(`✔ ${name}`);
    return JSON.parse(text.slice(text.indexOf('{')));
  }
  const say = (text) => tools.push({ say: text });

  await call('list_templates');
  // Re-running replaces the previous project of the same id.
  await client.callTool({ name: 'delete_project', arguments: { projectId: PROJECT_ID } }).catch(() => {});
  await call('create_project', { manifest });
  await call('validate_project', { projectId: PROJECT_ID });
  const started = await call('render_project', { projectId: PROJECT_ID });
  const jobId = started.job?.id ?? started.id;
  let job;
  for (let polls = 0; ; polls++) {
    job = await call('get_job', { jobId, waitSeconds: 45 });
    const status = (job.job ?? job).status;
    if (status !== 'queued' && status !== 'running') break;
    if (polls === 0) say('Still rendering; checking the job again.');
  }
  if ((job.job ?? job).status !== 'succeeded') throw new Error(`job ${jobId} ended ${(job.job ?? job).status}`);
  const output = await call('get_render_output', { jobId });
  const durationSeconds = Math.round((Date.now() - t0) / 100) / 10;

  const download = async (url, file) => {
    const res = await fetch(new URL(url, `${base}/`), { headers: { authorization: `Bearer ${key}` } });
    if (!res.ok) throw new Error(`GET ${url}: ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(file, buf);
    return buf;
  };
  const mp4 = await download(output.outputUrl, join(out, 'final.mp4'));
  const renderManifest = JSON.parse((await download(output.manifestUrl, join(out, 'render-manifest.json'))).toString('utf8'));
  await client.close();

  const o = output.output ?? output;
  const render = {
    audioCodec: o.audioCodec ?? null,
    durationSeconds: o.durationSeconds,
    engines: [...new Set(manifest.scenes.map((s) => s.engine))],
    fps: o.fps ?? manifest.output.fps,
    frames: o.frames,
    height: o.height,
    id: output.renderId,
    jobId,
    renderSeconds: Math.round((renderManifest.wallClockMillis ?? 0) / 100) / 10,
    sizeBytes: mp4.length,
    videoCodec: o.videoCodec ?? null,
    width: o.width,
  };
  const fixture = {
    $comment: 'Replayed by scripts/capture/steps/videos.mjs (agent-session walkthrough). Written by scripts/capture/scripted-session.mjs: a script plays the agent against a real RenderWeld; tool calls, results and the reel are real, the prompt and the agent lines are written for the demo; masked.',
    agent: 'Scripted agent',
    scripted: true,
    command: 'node scripts/capture/scripted-session.mjs <out-dir>',
    date: new Date(t0).toISOString(),
    durationSeconds,
    model: null,
    prompt: PROMPT,
    render,
    reply: maskText(scriptedReply({ projectId: PROJECT_ID, jobId, renderId: output.renderId, durationSeconds: render.durationSeconds, frames: render.frames, width: render.width, height: render.height, fps: render.fps, checks: output.checks })),
    studio: { version: renderManifest.versions?.server ?? null, engines: renderManifest.versions?.engines ?? null },
    tools,
    turns: null,
  };
  const fixturePath = resolve(process.env.FIXTURE_OUT ?? join(REPO_ROOT, FIXTURE));
  writeFileSync(fixturePath, stableJson(fixture) + '\n');
  console.log(`fixture: ${fixturePath}\nreel: ${join(out, 'final.mp4')} (${render.width}x${render.height}, ${render.frames} frames, rendered in ${render.renderSeconds} s)`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(e.message);
      process.exit(1);
    },
  );
}
