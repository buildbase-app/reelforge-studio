import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Validator } from '@seriousme/openapi-schema-validator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry } from '@renderweld/core';
import { buildOpenApi, deprecationHeaders, openApiPath, REST_ROUTES, SERVER_VERSION, startServer, successStatus, type StartedServer } from '../src/index';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';
import { testDatabase } from './serverProcess';

/**
 * The OpenAPI 3.1 document (#124): GET /v1/openapi.json is public and passes a
 * real OpenAPI 3.1 validator; every route of the table is in it with its
 * parameters, scope, security and error envelope; requests built from the
 * document get the answers it documents; and a route flagged deprecated
 * answers with Deprecation (RFC 9745), Sunset (RFC 8594) and Link headers.
 */
const { dir, cleanup } = tempDir('renderweld-openapi-');
const sample = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8'));
const committed = JSON.parse(readFileSync(new URL('../../../docs/public/api/openapi.json', import.meta.url), 'utf8'));
const DEPRECATED = REST_ROUTES.find((r) => r.method === 'GET' && r.path === '/v1/me')!;
let server: StartedServer;
let key: string;
let readKey: string;
let served: any;
let dropDb: () => Promise<void> = async () => undefined;

beforeAll(async () => {
  // A deprecation flag set before the app is built, as an edit to routes.ts would.
  DEPRECATED.deprecated = { since: '2026-12-01T00:00:00Z', sunset: '2027-06-30T00:00:00Z' };
  const registry = new PluginRegistry().registerEngine(fakeEngine('remotion')).registerEngine(fakeEngine('motion-canvas'));
  const database = await testDatabase(dir);
  dropDb = database.drop;
  server = await startServer({ dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' }, { registry, env: { ...database.env, RENDERWELD_LICENCE_MODE: 'off' }, quiet: true });
  key = (await server.service.keys.create('admin', ['admin', 'owner'])).key;
  readKey = (await server.service.keys.create('reader', ['read'])).key;
  const r = await fetch(`${server.url}/v1/openapi.json`);
  expect(r.status).toBe(200);
  served = await r.json();
}, 120_000);
afterAll(async () => {
  delete DEPRECATED.deprecated;
  await server?.close();
  await dropDb();
  cleanup();
});

const operations = (doc: any) =>
  Object.entries(doc.paths as Record<string, Record<string, any>>).flatMap(([path, ops]) => Object.entries(ops).map(([method, op]) => ({ path, method, op })));

describe('GET /v1/openapi.json', () => {
  it('OA-01 is public and passes the OpenAPI 3.1 validator', async () => {
    expect((await fetch(`${server.url}/v1/openapi.json`, { headers: { authorization: 'Bearer rf_not-a-key' } })).status).toBe(200);
    expect(served.openapi).toBe('3.1.0');
    const result = await new Validator().validate(served);
    expect(result.errors).toBeUndefined();
    expect(result.valid).toBe(true);
    expect((await new Validator().validate(committed)).valid).toBe(true);
  });

  it('OA-02 the validator is real: it refuses a document with a broken operation', async () => {
    const broken = structuredClone(served);
    delete broken.paths['/v1/projects'].get.responses;
    broken.paths['/v1/projects'].post.parameters = [{ name: 'x', in: 'body' }];
    const result = await new Validator().validate(broken);
    expect(result.valid).toBe(false);
  });

  it('OA-03 matches the committed docs/public/api/openapi.json, apart from the route deprecated in this test', () => {
    const strip = (d: any) => {
      const c = structuredClone(d);
      delete c.paths['/v1/me'];
      delete c.info.version;
      return c;
    };
    expect(strip(served)).toEqual(strip(committed));
    expect(committed.info.version).toBe(SERVER_VERSION);
    expect(committed.paths['/v1/me'].get.deprecated).toBeUndefined();
    expect(served.paths['/v1/me'].get.deprecated).toBe(true);
  });

  it('OA-04 describes every route: path parameters, scope, bearer security and the error envelope', () => {
    expect(operations(served)).toHaveLength(REST_ROUTES.length);
    expect(served.components.securitySchemes.apiKey).toMatchObject({ type: 'http', scheme: 'bearer' });
    const ids = new Set<string>();
    for (const r of REST_ROUTES) {
      const op = served.paths[openApiPath(r)]?.[r.method.toLowerCase()];
      const name = `${r.method} ${r.path}`;
      expect(op, name).toBeDefined();
      expect(ids.has(op.operationId), `${name}: unique operationId`).toBe(false);
      ids.add(op.operationId);
      expect(op.security[0], name).toEqual({ apiKey: [r.scope] });
      expect(op['x-renderweld-scope'], name).toBe(r.scope);
      expect(op['x-renderweld-mcp-tool'], name).toBe(r.tool);
      for (const p of openApiPath(r).matchAll(/\{([^}]+)\}/g)) {
        expect(op.parameters.find((x: any) => x.in === 'path' && x.name === p[1]), `${name}: path parameter ${p[1]}`).toMatchObject({ required: true });
      }
      expect(Object.keys(op.responses), name).toContain(String(successStatus(r)));
      for (const status of ['400', '401', '403', '404', '429', '500', '503', 'default']) {
        expect(op.responses[status], `${name} ${status}`).toEqual({ $ref: expect.stringMatching(/^#\/components\/responses\//) });
      }
    }
    const error = served.components.schemas.Error;
    expect(error.required).toEqual(['error']);
    expect(error.properties.error.required).toEqual(['code', 'message']);
    for (const res of Object.values(served.components.responses) as any[]) expect(res.content['application/json'].schema).toEqual({ $ref: '#/components/schemas/Error' });
  });

  it('OA-05 maps idempotencyKey to Idempotency-Key and expectedVersion to If-Match / ?expectedVersion=', () => {
    const create = served.paths['/v1/projects'].post;
    expect(create.parameters.map((p: any) => `${p.in}:${p.name}`)).toEqual(['header:Idempotency-Key']);
    const reorder = served.paths['/v1/projects/{id}/scenes:reorder'].post;
    expect(reorder.parameters.map((p: any) => `${p.in}:${p.name}`)).toEqual(['path:id', 'query:expectedVersion', 'header:If-Match']);
    expect(reorder.requestBody.content['application/json'].schema.properties.order).toBeDefined();
    expect(reorder.requestBody.content['application/json'].schema.properties.expectedVersion).toBeUndefined();
    expect(served.paths['/v1/renders/{id}/output'].get.security).toEqual([{ apiKey: ['read'] }, { signedLink: [] }]);
    expect(Object.keys(served.paths['/v1/assets'].post.requestBody.content)).toEqual(['multipart/form-data', 'application/json']);
  });
});

/** A request built only from the document: its server URL, path, parameters and request body schema. */
async function call(doc: any, method: string, path: string, opts: { params?: Record<string, string>; body?: unknown; key?: string } = {}) {
  const op = doc.paths[path][method];
  const url = new URL(doc.servers[0].url.replace(/\/$/, '') + path.replace(/\{([^}]+)\}/g, (_: string, n: string) => encodeURIComponent(opts.params?.[n] ?? '')), server.url);
  const headers: Record<string, string> = { authorization: `Bearer ${opts.key ?? key}` };
  if (opts.body !== undefined) headers['content-type'] = Object.keys(op.requestBody.content)[0]!;
  const res = await fetch(url, { method: method.toUpperCase(), headers, ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}) });
  const text = await res.text();
  return { op, status: res.status, type: (res.headers.get('content-type') ?? '').split(';')[0]!, headers: res.headers, json: text && /json/.test(res.headers.get('content-type') ?? '') ? JSON.parse(text) : text };
}

describe('success statuses', () => {
  it('OA-10 the documented success status of every route is the one its handler in app.ts answers', () => {
    const src = readFileSync(new URL('../src/app.ts', import.meta.url), 'utf8');
    const handlers = new Map<string, number>();
    for (const part of src.split(/(?=\bv1\.(?:get|post|put|patch|delete)\(\s*')/).slice(1)) {
      const [, method, path] = part.match(/^v1\.(\w+)\(\s*'([^']+)'/)!;
      const statuses = [...new Set([...part.matchAll(/[\s,](20[1-4])\s*\)/g)].map((m) => Number(m[1])))];
      expect(statuses.length, `${method} ${path}`).toBeLessThan(2);
      handlers.set(`${method!.toUpperCase()} /v1${path}`, statuses[0] ?? 200);
    }
    for (const r of REST_ROUTES) expect(`${r.method} ${r.path} ${successStatus(r)}`).toBe(`${r.method} ${r.path} ${handlers.get(`${r.method} ${r.path}`)}`);
  });
});

describe('REST requests generated from the document', () => {
  it('OA-06 every GET without path or required query parameters answers its documented success status and type', async () => {
    const plain = operations(served).filter(({ method, path, op }) => method === 'get' && !path.includes('{') && !(op.parameters ?? []).some((p: any) => p.required));
    expect(plain.length).toBeGreaterThan(20);
    for (const { path, op } of plain) {
      if (path === '/v1/openapi.json') continue;
      const r = await call(served, 'get', path);
      const success = Object.keys(op.responses).find((s) => s.startsWith('2'))!;
      expect(`${path} ${r.status}`).toBe(`${path} ${success}`);
      expect(Object.keys(op.responses[success].content), path).toContain(r.type);
    }
  });

  it('OA-07 create, read, validate and delete a project from the document; errors match the documented envelope', async () => {
    const create = served.paths['/v1/projects'].post;
    const wrapped = create.requestBody.content['application/json'].schema.anyOf[0];
    expect(wrapped.required).toEqual(['manifest']);
    const made = await call(served, 'post', '/v1/projects', { body: { manifest: { ...sample, projectId: 'oa-project' } } });
    expect(made.status).toBe(201);
    expect(Object.keys(create.responses)).toContain('201');

    for (const [method, path] of [['get', '/v1/projects/{id}'], ['get', '/v1/projects/{id}/versions'], ['get', '/v1/projects/{id}/renders'], ['post', '/v1/projects/{id}/validate']] as const) {
      const r = await call(served, method, path, { params: { id: 'oa-project' }, ...(method === 'post' ? { body: {} } : {}) });
      expect(`${method} ${path} ${r.status}`).toBe(`${method} ${path} ${Object.keys(r.op.responses).find((s) => s.startsWith('2'))}`);
    }

    const missing = await call(served, 'get', '/v1/projects/{id}', { params: { id: 'no-such-project' } });
    expect(missing.status).toBe(404);
    expect(Object.keys(missing.op.responses)).toContain('404');
    expect(Object.keys(missing.json)).toEqual(['error']);
    expect(missing.json.error).toMatchObject({ code: expect.any(String), message: expect.any(String) });
    expect(Object.keys(missing.json.error).every((k) => ['code', 'message', 'details'].includes(k))).toBe(true);

    const denied = await call(served, 'delete', '/v1/projects/{id}', { params: { id: 'oa-project' }, key: readKey });
    expect(denied.status).toBe(403);
    expect(denied.op.security[0]).toEqual({ apiKey: ['write'] });

    const gone = await call(served, 'delete', '/v1/projects/{id}', { params: { id: 'oa-project' } });
    expect(gone.status).toBe(204);
    expect(gone.op.responses['204'].content).toBeUndefined();
  });
});

describe('deprecated routes (docs/API_VERSIONING.md)', () => {
  it('OA-08 answer with Deprecation, Sunset and Link headers, also on errors; other routes do not', async () => {
    const ok = await fetch(`${server.url}/v1/me`, { headers: { authorization: `Bearer ${key}` } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('deprecation')).toBe(`@${Date.parse('2026-12-01T00:00:00Z') / 1000}`);
    expect(ok.headers.get('sunset')).toBe('Wed, 30 Jun 2027 00:00:00 GMT');
    expect(ok.headers.get('link')).toMatch(/rel="deprecation".*rel="sunset"/);
    const refused = await fetch(`${server.url}/v1/me`);
    expect(refused.status).toBe(401);
    expect(refused.headers.get('deprecation')).toBeTruthy();
    const other = await fetch(`${server.url}/v1/capabilities`, { headers: { authorization: `Bearer ${key}` } });
    expect(other.status).toBe(200);
    expect(other.headers.get('deprecation')).toBeNull();
    expect(other.headers.get('sunset')).toBeNull();
  });

  it('OA-11 a sunset sooner than the 180-day notice period, or a date that is not one, refuses to start', () => {
    const r = { method: 'GET' as const, path: '/v1/me', scope: 'read' as const, tool: 'get_me' };
    expect(() => deprecationHeaders({ ...r, deprecated: { since: '2027-01-01', sunset: '2027-03-01' } })).toThrow(/180 days/);
    expect(() => deprecationHeaders({ ...r, deprecated: { since: 'soon' } })).toThrow(/not a date/);
    expect(() => deprecationHeaders({ ...r, deprecated: { since: '2027-01-01', sunset: '2027-07-01' } })).not.toThrow();
  });

  it('OA-09 are marked deprecated in the document, with the headers on their success answer', () => {
    const op = served.paths['/v1/me'].get;
    expect(op.deprecated).toBe(true);
    expect(op['x-renderweld-sunset']).toBe('2027-06-30T00:00:00Z');
    expect(Object.keys(op.responses['200'].headers)).toEqual(['Deprecation', 'Sunset', 'Link']);
    const doc = buildOpenApi({ version: 'x' }) as any;
    expect(doc.paths['/v1/me'].get.deprecated).toBe(true); // built from the live table
  });
});
