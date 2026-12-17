import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry } from '@renderweld/core';
import { RENDER_QUOTA_TOOLS, REST_ROUTES, TOOLS, buildOpenApi, openApiPath, rateLimitBuckets, sideEffects, startServer, successStatus, type StartedServer } from '../src/index';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';
import { testDatabase } from './serverProcess';

/**
 * The scope matrix's side-effect and rate-limit columns (#289, src/matrix.ts): derived for every route, the same in
 * the endpoint reference and the OpenAPI document, and true of the server (the render quota list is checked by
 * exhausting a key's quota and calling every render-scope tool).
 */
const doc = readFileSync(new URL('../../../docs/public/api/endpoints.md', import.meta.url), 'utf8');
const openapi = buildOpenApi({ version: 'matrix' }) as { paths: Record<string, Record<string, Record<string, unknown>>> };
const tools = new Map(TOOLS.map((t) => [t.name, t]));

describe('scope matrix columns', () => {
  it('MATRIX-01 every route has its side effects and rate limits, in the endpoint table and the OpenAPI document', () => {
    const rows = new Map(
      doc
        .split('\n')
        .filter((l) => /^\| `(GET|POST|PUT|PATCH|DELETE)` \|/.test(l))
        .map((l): [string, Record<string, string | undefined>] => {
          const c = l.split(' | ').map((x) => x.replace(/^\| |`/g, '').trim());
          return [`${c[0]} ${c[1]}`, { scope: c[2], effects: c[3], limits: c[4], tool: c[5] }];
        })
    );
    expect(rows.size).toBe(REST_ROUTES.length);
    for (const r of REST_ROUTES) {
      const label = `${r.method} ${r.display ?? r.path}`;
      const effects = sideEffects(r, successStatus);
      const limits = rateLimitBuckets(r);
      expect(rows.get(label), label).toEqual({ scope: r.scope, effects: effects.join(', '), limits: limits.join(', '), tool: r.tool });
      const op = openapi.paths[openApiPath(r)]![r.method.toLowerCase()]!;
      expect(op['x-renderweld-side-effects'], label).toEqual(effects);
      expect(op['x-renderweld-rate-limit'], label).toEqual(limits);
      // The rules the columns state: reads change nothing; every scope but read is audited; every call has a key budget.
      const readOnly = r.method === 'GET' || (tools.get(r.tool)!.annotations?.readOnlyHint === true && r.method !== 'DELETE');
      expect(effects[0] === 'reads only', label).toBe(readOnly);
      expect(effects.includes('audit entry'), label).toBe(r.scope !== 'read');
      expect(limits.slice(0, 2), label).toEqual(['key', 'workspace']);
    }
    // Every render-quota tool has a route, so the list cannot name a tool that went away.
    for (const t of RENDER_QUOTA_TOOLS) expect(REST_ROUTES.some((r) => r.tool === t), t).toBe(true);
  });
});

describe('the render quota list matches the server', () => {
  const { dir, cleanup } = tempDir('renderweld-matrix-');
  let server: StartedServer;
  let dropDb: () => Promise<void> = async () => undefined;
  let key = '';
  let jobId = '';
  let failedJobId = '';
  const template = {
    schemaVersion: '0.2',
    projectId: 'quota-promo',
    title: 'Promo for {{name}}',
    output: { width: 160, height: 288, fps: 30, format: 'mp4' },
    variables: { name: { type: 'text', default: 'Ada', maxChars: 40 } },
    assets: [],
    scenes: [{ id: 'intro', engine: 'html', template: 'html-title', durationSeconds: 1, props: { headline: 'Hi {{name}}' } }],
  };
  const tool = async (name: string, args: Record<string, unknown>) => {
    const res = await fetch(`${server.url}/mcp`, {
      method: 'POST',
      headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const r = JSON.parse(await res.text()).result as { isError?: boolean; content: Array<{ text: string }> };
    return { isError: r.isError === true, body: JSON.parse(r.content[0]!.text) as { error?: { code: string }; job?: { id: string }; status?: string } };
  };

  beforeAll(async () => {
    const database = await testDatabase(dir);
    dropDb = database.drop;
    server = await startServer(
      { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
      { registry: new PluginRegistry().registerEngine(fakeEngine('html')), env: { ...database.env, RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0' }, quiet: true }
    );
    key = (await server.service.keys.create('quota-matrix', ['read', 'write', 'render'], { rendersPerDay: 1 })).key;
    expect((await tool('create_project', { manifest: template })).isError).toBe(false);
    const first = await tool('render_project', { projectId: 'quota-promo' });
    expect(first.isError, JSON.stringify(first.body)).toBe(false);
    jobId = first.body.job!.id;
    expect((await tool('get_job', { jobId, waitSeconds: 45 })).body.status).toBe('succeeded');
    // retry_job takes a failed or cancelled job: a failed copy of the finished one (the row only; nothing runs). Not
    // the job itself: on MySQL the worker's last write could land after get_job saw it succeed and undo the change.
    const row = (await server.service.repos.jobs.get(jobId))!;
    failedJobId = 'job_matrix_failed';
    await server.service.repos.jobs.insert({ ...row, id: failedJobId, status: 'failed', error: { code: 'probe', message: 'a failed copy made by the test' } }, new Date().toISOString());
    expect((await server.service.repos.jobs.get(failedJobId))?.status).toBe('failed');
  }, 120_000);
  afterAll(async () => {
    await server?.close();
    await dropDb();
    cleanup();
  });

  it('MATRIX-02 with the quota used up, exactly the render-quota tools answer quota_exceeded', async () => {
    const args: Record<string, Record<string, unknown>> = {
      render_project: { projectId: 'quota-promo' },
      preview_scene: { projectId: 'quota-promo' },
      render_batch: { projectId: 'quota-promo', rows: [{ name: 'Lin' }] },
      retry_job: { jobId: failedJobId },
      cancel_job: { jobId },
      cancel_batch: { batchId: 'bat_none' },
      transcribe_captions: { projectId: 'quota-promo' },
      run_provider: { providerId: 'elevenlabs', params: { text: 'hi', voiceId: 'v' }, projectId: 'quota-promo' },
    };
    const renderTools = [...new Set(REST_ROUTES.filter((r) => r.scope === 'render').map((r) => r.tool))];
    expect(renderTools.filter((t) => !args[t]), 'a new render-scope tool needs probe arguments here').toEqual([]);
    for (const name of renderTools) {
      const r = await tool(name, args[name]!);
      expect(r.isError && r.body.error?.code === 'quota_exceeded', `${name}: ${JSON.stringify(r.body).slice(0, 200)}`).toBe(RENDER_QUOTA_TOOLS.has(name));
    }
  });
});
