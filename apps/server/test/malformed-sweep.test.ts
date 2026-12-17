import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry, ElevenLabsTts } from '@renderweld/core';
import { MCP_MAX_BATCH, REST_ROUTES, TOOLS, buildOpenApi, startServer, type StartedServer } from '../src/index';
import { openApiPath } from '../src/openapi';
import { fakeEngine, makeTone, tempDir } from '../../../packages/core/test/helpers';
import { testDatabase } from './serverProcess';

/**
 * The malformed-input sweep (#289): every REST route and every MCP tool gets broken input (invalid JSON, a body that
 * is not an object, the wrong content type, wrong types in every field, missing fields, huge strings, deep nesting,
 * NUL and control characters, prototype-pollution keys, negative and huge numbers, malformed cursors and ids). The
 * route table, the OpenAPI document (query parameters, body fields) and the tool list are the lists, so a new route,
 * query parameter or tool argument is swept the day it is added.
 *
 * Every answer must be below 500, an error in the one envelope `{ error: { code, message } }`, with no stack trace, file
 * path or internal error text in it; an MCP tool answers with a tool error result, never a protocol error or a crash.
 * Afterwards the server still answers, and no prototype was polluted.
 */
const { dir, cleanup } = tempDir('renderweld-malformed-');
const sample = JSON.parse(readFileSync(new URL('../../../examples/sample-reel.json', import.meta.url), 'utf8'));
let server: StartedServer;
let receiver: Server;
let owner: string;
let dropDb: () => Promise<void> = async () => undefined;
const THEME_TOKENS = { colors: { background: '#101010', surface: '#202020', text: '#ffffff', mutedText: '#bbbbbb', accent: '#22aaff', accent2: '#ffaa22' }, fontFamily: 'Arial, sans-serif' };

/** Real resources, so a probe passes the id lookup and reaches the input check. Destructive routes get their own. */
const ids: Record<string, string> = { project: 'malformed-reel', theme: 'malformed-theme', scene: 'hook', provider: 'elevenlabs', skill: 'av-sync' };

/** Text an error must never carry: stack frames, file paths, runtime error names and messages, database internals. */
const LEAK =
  /\n\s+at \S|\bat [\w.$<>[\]]+ \((?:file:|node:|\/)|\bat (?:async )?(?:file:|node:|\/)|node_modules|file:\/\/|\/(?:home|tmp|usr|var|opt|root|app)\/|[\w-]+\.(?:ts|js|mjs|cjs):\d+|\b(?:TypeError|ReferenceError|RangeError|SyntaxError|URIError|EvalError)\b|Cannot read propert|Cannot set propert|is not a function|is not defined|is not iterable|Maximum call stack|Unexpected token|in JSON at position|Unexpected end of JSON|prisma|SQLITE_|ECONNREFUSED|ENOENT|EACCES/i;

/** Why an answer is wrong, or null. `strict`: the input is unusable, so a success is wrong too. */
function verdict(status: number, text: string, strict: boolean): string | null {
  if (status >= 500) return `status ${status}`;
  if (strict && status < 400) return `accepted (${status})`;
  if (status >= 400) {
    if (LEAK.test(text) || text.includes(dir)) return `leak: ${LEAK.exec(text)?.[0] ?? dir}`;
    let e: unknown;
    try {
      e = JSON.parse(text).error;
    } catch {
      return 'error is not JSON';
    }
    const err = e as { code?: unknown; message?: unknown } | undefined;
    if (typeof err?.code !== 'string' || typeof err.message !== 'string') return 'no { error: { code, message } } envelope';
  }
  return null;
}

// ---- the broken values ----------------------------------------------------------------------------------------------
const b64 = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const DEEP = 20_000;
/** Values that are the wrong type, out of range, or hostile, for any one field: JSON text (deep values cannot be stringified). */
const BAD_VALUES: Array<[string, string]> = [
  ['number', '12345'],
  ['negative', '-1'],
  ['huge number', '1e308'],
  ['int32 overflow', '2147483648'],
  ['largest safe integer', '9007199254740991'],
  ['float', '0.5'],
  ['boolean', 'true'],
  ['null', 'null'],
  ['array', '[1,"x",null]'],
  ['object', '{"a":1}'],
  ['empty string', '""'],
  ['control characters', JSON.stringify('a\u0000b\u0001c\u001f\u007f\u2028')],
  ['huge string', JSON.stringify('x'.repeat(20_000))],
  ['proto object', '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}}}'],
  ['deep nesting', `${'{"a":'.repeat(DEEP)}1${'}'.repeat(DEEP)}`],
  ['deep arrays', `${'['.repeat(DEEP)}${']'.repeat(DEEP)}`],
];
const field = (k: string, json: string) => `{${JSON.stringify(k)}:${json}}`;
/** Path segments and id arguments: traversal, encoding tricks, NUL, pollution keys, numbers, absurd length. */
const BAD_IDS = ['..%2F..%2Fetc%2Fpasswd', '%00', '%E0%A4%A', '__proto__', 'constructor', '-1', '99999999999999999999999', '%0d%0aX-Injected:%201', 'x'.repeat(4000)];
const BAD_ID_ARGS = ['../../etc/passwd', '\u0000', 'a\u0000b', '__proto__', 'constructor', '-1', '1e309', 'x'.repeat(20_000), '\r\nX-Injected: 1', "' OR 1=1--", ''];
/** Query values: numbers out of range, NaN, pollution, NUL, malformed cursors. */
const BAD_QUERY = ['-1', '1e309', 'NaN', '99999999999999999999999', '1.5', '%00', '%E0%A4%A', '__proto__', 'x'.repeat(8000)];
const BAD_CURSORS = ['!!!', '%%%', 'A'.repeat(5000), b64('null'), b64([]), b64('{"__proto__":{"polluted":"yes"}}'), b64({ v: 1, l: 'projects', f: '', t: 'not-a-date', i: '../x' }), b64({ v: 1, l: 'projects', f: '', t: '2026-01-01T00:00:00.000Z', i: 'x', extra: 1 }), b64('x|y|z'), b64('|'), '99999', '-1'];
const INVALID_JSON = ['{', '{"a":1,}', "{'a':1}", '\u0000', '\uFEFF{"a":1}x', '{"a":1}{"b":2}', '['.repeat(5000)];
const NOT_OBJECTS = ['[]', '1', '"x"', 'null', 'true'];

// ---- REST -----------------------------------------------------------------------------------------------------------
const openapi = buildOpenApi({ version: 'sweep' }) as { paths: Record<string, Record<string, { parameters?: Array<{ name: string; in: string }>; requestBody?: { content: Record<string, { schema: any }> } }>> };
const opOf = (r: (typeof REST_ROUTES)[number]) => openapi.paths[openApiPath(r)]![r.method.toLowerCase()]!;
const queryOf = (r: (typeof REST_ROUTES)[number]) => [...new Set([...(opOf(r).parameters ?? []).filter((p) => p.in === 'query').map((p) => p.name)])];
/** Every top-level field a JSON body of the route can carry (all branches of an anyOf). */
function bodyFields(r: (typeof REST_ROUTES)[number]): string[] {
  const schema = opOf(r).requestBody?.content['application/json']?.schema;
  if (!schema) return [];
  const out = new Set<string>();
  for (const s of [schema, ...(schema.anyOf ?? []), ...(schema.oneOf ?? [])]) for (const k of Object.keys(s.properties ?? {})) out.add(k);
  return [...out];
}
const hasBody = (r: (typeof REST_ROUTES)[number]) => r.method !== 'GET' && r.method !== 'DELETE';

/** The id a path parameter stands for, by the collection before it. */
const COLLECTION: Record<string, string> = {
  themes: 'theme', 'brand-kits': 'brandKit', projects: 'project', scenes: 'scene', jobs: 'job', renders: 'render', assets: 'asset', keys: 'key',
  webhooks: 'webhook', deliveries: 'delivery', batches: 'batch', workspaces: 'workspace', providers: 'provider', skills: 'skill',
};
/** Routes that destroy or change the resource they name: probed with a throwaway resource of their own. */
const DESTRUCTIVE: Record<string, string> = {
  'DELETE /v1/themes/:id': 'theme2', 'DELETE /v1/projects/:id': 'project2', 'DELETE /v1/projects/:id/scenes/:sceneId': 'project2', 'DELETE /v1/renders/:id': 'render',
  'DELETE /v1/assets/:id': 'asset2', 'DELETE /v1/keys/:id': 'key2', 'POST /v1/keys/:id/rotate': 'key2', 'POST /v1/keys/:id/revoke': 'key2', 'PATCH /v1/keys/:id': 'key2',
  'DELETE /v1/workspaces/:id': 'workspace', 'POST /v1/workspaces/:id/restore': 'workspace', 'PATCH /v1/workspaces/:id': 'workspace', 'DELETE /v1/webhooks/:id': 'webhook2',
  'POST /v1/brand-kits/:id/archive': 'brandKit2', 'POST /v1/brand-kits/:id/restore': 'brandKit2',
};
/** Paths whose parameters are not `<collection>/:id`: each parameter's real value (legal holds name a type, then an id). */
const FIXED_PARAMS: Record<string, Record<string, () => string | undefined>> = {
  '/v1/legal-holds/:type/:id': { ':type': () => 'project', ':id': () => ids.project },
};
/** A concrete path: every parameter is a real resource, or `bad` for the parameter at index `at`. */
function pathOf(r: (typeof REST_ROUTES)[number], bad?: { at: number; value: string }): string {
  const segs = (r.display ?? r.path).split('/');
  let n = -1;
  return segs
    .map((s, i) => {
      if (!s.startsWith(':')) return s;
      n++;
      if (bad && bad.at === n) return bad.value;
      const fixed = FIXED_PARAMS[r.path]?.[s];
      if (fixed) {
        const v = fixed();
        if (!v) throw new Error(`no value for ${s} in ${r.path}`);
        return encodeURIComponent(v);
      }
      const name = COLLECTION[segs[i - 1]!];
      if (!name) throw new Error(`no resource for ${s} after "${segs[i - 1]}" in ${r.path}: add it to COLLECTION`);
      const own = DESTRUCTIVE[`${r.method} ${r.path}`];
      const id = ids[own && n === 0 ? own : name] ?? ids[name];
      if (!id) throw new Error(`no ${name} id for ${r.path}`);
      return encodeURIComponent(id);
    })
    .join('/');
}
const paramCount = (r: (typeof REST_ROUTES)[number]) => ((r.display ?? r.path).match(/\/:/g) ?? []).length;

async function send(method: string, path: string, opts: { body?: string; type?: string } = {}) {
  const res = await fetch(`${server.url}${path}`, {
    method,
    headers: { authorization: `Bearer ${owner}`, ...(opts.body !== undefined ? { 'content-type': opts.type ?? 'application/json' } : {}) },
    ...(opts.body !== undefined ? { body: opts.body } : {}),
  });
  return { status: res.status, text: await res.text() };
}

beforeAll(async () => {
  receiver = createServer((req, res) => req.resume().on('end', () => res.writeHead(200).end()));
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  const rx = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
  await makeTone(join(dir, 'tone.mp3'), 1);
  const database = await testDatabase(dir);
  dropDb = database.drop;
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    {
      registry: new PluginRegistry().registerEngine(fakeEngine('remotion')).registerEngine(fakeEngine('motion-canvas')).registerProvider(new ElevenLabsTts({})),
      env: {
        ...database.env,
        RENDERWELD_LICENCE_MODE: 'off',
        RENDERWELD_RATE_LIMIT_PER_MINUTE: '0',
        RENDERWELD_PRE_AUTH_RATE_LIMIT_PER_MINUTE: '0',
        RENDERWELD_AUTH_FAILURES_PER_MINUTE: '0',
        RENDERWELD_SECRET_KEY: 'malformed-sweep-secret-key-0123456789',
        RENDERWELD_WEBHOOKS_ALLOW_HTTP: 'true',
        RENDERWELD_WEBHOOKS_ALLOW_PRIVATE_NETWORKS: 'true',
      },
      quiet: true,
    }
  );
  owner = (await server.service.keys.create('sweep-owner', ['owner'])).key;
  const ok = async (method: string, path: string, body: unknown, status: number) => {
    const r = await send(method, path, { body: JSON.stringify(body) });
    expect(r.status, `${method} ${path}: ${r.text.slice(0, 200)}`).toBe(status);
    return JSON.parse(r.text);
  };
  await ok('POST', '/v1/projects', { manifest: { ...sample, projectId: ids.project } }, 201);
  await ok('POST', '/v1/projects', { manifest: { ...sample, projectId: 'malformed-reel-2' } }, 201);
  ids.project2 = 'malformed-reel-2';
  await ok('POST', '/v1/themes', { id: ids.theme, name: 'Sweep', tokens: THEME_TOKENS }, 201);
  await ok('POST', '/v1/themes', { id: 'malformed-theme-2', name: 'Sweep 2', tokens: THEME_TOKENS }, 201);
  ids.theme2 = 'malformed-theme-2';
  ids.brandKit = (await ok('POST', '/v1/brand-kits', { name: 'sweep kit' }, 201)).brandKit.id;
  ids.brandKit2 = (await ok('POST', '/v1/brand-kits', { name: 'sweep kit 2' }, 201)).brandKit.id;
  for (const k of ['asset', 'asset2']) {
    const form = new FormData();
    form.set('file', new Blob([readFileSync(join(dir, 'tone.mp3'))], { type: 'audio/mpeg' }), 'tone.mp3');
    const up = await fetch(`${server.url}/v1/assets`, { method: 'POST', headers: { authorization: `Bearer ${owner}` }, body: form });
    expect(up.status).toBe(201);
    ids[k] = (await up.json()).asset.id;
  }
  ids.webhook = (await ok('POST', '/v1/webhooks', { name: 'sweep', url: `${rx}/a`, events: ['job.*'] }, 201)).webhook.id;
  ids.webhook2 = (await ok('POST', '/v1/webhooks', { name: 'sweep 2', url: `${rx}/b`, events: ['job.*'] }, 201)).webhook.id;
  const t = await ok('POST', `/v1/webhooks/${ids.webhook}/test`, { waitSeconds: 5 }, 202);
  ids.delivery = t.id ?? t.delivery?.id;
  ids.key = (await ok('POST', '/v1/keys', { name: 'sweep-target', scopes: ['read'] }, 201)).record.id;
  ids.key2 = (await ok('POST', '/v1/keys', { name: 'sweep-target-2', scopes: ['read'] }, 201)).record.id;
  ids.workspace = (await ok('POST', '/v1/workspaces', { id: 'sweep-ws', name: 'sweep ws' }, 201)).workspace?.id ?? 'sweep-ws';
  const render = await ok('POST', `/v1/projects/${ids.project}/renders`, {}, 202);
  ids.job = render.job.id;
  const done = await ok('GET', `/v1/jobs/${ids.job}?wait=45`, undefined, 200);
  expect(done.status).toBe('succeeded');
  ids.render = done.result.renderId;
  ids.batch = 'bat_sweep';
  await server.service.repos.batches.insert({ id: ids.batch, projectId: ids.project!, projectVersion: 1, status: 'completed', rows: 1, jobIds: [ids.job!], source: { kind: 'inline' }, options: {}, createdAt: new Date().toISOString(), finishedAt: new Date().toISOString() });
}, 120_000);

afterAll(async () => {
  await server?.close();
  receiver?.closeAllConnections();
  await new Promise((r) => receiver?.close(r));
  await dropDb();
  cleanup();
});

/** Everything the server must still do after the sweep. */
async function healthy() {
  expect((await fetch(`${server.url}/healthz`)).status).toBe(200);
  const me = await send('GET', '/v1/me');
  expect(me.status, me.text).toBe(200);
  const p = await send('GET', `/v1/projects/${ids.project}`);
  expect(p.status, p.text).toBe(200);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
}

describe('malformed-input sweep over the route table and the tool list (#289)', () => {
  it('SWEEP-01 every REST route: malformed path ids, query values and cursors answer 4xx in the envelope, never 5xx or a leak', async () => {
    const wrong: string[] = [];
    let sent = 0;
    for (const r of REST_ROUTES) {
      const probe = async (path: string, label: string, opts: { body?: string; type?: string } = {}, strict = false) => {
        const res = await send(r.method, path, hasBody(r) && opts.body === undefined ? { body: '{}' } : opts);
        sent++;
        const v = verdict(res.status, res.text, strict);
        if (v) wrong.push(`${r.method} ${r.path} [${label}] ${v}: ${res.text.slice(0, 160)}`);
      };
      for (let at = 0; at < paramCount(r); at++) for (const value of BAD_IDS) await probe(pathOf(r, { at, value }), `id ${value.slice(0, 24)}`);
      const base = pathOf(r);
      for (const q of queryOf(r)) {
        for (const value of [...BAD_QUERY, ...(q === 'cursor' ? BAD_CURSORS : [])]) await probe(`${base}?${q}=${value}`, `?${q}=${value.slice(0, 24)}`);
        await probe(`${base}?${q}=1&${q}=2&${q}[]=3`, `?${q} repeated`);
      }
      await probe(`${base}?__proto__[polluted]=yes&constructor[prototype][polluted]=yes&__proto__=x`, 'query pollution');
    }
    console.log(`[malformed] REST paths and queries: ${REST_ROUTES.length} routes, ${sent} requests`);
    expect(wrong).toEqual([]);
    await healthy();
  }, 600_000);

  it('SWEEP-02 every REST route with a body: invalid JSON, non-objects, wrong content types, wrong field types, pollution and deep nesting', async () => {
    const wrong: string[] = [];
    let sent = 0;
    for (const r of REST_ROUTES.filter(hasBody)) {
      const path = pathOf(r);
      const probe = async (label: string, body: string, opts: { type?: string; strict?: boolean } = {}) => {
        const res = await send(r.method, path, { body, type: opts.type ?? 'application/json' });
        sent++;
        const v = verdict(res.status, res.text, opts.strict ?? false);
        if (v) wrong.push(`${r.method} ${r.path} [${label}] ${v}: ${res.text.slice(0, 160)}`);
      };
      const takesBody = Boolean(opOf(r).requestBody);
      for (const b of INVALID_JSON) await probe(`invalid JSON ${JSON.stringify(b.slice(0, 16))}`, b, { strict: takesBody });
      for (const b of NOT_OBJECTS) await probe(`not an object ${b}`, b, { strict: takesBody });
      for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) await probe(`content-type ${type}`, type.startsWith('application/x-www') ? 'a=1&b=2' : '<a>1</a>', { type });
      await probe('pollution', '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}},"prototype":{"polluted":"yes"}}');
      for (const f of bodyFields(r)) for (const [label, value] of BAD_VALUES) await probe(`${f}: ${label}`, field(f, value));
    }
    console.log(`[malformed] REST bodies: ${REST_ROUTES.filter(hasBody).length} routes, ${sent} requests`);
    expect(wrong).toEqual([]);
    await healthy();
  }, 600_000);

  it('SWEEP-03 every MCP tool: wrong types, hostile ids and cursors give a tool error result, never a protocol error, a crash or a leak', async () => {
    const rpc = async (body: string) => {
      const res = await fetch(`${server.url}/mcp`, {
        method: 'POST',
        headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', authorization: `Bearer ${owner}` },
        body,
      });
      return { status: res.status, text: await res.text() };
    };
    const wrong: string[] = [];
    let sent = 0;
    /** Calls go out as JSON-RPC batches of MCP_MAX_BATCH (one MCP server per HTTP request, so this is much faster). */
    let pending: Array<{ name: string; args: string; label: string }> = [];
    const flush = async () => {
      const batch = pending;
      pending = [];
      if (!batch.length) return;
      const r = await rpc(`[${batch.map((c, i) => `{"jsonrpc":"2.0","id":${i},"method":"tools/call","params":{"name":${JSON.stringify(c.name)},"arguments":${c.args}}}`).join(',')}]`);
      sent += batch.length;
      let answers: Array<{ id: number; result?: { isError?: boolean; content?: Array<{ text?: string }> }; error?: unknown }> = [];
      try {
        // A batch of one comes back as a single message (the SDK unwraps it), so the last, short batch may be an object.
        answers = r.status === 200 ? [JSON.parse(r.text)].flat() : [];
      } catch {
        answers = [];
      }
      batch.forEach((c, i) => {
        const msg = answers.find((a) => a.id === i);
        let why: string | null = r.status !== 200 ? `HTTP ${r.status}` : !msg ? 'no answer' : msg.error || !msg.result ? 'protocol error' : null;
        if (!why && msg!.result!.isError) {
          const t = msg!.result!.content?.[0]?.text ?? '';
          if (LEAK.test(t) || t.includes(dir)) why = `leak: ${LEAK.exec(t)?.[0] ?? dir}`;
          else if (t.trim().startsWith('{') && JSON.parse(t).error?.code === 'internal') why = 'internal error';
        }
        if (why) wrong.push(`${c.name} [${c.label}] ${why}: ${JSON.stringify(msg ?? r.text).slice(0, 200)}`);
      });
    };
    /** `args`: the arguments object as JSON text. */
    const call = async (name: string, args: string, label: string) => {
      pending.push({ name, args, label });
      if (pending.length >= MCP_MAX_BATCH) await flush();
    };
    for (const t of TOOLS) {
      const shape = t.input as Record<string, { isOptional?: () => boolean }>;
      await call(t.name, '{}', 'no arguments');
      await call(t.name, '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}}}', 'pollution');
      for (const k of Object.keys(shape)) {
        for (const [label, value] of BAD_VALUES) await call(t.name, field(k, value), `${k}: ${label}`);
        if (/Id$|^id$|^name$|^cursor$/.test(k)) for (const v of [...BAD_ID_ARGS, ...(k === 'cursor' ? BAD_CURSORS : [])]) await call(t.name, field(k, JSON.stringify(v)), `${k}: ${JSON.stringify(v.slice(0, 24))}`);
      }
    }
    await flush();
    // Requests the tools never see: they must get a JSON-RPC error, not a crash.
    for (const raw of ['{', '[]', '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_me","arguments":[1]}}', '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"no_such_tool","arguments":{}}}']) {
      const r = await rpc(raw);
      sent++;
      if (r.status >= 500 || LEAK.test(r.text)) wrong.push(`raw ${raw.slice(0, 40)} -> ${r.status} ${r.text.slice(0, 200)}`);
    }
    console.log(`[malformed] MCP: ${TOOLS.length} tools, ${sent} calls`);
    expect(wrong).toEqual([]);
    await healthy();
  }, 600_000);

  it('SWEEP-04 the bugs the sweep and the property tests found stay fixed', async () => {
    const err = (r: { status: number; text: string }) => ({ status: r.status, code: JSON.parse(r.text).error?.code as string });
    // A query number too large for the database, or Infinity, reached the repositories (500).
    for (const q of ['version=99999999999999999999999', 'version=1e309', 'version=0']) expect(err(await send('GET', `/v1/projects/${ids.project}?${q}`)), q).toEqual({ status: 400, code: 'bad_request' });
    for (const q of ['tail=1e309', 'tail=99999999999999999999999', 'tail=-1']) expect(err(await send('GET', `/v1/jobs/${ids.job}/logs?${q}`)), q).toEqual({ status: 400, code: 'bad_request' });
    expect((await send('GET', `/v1/jobs/${ids.job}/logs?tail=2`)).status).toBe(200);
    // A body nested 20 000 levels deep overflowed the stack behind the parser (500).
    const deep = `${'['.repeat(DEEP)}${']'.repeat(DEEP)}`;
    for (const [method, path, json] of [['POST', '/v1/keys', `{"name":"k","scopes":["read"],"expiresInDays":${deep}}`], ['PATCH', `/v1/brand-kits/${ids.brandKit}`, `{"rules":${deep}}`]] as const) {
      const r = await send(method, path, { body: json });
      expect(err(r), `${method} ${path}`).toEqual({ status: 400, code: 'bad_request' });
      expect(JSON.parse(r.text).error.details).toEqual({ maxDepth: 64 });
    }
    // A v0.1 manifest with a frame rate the schema refuses made parseProject throw (500), not report output.fps.
    const v01 = await send('POST', '/v1/projects', { body: JSON.stringify({ manifest: { ...sample, projectId: 'fps-probe', output: { ...sample.output, fps: 'x'.repeat(21) } } }) });
    expect(v01.status).toBe(422);
    expect(v01.text).toContain('output.fps');
    // A merge patch's "__proto__" replaced the result's prototype, so its fields were inherited past the strict schema.
    const kit = JSON.parse((await send('GET', `/v1/brand-kits/${ids.brandKit}`)).text);
    const proto = await send('PATCH', `/v1/brand-kits/${ids.brandKit}`, { body: '{"__proto__":{"name":"renamed through the prototype"}}' });
    expect(proto.status).toBeGreaterThanOrEqual(400);
    expect(proto.status).toBeLessThan(500);
    expect(JSON.parse((await send('GET', `/v1/brand-kits/${ids.brandKit}`)).text).name).toBe(kit.name);
    // A NUL in an id, a filter or a body string failed in PostgreSQL (22021, a 500); SQLite and MySQL stored it.
    for (const path of [`/v1/jobs/%00`, `/v1/keys/a%00b`, `/v1/audit?actorId=a%00b`, `/v1/webhooks/${ids.webhook}/deliveries?cursor=%00`]) expect(err(await send('GET', path)), path).toEqual({ status: 400, code: 'bad_request' });
    for (const json of [`{"name":${JSON.stringify('a\u0000b')},"scopes":["read"]}`, `{${JSON.stringify('n\u0000')}:1,"name":"k","scopes":["read"]}`]) expect(err(await send('POST', '/v1/keys', { body: json })), json).toEqual({ status: 400, code: 'bad_request' });
    // MCP: deep arguments are a bad_request tool error, and an unexpected error's text never reaches the caller.
    const tool = async (name: string, args: string) => {
      const res = await fetch(`${server.url}/mcp`, {
        method: 'POST',
        headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', authorization: `Bearer ${owner}` },
        body: `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"${name}","arguments":${args}}}`,
      });
      const r = JSON.parse(await res.text()).result as { isError?: boolean; content: Array<{ text: string }> };
      return { isError: r.isError, error: JSON.parse(r.content[0]!.text).error as { code: string; message: string } };
    };
    expect(await tool('update_config', `{"settings":${`${'{"a":'.repeat(DEEP)}1${'}'.repeat(DEEP)}`}}`)).toMatchObject({ isError: true, error: { code: 'bad_request' } });
    expect(await tool('get_job', `{"jobId":${JSON.stringify('\u0000')}}`)).toMatchObject({ isError: true, error: { code: 'bad_request' } });
    // Prisma folds concurrent findUnique calls into one query, so one NUL id in a JSON-RPC batch failed its neighbours too.
    const batch = await fetch(`${server.url}/mcp`, {
      method: 'POST',
      headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', authorization: `Bearer ${owner}` },
      body: JSON.stringify([
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_workspace', arguments: { workspaceId: 'a\u0000b', name: 'x' } } },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'update_workspace', arguments: { workspaceId: 'no-such-workspace', name: 'x' } } },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_key', arguments: { keyId: ids.key } } },
      ]),
    });
    const answers = (JSON.parse(await batch.text()) as Array<{ id: number; result: { isError?: boolean; content: Array<{ text: string }> } }>).sort((a, b) => a.id - b.id);
    expect(answers.map((a) => (a.result.isError ? JSON.parse(a.result.content[0]!.text).error.code : 'ok'))).toEqual(['bad_request', 'not_found', 'ok']);
    const getMe = server.service.getMe.bind(server.service);
    server.service.getMe = async () => {
      throw new TypeError(`Cannot read properties of undefined (reading 'x') at ${dir}/secret.ts:1:2`);
    };
    try {
      const r = await tool('get_me', '{}');
      expect(r.error.code).toBe('internal');
      expect(r.error.message).toMatch(/^internal server error \(request [^)]+\)$/);
    } finally {
      server.service.getMe = getMe;
    }
    await healthy();
  });
});
