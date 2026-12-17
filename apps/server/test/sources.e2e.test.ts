import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry, runInWorkspace, type WorkspaceRouter } from '@renderweld/core';
import { startServer, type StartedServer } from '../src/index';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';
import { testDatabase } from './serverProcess';

/**
 * #434 over REST and MCP: source documents and data files are uploaded, listed, downloaded (as attachments, never
 * as pages) and deleted with the scopes of the route table; another workspace cannot see, download, delete or use
 * them; malformed, mismatched and oversized files are refused with a clear error, the bombs at once.
 */
const { dir, cleanup } = tempDir('renderweld-sources-e2e-');
let server: StartedServer;
let admin: string;
let reader: string;
let writer: string;
let other: string;
let dropDb: () => Promise<void> = async () => undefined;

const CSV = 'Region,Revenue\nNorth,1200\nSouth,950\n"=HYPERLINK(""https://evil.example"",""x"")",0\n';
const HTML = '<!doctype html><html><body><h1>Post</h1><script>fetch("https://evil.example/x")</script></body></html>';
const PDF = '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n';

const manifest = {
  schemaVersion: '0.2',
  projectId: 'src-reel',
  title: 'Sources',
  output: { width: 320, height: 568, fps: 30, format: 'mp4' },
  assets: [],
  scenes: [{ id: 'one', engine: 'remotion', template: 'kinetic-title', durationSeconds: 2, props: { headline: 'One' } }],
};

const rest = (path: string, key: string | null = admin, init: RequestInit = {}) =>
  fetch(`${server.url}${path}`, { ...init, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}) } });

function upload(content: string | Buffer, name: string, type: string, key = admin, fields: Record<string, string> = {}) {
  const form = new FormData();
  form.set('file', new Blob([typeof content === 'string' ? content : new Uint8Array(content)], { type }), name);
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return fetch(`${server.url}/v1/assets`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form });
}

async function mcp(key: string) {
  const client = new Client({ name: 'sources-test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return client;
}
const result = (r: any) => JSON.parse(r.content.find((c: any) => c.type === 'text').text);

beforeAll(async () => {
  const database = await testDatabase(dir);
  dropDb = database.drop;
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    { registry: new PluginRegistry().registerEngine(fakeEngine('remotion')), env: { ...database.env, RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_ASSETS_DATA_MAX_BYTES: String(256 * 1024) }, quiet: true }
  );
  admin = (await server.service.keys.create('admin', ['admin', 'owner'])).key;
  reader = (await server.service.keys.create('reader', ['read'])).key;
  writer = (await server.service.keys.create('writer', ['read', 'write'])).key;
  const repos = server.service.repos as WorkspaceRouter;
  await repos.workspaces.create({ id: 'other', name: 'other', status: 'active', createdAt: new Date().toISOString() });
  repos.invalidateWorkspaces();
  other = (await runInWorkspace('other', () => server.service.keys.create('other-admin', ['admin']))).key;
  expect((await rest('/v1/projects', admin, { method: 'POST', body: JSON.stringify({ manifest }) })).status).toBe(201);
}, 60_000);
afterAll(async () => {
  await server?.close();
  await dropDb();
  cleanup();
});

describe('source documents and data files (#434)', () => {
  let csvId = '';
  let htmlId = '';

  it('SRC-01 REST: upload each type to a project, list it, keep it in sources, download it byte for byte as an attachment', async () => {
    expect((await upload(CSV, 'sales.csv', 'text/csv', reader)).status).toBe(403);
    const csv = await upload(CSV, 'sales.csv', 'text/csv', writer, { projectId: 'src-reel', assetId: 'sales', license: JSON.stringify({ name: 'Own data', redistributable: true }) });
    expect(csv.status).toBe(201);
    const c = await csv.json();
    csvId = c.asset.id;
    expect(c).toMatchObject({ projectAssetId: 'sales', asset: { mediaType: 'data', contentType: 'text/csv', license: { name: 'Own data' }, metadata: { data: { format: 'csv', rows: 3, columns: [{ name: 'Region', kind: 'text' }, { name: 'Revenue', kind: 'number' }] } } } });
    const html = await (await upload(HTML, 'post.html', 'text/html', admin, { projectId: 'src-reel', assetId: 'post' })).json();
    htmlId = html.asset.id;
    expect(html.asset).toMatchObject({ mediaType: 'document', contentType: 'text/html' });
    const pdf = await (await upload(PDF, 'report.pdf', 'application/pdf', admin, { projectId: 'src-reel', assetId: 'report' })).json();
    expect(pdf.asset).toMatchObject({ mediaType: 'document', contentType: 'application/pdf' });
    // curl and browsers often send octet-stream: the extension and the bytes decide.
    const md = await (await upload('# Notes\n', 'notes.md', 'application/octet-stream')).json();
    expect(md.asset).toMatchObject({ mediaType: 'document', contentType: 'text/markdown' });

    const patched = await rest('/v1/projects/src-reel', writer, { method: 'PATCH', body: JSON.stringify({ sources: [{ asset: 'report', note: 'Q3 report' }, { asset: 'sales' }, { asset: 'post' }] }) });
    expect(patched.status).toBe(200);
    const listed = await (await rest('/v1/assets?projectId=src-reel', reader)).json();
    expect(listed.assets.map((a: { id: string; mediaType: string }) => `${a.id}:${a.mediaType}`)).toEqual(['sales:data', 'post:document', 'report:document']);
    expect((await (await rest('/v1/projects/src-reel', reader)).json()).manifest.sources).toHaveLength(3);
    const store = await (await rest('/v1/assets', reader)).json();
    expect(store.assets.map((a: { id: string }) => a.id)).toContain(csvId);

    const file = await rest(`/v1/assets/${csvId}/file`, reader);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(file.headers.get('content-disposition')).toBe(`attachment; filename="${csvId}.csv"`);
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    // The formula-injection string comes back exactly as uploaded.
    expect(await file.text()).toBe(CSV);
  });

  it('SRC-02 an HTML document is never served as a page: plain text, attachment, sandboxed, nosniff', async () => {
    const res = await rest(`/v1/assets/${htmlId}/file`, reader);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; /);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toMatch(/^sandbox; default-src 'none'/);
    expect(await res.text()).toBe(HTML);
    // The project validates and nothing of it is handed to an engine.
    const v = await (await rest('/v1/projects/src-reel/validate', reader, { method: 'POST', body: '{}' })).json();
    expect(v.errors).toEqual([]);
    const { manifest: m } = await server.service.getProject('src-reel');
    expect([...(await server.service.resolveAssets(m, 'src-reel')).keys()]).toEqual([]);
  });

  it('SRC-03 malformed, mismatched and oversized files are refused with a clear error; the bombs at once', async () => {
    const ragged = await upload('a,b\n1,2\n3\n', 'x.csv', 'text/csv');
    expect(ragged.status).toBe(422);
    expect(await ragged.json()).toMatchObject({ error: { code: 'invalid_data_file', message: expect.stringContaining('line 3: 1 field; the header has 2'), details: { line: 3 } } });
    const fake = await upload(Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), 'chart.csv', 'text/csv');
    expect(fake.status).toBe(415);
    expect((await fake.json()).error.message).toContain('sent as CSV but its bytes are image/png');
    const disguised = await upload(HTML, 'notes.md', 'text/markdown');
    expect(disguised.status).toBe(415);
    let t0 = performance.now();
    const deep = await upload('['.repeat(120_000) + ']'.repeat(120_000), 'bomb.json', 'application/json');
    expect(deep.status).toBe(422);
    expect((await deep.json()).error.message).toContain('nested deeper than 8 levels');
    expect(performance.now() - t0).toBeLessThan(3000);
    t0 = performance.now();
    const rows = await upload('a,b\n' + '1,2\n'.repeat(70_000), 'rows.csv', 'text/csv');
    expect(rows.status).toBe(413);
    expect((await rows.json()).error).toMatchObject({ code: 'too_large', details: { limit: 'assets.dataMaxBytes', max: 256 * 1024 } });
    expect(performance.now() - t0).toBeLessThan(3000);
    const many = await upload('a,b\n' + '1,2\n'.repeat(10_001), 'rows.csv', 'text/csv');
    expect(many.status).toBe(422);
    expect((await many.json()).error.message).toContain('more than 10000 rows');
    // The limits are settings: a runtime change applies to the next upload.
    expect((await rest('/v1/config', admin, { method: 'PATCH', body: JSON.stringify({ settings: { 'assets.dataMaxRows': 2 } }) })).status).toBe(200);
    expect((await upload('a,b\n1,2\n3,4\n5,6\n', 'three.csv', 'text/csv')).status).toBe(422);
    expect((await rest('/v1/config', admin, { method: 'PATCH', body: JSON.stringify({ settings: { 'assets.dataMaxRows': null } }) })).status).toBe(200);
    const caps = await (await rest('/v1/capabilities', reader)).json();
    expect(caps.limits.sources).toMatchObject({ dataMaxBytes: 256 * 1024, dataMaxRows: 10_000, documentMaxBytes: 25 * 1024 * 1024 });
  });

  it('SRC-04 another workspace cannot get, download, delete or use them', async () => {
    expect((await rest(`/v1/assets/${csvId}`, other)).status).toBe(404);
    expect((await rest(`/v1/assets/${csvId}/file`, other)).status).toBe(404);
    expect((await rest(`/v1/assets/${csvId}`, other, { method: 'DELETE' })).status).toBe(404);
    const listed = await (await rest('/v1/assets', other)).json();
    expect(listed.assets).toEqual([]);
    const client = await mcp(other);
    const got: any = await client.callTool({ name: 'get_asset', arguments: { assetId: csvId, includeText: true } });
    expect(got.isError).toBe(true);
    expect(JSON.stringify(got)).not.toContain('Revenue');
    // A project in the other workspace that names the asset does not validate: it is not in that store.
    const theirs = { ...manifest, projectId: 'their-reel', assets: [{ id: 'sales', uri: `asset://${csvId}`, mediaType: 'data' }], sources: [{ asset: 'sales' }] };
    const created = await rest('/v1/projects', other, { method: 'POST', body: JSON.stringify({ manifest: theirs }) });
    expect(created.status).toBe(201);
    const report = await (await rest('/v1/projects/their-reel/validate', other, { method: 'POST', body: '{}' })).json();
    expect(report.ok).toBe(false);
    expect(report.errors).toContainEqual({ path: 'assets.0.uri', message: expect.stringContaining('is not in the asset store') });
    await client.close();
  });

  it('SRC-05 MCP: upload with a content type, read the text back, delete once no project uses it (write scope)', async () => {
    const client = await mcp(writer);
    const up = result(await client.callTool({ name: 'upload_asset', arguments: { dataBase64: Buffer.from('Month\tUsers\nJan\t10\n').toString('base64'), contentType: 'text/tab-separated-values' } }));
    expect(up.asset).toMatchObject({ mediaType: 'data', contentType: 'text/tab-separated-values' });
    const got = result(await client.callTool({ name: 'get_asset', arguments: { assetId: csvId, includeText: true } }));
    expect(got).toMatchObject({ id: csvId, fileUrl: `/v1/assets/${csvId}/file`, text: CSV, truncated: false });
    const inUse: any = await client.callTool({ name: 'delete_asset', arguments: { assetId: csvId } });
    expect(inUse.isError).toBe(true);
    expect(result(inUse).error).toMatchObject({ code: 'asset_in_use', details: { projects: ['src-reel'] } });
    const readOnly = await mcp(reader);
    const refused: any = await readOnly.callTool({ name: 'delete_asset', arguments: { assetId: up.asset.id } });
    expect(refused.isError).toBe(true);
    expect(result(refused).error.code).toBe('forbidden');
    expect(result(await client.callTool({ name: 'delete_asset', arguments: { assetId: up.asset.id } }))).toMatchObject({ deleted: up.asset.id, mediaType: 'data' });
    expect((await rest(`/v1/assets/${up.asset.id}`, reader)).status).toBe(404);
    // REST: drop it from the project, then delete it; the delete is audited.
    const { manifest: m } = await server.service.getProject('src-reel');
    await rest('/v1/projects/src-reel', admin, { method: 'PATCH', body: JSON.stringify({ assets: m.assets.filter((a) => a.id !== 'sales'), sources: [{ asset: 'report' }] }) });
    expect((await rest(`/v1/assets/${csvId}`, reader, { method: 'DELETE' })).status).toBe(403);
    const del = await rest(`/v1/assets/${csvId}`, writer, { method: 'DELETE' });
    expect(del.status).toBe(200);
    expect(await del.json()).toMatchObject({ deleted: csvId, mediaType: 'data' });
    expect((await rest(`/v1/assets/${csvId}/file`, reader)).status).toBe(404);
    const audit = await (await rest('/v1/audit?action=asset.delete')).json();
    expect(audit.events.filter((e: { targetId?: string; result: string }) => e.result === 'success').map((e: { targetId?: string }) => e.targetId).sort()).toEqual([csvId, up.asset.id].sort());
    await readOnly.close();
    await client.close();
  });
});
