#!/usr/bin/env node
/**
 * Checker for the headless agent acceptance run of #382 (e2e/agent/templates-acceptance.sh).
 *
 *   node templates-acceptance.mjs prompt <briefId>          print the prompt the agent gets for one brief
 *   node templates-acceptance.mjs check --url U --key-file F --work DIR --out DIR [--only id,id]
 *
 * `check` trusts nothing the agent said: for each brief it reads the project's newest finished render over the
 * REST API (its render-manifest.json holds the manifest exactly as rendered, and the per-scene engine and
 * template), validates the current project, downloads the video to --work and extracts a contact sheet to --out.
 * It fails unless every render passed its metadata, decode and duration checks at the frame size the brief asked
 * for, no scene was raw HTML/CSS, and the runs together used at least five distinct catalogue templates. It also
 * fails if a brief names a template. The agent transcripts (stream-json) are summarised: turns, cost, tool calls,
 * tool errors and any raw-HTML scene the agent tried to write.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const MIN_DISTINCT = 5;

function args(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) o[argv[i].slice(2)] = argv[++i];
    else o._.push(argv[i]);
  }
  return o;
}

const a = args(process.argv.slice(2));
const briefs = JSON.parse(readFileSync(a.briefs ?? join(here, 'briefs.json'), 'utf8')).briefs;

function promptFor(b) {
  return (
    `You are connected to a RenderWeld video studio through the 'reelforge' MCP server. Make this video:\n\n${b.brief}\n\n` +
    `Frame: ${b.width}x${b.height} at 30 fps. No voice-over, music or captions. Use the project id "${b.projectId}".\n` +
    'This brief is complete and nobody will answer questions: decide anything it leaves open yourself. ' +
    'Plan the scenes, engines, templates, per-scene timing and theme yourself, render it, wait for the render to finish, ' +
    'and reply with the project id, render id, duration and frame count. Use only the reelforge tools.'
  );
}

if (a._[0] === 'prompt') {
  const b = briefs.find((x) => x.id === a._[1]);
  if (!b) throw new Error(`no brief "${a._[1]}"; briefs: ${briefs.map((x) => x.id).join(', ')}`);
  process.stdout.write(promptFor(b));
  process.exit(0);
}
if (a._[0] !== 'check') {
  console.error('usage: templates-acceptance.mjs prompt <briefId> | check --url U --key-file F --work DIR --out DIR');
  process.exit(2);
}

const base = a.url.replace(/\/$/, '');
const key = readFileSync(a['key-file'], 'utf8').trim();
const work = a.work;
const out = a.out;
mkdirSync(out, { recursive: true });
const only = a.only ? a.only.split(',') : null;
const waitSeconds = Number(process.env.WAIT_SECONDS ?? 900);

async function api(path, init = {}) {
  const r = await fetch(base + path, { ...init, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...init.headers } });
  if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r;
}
const json = async (path, init) => (await api(path, init)).json();

/** Every object under `v` that carries html or css (a raw-markup scene), with its path. */
function rawMarkup(v, path = '$', found = []) {
  if (Array.isArray(v)) v.forEach((x, i) => rawMarkup(x, `${path}[${i}]`, found));
  else if (v && typeof v === 'object') {
    if (typeof v.html === 'string' || typeof v.css === 'string') found.push(path);
    for (const [k, x] of Object.entries(v)) rawMarkup(x, `${path}.${k}`, found);
  }
  return found;
}

/** Summary of a `claude -p --output-format stream-json --verbose` transcript. */
function transcript(file) {
  if (!existsSync(file)) return { missing: true };
  const t = { tools: {}, toolErrors: [], rawHtmlAttempts: [], nonMcpTools: [], result: null };
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.type === 'result') t.result = { subtype: e.subtype, isError: e.is_error, turns: e.num_turns, durationMs: e.duration_ms, costUsd: e.total_cost_usd, reply: (e.result ?? '').slice(0, 800) };
    for (const c of e.message?.content ?? []) {
      if (c.type === 'tool_use') {
        const name = c.name.replace(/^mcp__reelforge__/, '');
        t.tools[name] = (t.tools[name] ?? 0) + 1;
        if (!c.name.startsWith('mcp__reelforge__')) t.nonMcpTools.push(c.name);
        for (const p of rawMarkup(c.input)) t.rawHtmlAttempts.push(`${name} ${p}`);
      } else if (c.type === 'tool_result' && c.is_error) {
        const text = typeof c.content === 'string' ? c.content : (c.content ?? []).map((x) => x.text ?? '').join(' ');
        t.toolErrors.push(text.replace(/\s+/g, ' ').slice(0, 300));
      }
    }
  }
  return t;
}

async function waitForJobs(projectId) {
  const until = Date.now() + waitSeconds * 1000;
  for (;;) {
    const { jobs } = await json(`/v1/jobs?projectId=${encodeURIComponent(projectId)}`);
    const busy = jobs.filter((j) => j.status === 'queued' || j.status === 'running');
    if (!busy.length) return jobs;
    if (Date.now() > until) throw new Error(`jobs of ${projectId} still running after ${waitSeconds} s`);
    await new Promise((r) => setTimeout(r, 5000));
  }
}

/** Two frames per scene (while it enters, and settled), tiled; returns the frame list. */
function contactSheet(video, scenes, fps, width, height, file) {
  const picks = [];
  for (const s of scenes) for (const f of [0.15, 0.6]) picks.push({ scene: s.sceneId, template: s.template, frame: s.startFrame + Math.min(s.frames - 1, Math.round(s.frames * f)) });
  const cols = width < height ? 6 : 4;
  const rows = Math.ceil(picks.length / cols);
  const tileW = width < height ? 240 : width === height ? 320 : 400;
  const select = picks.map((p) => `eq(n\\,${p.frame})`).join('+');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', `select='${select}',scale=${tileW}:-2,tile=${cols}x${rows}:padding=4:margin=4:color=0x202020`, '-fps_mode', 'vfr', '-frames:v', '1', '-q:v', '5', file]);
  return picks.map((p) => ({ ...p, seconds: +(p.frame / fps).toFixed(2) }));
}

const catalogue = (await json('/v1/templates')).templates;
const componentIds = new Set(catalogue.filter((t) => Array.isArray(t.jobs) && t.jobs.length).map((t) => t.id));

// A brief must not name a template: ids ("big-number"), ids as words ("big number") or catalogue titles.
const names = new Set();
for (const t of catalogue) {
  names.add(t.id.toLowerCase());
  names.add(t.id.replace(/-/g, ' ').toLowerCase());
  if (t.title) names.add(t.title.toLowerCase());
}
const hygiene = briefs.map((b) => {
  const text = promptFor(b).toLowerCase();
  const named = [...names].filter((n) => new RegExp(`(^|[^a-z0-9-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9-]|$)`).test(text));
  return { brief: b.id, namesTemplates: named };
});

const runs = [];
for (const b of briefs) {
  if (only && !only.includes(b.id)) continue;
  const run = { brief: b.id, projectId: b.projectId, requested: { width: b.width, height: b.height, seconds: [b.minSeconds, b.maxSeconds] }, checks: {}, transcript: transcript(join(work, `run-${b.id}.jsonl`)) };
  runs.push(run);
  try {
    await waitForJobs(b.projectId);
    const { renders } = await json(`/v1/projects/${b.projectId}/renders`);
    const finals = renders.filter((r) => r.kind === 'render').sort((x, y) => y.createdAt.localeCompare(x.createdAt));
    run.rendersFinished = finals.length;
    const r = finals[0];
    if (!r) throw new Error('no finished render');
    const rm = await json(`/v1/renders/${r.renderId}/output?file=render-manifest.json`);
    const m = rm.project;
    run.renderId = r.renderId;
    run.projectVersion = rm.projectVersion;
    run.output = { width: rm.output.width, height: rm.output.height, fps: rm.output.fps, frames: rm.output.frames, durationSeconds: rm.output.durationSeconds };
    run.theme = typeof m.theme === 'string' ? m.theme : m.theme ? { base: m.theme.base ?? null, custom: true } : null;
    run.scenes = rm.scenes.map((s) => ({ id: s.sceneId, engine: s.engine, template: s.template, frames: s.frames, seconds: +(s.frames / rm.output.fps).toFixed(2), catalogue: componentIds.has(s.template) }));
    run.templates = [...new Set(rm.scenes.map((s) => s.template).filter(Boolean))];
    run.renderChecks = rm.checks;
    run.videoQa = (rm.videoQa?.issues ?? []).map((i) => `${i.rule}: ${i.message}`.slice(0, 240));
    const v = await json(`/v1/projects/${b.projectId}/validate`, { method: 'POST' });
    run.validate = { ok: v.ok, errors: v.errors.map((e) => `${e.path ?? ''} ${e.message}`.trim()), warnings: v.warnings.map((w) => `${w.path ?? w.rule ?? ''} ${w.message}`.trim().slice(0, 240)) };

    run.checks.render = ['metadata', 'decode', 'duration'].every((k) => rm.checks?.[k] === 'pass');
    run.checks.shape = rm.output.width === b.width && rm.output.height === b.height;
    const markup = rawMarkup(m.scenes);
    run.rawHtmlScenes = [...markup, ...rm.scenes.filter((s) => !s.template).map((s) => `scene ${s.sceneId} has no template`)];
    run.checks.noRawHtml = run.rawHtmlScenes.length === 0;
    run.lengthInBrief = rm.output.durationSeconds >= b.minSeconds && rm.output.durationSeconds <= b.maxSeconds;

    const video = join(work, `${b.id}.mp4`);
    writeFileSync(video, Buffer.from(await (await api(`/v1/renders/${r.renderId}/output`)).arrayBuffer()));
    run.contactSheet = `${b.id}.jpg`;
    run.contactSheetFrames = contactSheet(video, rm.scenes, rm.output.fps, rm.output.width, rm.output.height, join(out, run.contactSheet));
  } catch (err) {
    run.error = String(err.message ?? err);
    run.checks.render ??= false;
  }
}

const used = [...new Set(runs.flatMap((r) => r.templates ?? []))];
const distinct = used.filter((t) => componentIds.has(t));
const report = {
  command: 'e2e/agent/templates-acceptance.sh',
  generatedAt: new Date().toISOString(),
  briefHygiene: hygiene,
  runs,
  templatesUsed: used,
  distinctCatalogueTemplates: distinct,
  checks: {
    briefsNameNoTemplate: hygiene.every((h) => h.namesTemplates.length === 0),
    everyRunRendered: runs.every((r) => r.checks.render),
    everyShapeMatches: runs.every((r) => r.checks.shape),
    noRawHtml: runs.every((r) => r.checks.noRawHtml),
    atLeastFiveDistinctTemplates: distinct.length >= MIN_DISTINCT,
  },
};
report.pass = Object.values(report.checks).every(Boolean);
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');

for (const r of runs) {
  const t = r.transcript.result;
  console.log(`${r.brief}: ${r.error ? `ERROR ${r.error}` : `${r.output.width}x${r.output.height} ${r.output.durationSeconds}s ${r.output.frames} frames, theme ${JSON.stringify(r.theme)}`}`);
  if (r.scenes) console.log(`  scenes: ${r.scenes.map((s) => `${s.id}=${s.template ?? 'RAW'} ${s.seconds}s`).join(', ')}`);
  console.log(`  checks: ${JSON.stringify(r.checks)} length in brief: ${r.lengthInBrief}`);
  if (t) console.log(`  agent: ${t.subtype} error=${t.isError} turns=${t.turns} cost=$${t.costUsd?.toFixed?.(2)} ${Math.round((t.durationMs ?? 0) / 1000)} s; tool errors ${r.transcript.toolErrors.length}; raw html attempts ${r.transcript.rawHtmlAttempts.length}`);
  if (r.validate?.warnings.length) console.log(`  warnings: ${r.validate.warnings.length}`);
}
console.log(`catalogue templates used (${distinct.length}): ${distinct.join(', ')}`);
for (const [k, v] of Object.entries(report.checks)) console.log(`${v ? 'PASS' : 'FAIL'} ${k}`);
console.log(report.pass ? 'TEMPLATES ACCEPTANCE PASSED' : 'TEMPLATES ACCEPTANCE FAILED');
process.exit(report.pass ? 0 : 1);
