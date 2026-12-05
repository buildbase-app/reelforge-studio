import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { REPO_ROOT } from './run.mjs';
import { scriptedReply } from './scripted-session.mjs';
import { FIXTURE } from './steps/videos.mjs';
import { replayPage } from './terminal.mjs';

const fixture = JSON.parse(readFileSync(join(REPO_ROOT, FIXTURE), 'utf8'));

test('the replay of a scripted session says it is scripted, not recorded', () => {
  const html = replayPage({ ...fixture, scripted: true, agent: 'Scripted agent', model: null }, { reelSrc: 'reel.webm' });
  assert.match(html, /<b>Scripted agent → RenderWeld over MCP<\/b>/);
  assert.match(html, /Scripted agent, real RenderWeld: the tool calls, results and reel are real/);
  assert.doesNotMatch(html, /Replay of a recorded session/);
  assert.doesNotMatch(html, /Claude Code/);
});

test('the replay of a recorded session keeps its agent and model', () => {
  const html = replayPage({ ...fixture, scripted: false, agent: 'Claude Code', model: 'claude-sonnet-5-5' }, { reelSrc: 'reel.webm' });
  assert.match(html, /<b>Claude Code → RenderWeld over MCP<\/b>/);
  assert.match(html, /recorded \d{4}-\d{2}-\d{2} · claude-sonnet-5-5/);
  assert.match(html, /Replay of a recorded session: real prompt/);
});

test('the committed fixture is a scripted session on RenderWeld with real ids', () => {
  assert.equal(fixture.scripted, true);
  assert.equal(fixture.agent, 'Scripted agent');
  assert.doesNotMatch(JSON.stringify(fixture), /reelforge|rf_[A-Za-z0-9]{20}/i);
  assert.match(fixture.render.id, /^run_/);
  assert.deepEqual(fixture.render.engines, ['remotion', 'motion-canvas', 'html', 'hyperframes']);
  assert.ok(fixture.tools.some((t) => t.name === 'get_render_output'));
});

test('the scripted reply lists the run and only the checks that passed', () => {
  const md = scriptedReply({ projectId: 'p', jobId: 'job_1', renderId: 'run_1', durationSeconds: 9, frames: 270, width: 1080, height: 1920, fps: 30, checks: { metadata: 'pass', black: 'warn' } });
  assert.match(md, /`run_1`/);
  assert.match(md, /Checks passed:\*\* metadata$/m);
});
