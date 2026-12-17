import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ElevenLabsTts, PluginRegistry, SETTINGS, runInWorkspace, type WorkspaceRouter } from '@renderweld/core';
import { startServer, type StartedServer } from '../src/index';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';
import { testDatabase } from './serverProcess';

/**
 * Configuration export and import over REST and MCP (#290): owner only, audited, never a secret in the document,
 * a dry run by default, all or nothing when applied, and nothing of another workspace in it.
 */
const { dir, cleanup } = tempDir('renderweld-config-export-');
let server: StartedServer;
let dropDb: () => Promise<void> = async () => undefined;
const SECRET_KEY = 'config-export-secret-key-0123456789abcdef';
const B = 'beta';
const keys = { owner: '', admin: '', write: '', read: '', betaAdmin: '' };

const rest = async (key: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${server.url}${path}`, { method, headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text();
  return { status: r.status, text, json: text ? JSON.parse(text) : {} };
};
const mcp = async (key: string, name: string, args: Record<string, unknown>) => {
  const r = await fetch(`${server.url}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const raw = await r.text();
  const result = (JSON.parse(raw.startsWith('event:') ? raw.split('data: ')[1]! : raw) as { result: { content: Array<{ text: string }>; isError?: boolean } }).result;
  return { isError: Boolean(result.isError), text: result.content[0]!.text, json: JSON.parse(result.content[0]!.text) };
};
const runtimeValue = async (key: string) => ((await rest(keys.owner, 'GET', `/v1/config?prefix=${key}`)).json.settings as Array<{ key: string; value: unknown; source: string }>).find((s) => s.key === key)!;

beforeAll(async () => {
  const database = await testDatabase(dir);
  dropDb = database.drop;
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    {
      registry: (providerEnv) => new PluginRegistry().registerEngine(fakeEngine('remotion')).registerProvider(new ElevenLabsTts(providerEnv, 'http://127.0.0.1:9')),
      env: { ...database.env, RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_PRE_AUTH_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_SECRET_KEY: SECRET_KEY },
      quiet: true,
    }
  );
  const repos = server.service.repos as WorkspaceRouter;
  await repos.workspaces.create({ id: B, name: B, status: 'active', createdAt: new Date().toISOString() });
  repos.invalidateWorkspaces();
  keys.owner = (await server.service.keys.create('owner', ['admin', 'owner'])).key;
  keys.admin = (await server.service.keys.create('admin', ['admin', 'read', 'write', 'render'])).key;
  keys.write = (await server.service.keys.create('writer', ['read', 'write', 'render'])).key;
  keys.read = (await server.service.keys.create('reader', ['read'])).key;
  keys.betaAdmin = (await runInWorkspace(B, () => server.service.keys.create('beta-admin', ['admin']))).key;
}, 60_000);
afterAll(async () => {
  await server?.close();
  await dropDb();
  cleanup();
});

describe('configuration export and import (#290)', () => {
  it('CFG-EXP-10 only the owner scope: admin, write and read keys and another workspace\'s admin get 403 over REST and MCP', async () => {
    const doc = (await rest(keys.owner, 'GET', '/v1/config/export')).json;
    for (const [who, key] of [['admin', keys.admin], ['write', keys.write], ['read', keys.read], ['beta admin', keys.betaAdmin]] as const) {
      const ex = await rest(key, 'GET', '/v1/config/export');
      const im = await rest(key, 'POST', '/v1/config/import', { config: doc, dryRun: false });
      expect([who, ex.status, ex.json.error?.code]).toEqual([who, 403, 'forbidden']);
      expect([who, im.status, im.json.error?.code]).toEqual([who, 403, 'forbidden']);
      const mex = await mcp(key, 'export_config', {});
      const mim = await mcp(key, 'import_config', { config: doc, dryRun: false });
      expect([who, mex.isError, mex.json.error?.code]).toEqual([who, true, 'forbidden']);
      expect([who, mim.isError, mim.json.error?.code]).toEqual([who, true, 'forbidden']);
    }
  });

  it('CFG-EXP-11 no secret in an export: runtime secrets, provider keys, a workspace\'s own provider key and webhook secrets stay out', async () => {
    const canaries: string[] = [SECRET_KEY];
    const runtimeSecrets = SETTINGS.filter((d) => d.secret && d.scope === 'runtime');
    const patch: Record<string, string> = {};
    runtimeSecrets.forEach((d, i) => {
      const mark = `srvcanary${i}k2m4n6p8r0t2v4x6z8`;
      const v = [`${mark}${mark}`, `x-k=${mark}`, JSON.stringify({ type: 'service_account', private_key: mark, client_email: `${mark}@x.iam.gserviceaccount.com` })].find((c) => d.schema.safeParse(c).success)!;
      patch[d.key] = v;
      canaries.push(mark);
    });
    expect((await rest(keys.owner, 'PATCH', '/v1/config', patch)).status).toBe(200);
    const hook = await rest(keys.owner, 'POST', '/v1/webhooks', { name: 'export probe', url: 'https://example.com/hook', events: ['job.*'] });
    expect(hook.status).toBe(201);
    canaries.push(hook.json.secret);
    expect((await rest(keys.betaAdmin, 'PUT', '/v1/providers/elevenlabs/workspace-config', { values: { ELEVENLABS_API_KEY: 'betacanary-0123456789abcdef' } })).status).toBeLessThan(300);
    canaries.push('betacanary');

    const viaRest = await rest(keys.owner, 'GET', '/v1/config/export');
    const viaMcp = await mcp(keys.owner, 'export_config', {});
    expect(viaRest.status).toBe(200);
    expect(viaMcp.isError).toBe(false);
    for (const text of [viaRest.text, viaMcp.text]) for (const c of canaries) expect(text).not.toContain(c);
    expect(viaRest.json.secretsOmitted.sort()).toEqual(runtimeSecrets.map((d) => d.key).sort());
    expect(viaRest.json).toMatchObject({ kind: 'renderweld-config', schemaVersion: 1, serverVersion: server.service.serverVersion });
    expect(Object.keys(viaRest.json.settings).some((k) => SETTINGS.find((d) => d.key === k)?.secret)).toBe(false);
    // Importing the document back never touches a secret: they are not in it.
    const back = await rest(keys.owner, 'POST', '/v1/config/import', { config: viaRest.json, dryRun: false });
    expect(back.status).toBe(200);
    expect(back.json.refused).toEqual([]);
    expect((await runtimeValue(runtimeSecrets[0]!.key)).value).toBe('set');
    expect((await rest(keys.owner, 'PATCH', '/v1/config', Object.fromEntries(Object.keys(patch).map((k) => [k, null])))).status).toBe(200);
  });

  it('CFG-EXP-12 the import is a dry run by default and answers the diff over REST and MCP; applying is audited', async () => {
    expect((await rest(keys.owner, 'PATCH', '/v1/config', { 'limits.renderConcurrency': 2, 'logging.level': 'warn' })).status).toBe(200);
    const doc = (await rest(keys.owner, 'GET', '/v1/config/export')).json;
    const config = { ...doc, settings: { ...doc.settings, 'logging.level': 'error', 'limits.maxJsonBytes': 2_000_000 } };
    for (const dry of [await rest(keys.owner, 'POST', '/v1/config/import', { config }), (await mcp(keys.owner, 'import_config', { config }))]) {
      expect(dry.json).toMatchObject({
        dryRun: true,
        applied: false,
        added: [{ key: 'limits.maxJsonBytes', to: 2_000_000 }],
        changed: [{ key: 'logging.level', from: 'warn', to: 'error' }],
        unchanged: [{ key: 'limits.renderConcurrency', value: 2 }],
        refused: [],
      });
    }
    expect((await runtimeValue('logging.level')).value).toBe('warn');
    expect((await runtimeValue('limits.maxJsonBytes')).source).not.toBe('runtime');

    // The bare document with ?dryRun=false applies, as curl --data @config.json would send it.
    const applied = await rest(keys.owner, 'POST', '/v1/config/import?dryRun=false', config);
    expect(applied.status).toBe(200);
    expect(applied.json).toMatchObject({ dryRun: false, applied: true });
    expect((await runtimeValue('logging.level')).value).toBe('error');
    expect((await runtimeValue('limits.maxJsonBytes'))).toMatchObject({ value: 2_000_000, source: 'runtime' });

    const audit = await server.service.repos.audit.list({ limit: 50 });
    const imports = audit.filter((e) => e.action === 'config.import');
    const done = imports.find((e) => (e.data as any)?.dryRun === false)!;
    expect((done.data as any).changes).toEqual([
      { key: 'logging.level', from: 'warn', to: 'error' },
      { key: 'limits.maxJsonBytes', from: expect.any(Number), to: 2_000_000 },
    ]);
    expect(imports.filter((e) => (e.data as any)?.dryRun === true).length).toBeGreaterThanOrEqual(2);
    expect(audit.some((e) => e.action === 'config.export' && e.result === 'success')).toBe(true);
    // Refused calls are audited as denied; nothing of this lands in another workspace's trail.
    expect(audit.some((e) => e.action === 'config.import' && e.result === 'denied')).toBe(true);
    const beta = await runInWorkspace(B, () => server.service.repos.audit.list({ limit: 200 }));
    expect(beta.filter((e) => e.action.startsWith('config.') && e.result === 'success')).toEqual([]);
    expect(beta.filter((e) => e.action.startsWith('config.')).every((e) => e.result === 'denied' && e.actorName === 'beta-admin')).toBe(true);
  });

  it('CFG-EXP-13 one refused key and nothing is applied (REST and MCP), with every refusal and its reason', async () => {
    const doc = (await rest(keys.owner, 'GET', '/v1/config/export')).json;
    const before = (await rest(keys.owner, 'GET', '/v1/config/export')).json.settings;
    const config = { ...doc, settings: { ...doc.settings, 'limits.renderConcurrency': 5, 'server.port': 9999, 'providers.elevenlabs.apiKey': 'x' } };
    const r = await rest(keys.owner, 'POST', '/v1/config/import', { config, dryRun: false });
    expect(r.status).toBe(422);
    expect(r.json.error.code).toBe('config_import_refused');
    expect(r.json.error.details.refused.map((x: { key: string; code: string }) => `${x.key}:${x.code}`).sort()).toEqual(['providers.elevenlabs.apiKey:secret_not_imported', 'server.port:startup_only']);
    expect(r.json.error.message).toContain('RENDERWELD_PORT');
    const m = await mcp(keys.owner, 'import_config', { config, dryRun: false });
    expect(m.isError).toBe(true);
    expect(m.json.error.code).toBe('config_import_refused');
    expect((await rest(keys.owner, 'GET', '/v1/config/export')).json.settings).toEqual(before);
    expect((await runtimeValue('limits.renderConcurrency')).value).toBe(2);
  });
});
