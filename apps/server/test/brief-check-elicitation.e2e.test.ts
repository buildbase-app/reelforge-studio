import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ElicitRequestSchema, type ElicitRequestFormParams, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginRegistry } from '@renderweld/core';
import { BUILT_IN_SKILLS, WORKFLOW_GUIDE, startServer, type StartedServer } from '../src/index';
import { declaresElicitation, elicitNegotiation, newSessionId, onlyResponses } from '../src/elicitation';
import { fakeEngine, tempDir } from '../../../packages/core/test/helpers';

/**
 * brief_check asks the person through MCP elicitation (#297): a client that declares form elicitation gets the open
 * questions as one form during the call (on this stateless server: an SSE answer, the client's reply routed back by
 * its session id) and the answers are saved in the brief; declining saves nothing; a client without elicitation, or
 * ask: false, gets the questions back to ask itself, exactly as over REST; a key without write is not asked.
 */
const { dir, cleanup } = tempDir('renderweld-brief-elicit-');
let server: StartedServer;
let writer = '';
let reader = '';
const clients: Client[] = [];

beforeAll(async () => {
  server = await startServer(
    { dataDir: join(dir, 'data'), port: 0, host: '127.0.0.1' },
    { registry: new PluginRegistry().registerEngine(fakeEngine('html')), env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_RATE_LIMIT_PER_MINUTE: '0', RENDERWELD_PRE_AUTH_RATE_LIMIT_PER_MINUTE: '0' }, quiet: true }
  );
  writer = (await server.service.keys.create('writer', ['read', 'write', 'render'])).key;
  reader = (await server.service.keys.create('reader', ['read'])).key;
  await server.service.createProject({
    schemaVersion: '0.2',
    projectId: 'wide',
    title: 'Wide',
    brief: { goal: 'Explain the new dashboard' },
    output: { width: 1920, height: 1080, fps: 30, format: 'mp4' },
    scenes: [{ id: 's', engine: 'html', template: 'html-title', durationSeconds: 3, props: { headline: 'Hello' } }],
  });
}, 60_000);
afterAll(async () => {
  for (const c of clients) await c.close().catch(() => undefined);
  await server?.close();
  cleanup();
});

/** A client; with `answer` it declares form elicitation and answers each form with it (and records what it was asked). */
async function connect(key: string, answer?: (p: ElicitRequestFormParams) => ElicitResult) {
  const forms: ElicitRequestFormParams[] = [];
  const c = new Client({ name: 'brief-elicit-e2e', version: '0.0.0' }, answer ? { capabilities: { elicitation: { form: {} } } } : {});
  if (answer) {
    c.setRequestHandler(ElicitRequestSchema, async (req) => {
      forms.push(req.params as ElicitRequestFormParams);
      return answer(req.params as ElicitRequestFormParams);
    });
  }
  const transport = new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } });
  await c.connect(transport);
  clients.push(c);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await c.callTool({ name, arguments: args });
    return JSON.parse((r.content as Array<{ type: string; text: string }>).find((x) => x.type === 'text')!.text);
  };
  return { call, forms, sessionId: transport.sessionId };
}
const stored = async () => (await server.service.getProject('wide')).manifest;

describe('brief_check with MCP elicitation (#297)', () => {
  it('ELI-01 a client without elicitation gets the questions, as over REST; nothing is asked or saved', async () => {
    const plain = await connect(writer);
    expect(plain.sessionId).toBeUndefined();
    const r = await plain.call('brief_check', { projectId: 'wide' });
    expect(r.elicitation).toBeUndefined();
    expect(r).toMatchObject({ version: 1, complete: false });
    expect(r.questions.map((q: { id: string }) => q.id).slice(0, 4)).toEqual(['platform', 'size', 'audience', 'length']);
    const viaRest = await fetch(`${server.url}/v1/projects/wide/brief-check`, { method: 'POST', headers: { authorization: `Bearer ${writer}` } });
    expect(r).toEqual(await viaRest.json());
  });

  it('ELI-02 a client that declares elicitation is asked in one form, and the answers are saved in the brief', async () => {
    const asking = await connect(writer, () => ({ action: 'accept', content: { platform: 'youtube', audience: 'support agents', length: 3, captions: 'burned', language: '' } }));
    expect(asking.sessionId).toMatch(/^rw1\.el\.[0-9a-f]{32}$/);
    const r = await asking.call('brief_check', { projectId: 'wide' });
    expect(asking.forms).toHaveLength(1);
    const form = asking.forms[0]!;
    const fields = Object.keys(form.requestedSchema.properties);
    expect(fields).toEqual(['platform', 'size', 'audience', 'length', 'cta', 'style', 'brand', 'captions']);
    expect(form.requestedSchema.properties.size).toMatchObject({ type: 'string', default: '1920x1080' });
    expect(form.requestedSchema.properties.length).toMatchObject({ type: 'number', default: 3 });
    expect(form.requestedSchema.properties.captions).toMatchObject({ type: 'string', oneOf: expect.arrayContaining([{ const: 'burned', title: 'burned' }]) });
    expect(r.elicitation).toEqual({ asked: fields, action: 'accept', recorded: ['platform', 'audience', 'length', 'captions'] });
    // Burned captions now need a language: the one question it opened.
    expect(r).toMatchObject({ version: 2, complete: false, required: ['language'] });
    const m = await stored();
    expect(m.brief).toMatchObject({ platform: 'youtube', audience: 'support agents', targetSeconds: 3, answered: { platform: 'youtube', audience: 'support agents', length: '3', captions: 'burned' } });
    expect(m.captions.mode).toBe('burned');

    // Asked again: the answered questions are not in the next form; ask: false only returns them.
    const again = await asking.call('brief_check', { projectId: 'wide' });
    expect(Object.keys(asking.forms[1]!.requestedSchema.properties)).not.toContain('platform');
    expect(again.elicitation.recorded).toEqual([]);
    const quiet = await asking.call('brief_check', { projectId: 'wide', ask: false });
    expect(quiet.elicitation).toBeUndefined();
    expect(asking.forms).toHaveLength(2);
  });

  it('ELI-03 declined, cancelled or refused (a NUL in an answer): nothing is saved', async () => {
    const before = (await server.service.getProject('wide')).meta.version;
    for (const action of ['decline', 'cancel'] as const) {
      const c = await connect(writer, () => ({ action }));
      const r = await c.call('brief_check', { projectId: 'wide' });
      expect(r.elicitation).toMatchObject({ action, recorded: [] });
      expect(r.questions.length).toBeGreaterThan(0);
    }
    // An answer with a NUL character is refused as a request body would be (#289), and nothing is saved.
    const nul = await connect(writer, () => ({ action: 'accept', content: { cta: 'Book\u0000now' } }));
    expect(await nul.call('brief_check', { projectId: 'wide' })).toMatchObject({ error: { code: 'bad_request', message: expect.stringContaining('NUL') } });
    expect((await server.service.getProject('wide')).meta.version).toBe(before);
  });

  it('ELI-04 a key that cannot record answers is not asked; a draft is asked and comes back with the answers merged', async () => {
    const ro = await connect(reader, () => ({ action: 'accept', content: { cta: 'none' } }));
    const r = await ro.call('brief_check', { projectId: 'wide' });
    expect(r.elicitation).toMatchObject({ action: 'skipped', asked: [] });
    expect(ro.forms).toHaveLength(0);
    const draft = await ro.call('brief_check', { manifest: { brief: { platform: 'tiktok' } } });
    expect(ro.forms).toHaveLength(1);
    expect(draft).toMatchObject({ recorded: ['cta'], manifest: { brief: { platform: 'tiktok', answered: { cta: 'none' } } }, elicitation: { action: 'accept', recorded: ['cta'] } });
  });

  it('ELI-06 agents are told to call brief_check and ask before designing, and that no size is a default', async () => {
    const c = new Client({ name: 'brief-guidance', version: '0.0.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${reader}` } } }));
    clients.push(c);
    const prompt = async (name: string, args: Record<string, string>) => ((await c.getPrompt({ name, arguments: args })).messages[0]!.content as { text: string }).text;
    const plan = await prompt('plan_reel', { brief: 'Launch of a coffee app' });
    const texts = {
      instructions: c.getInstructions() ?? '',
      guide: WORKFLOW_GUIDE,
      brief_intake: await prompt('brief_intake', { request: 'a reel for our bakery' }),
      make_reel: await prompt('make_reel', { topic: 'a bakery opening' }),
      plan_reel: plan,
      'video-brief': BUILT_IN_SKILLS.find((s) => s.name === 'video-brief')!.body,
    };
    for (const [name, text] of Object.entries(texts)) {
      expect(text, name).toContain('brief_check');
      expect(text, name).not.toMatch(/vertical 1080x1920 (?:by default|unless|if they did not say)/);
    }
    expect(texts.guide).toMatch(/elicitation/);
    expect(plan).toContain('Platform: not given: ask');
    expect(plan).toContain('Target length: not given: ask');
  });

  it('ELI-07 one call per session waits for the person; a second call of the same session answers without asking', async () => {
    let open: (r: ElicitResult) => void = () => undefined;
    const c = await connect(writer, () => ({ action: 'cancel' }));
    // Replace the answer with one that waits until the second call is done.
    const waiting = new Promise<ElicitResult>((resolve) => (open = resolve));
    const client = clients[clients.length - 1]!;
    client.setRequestHandler(ElicitRequestSchema, async () => waiting);
    const first = c.call('brief_check', { projectId: 'wide' });
    await new Promise((r) => setTimeout(r, 300));
    const second = await c.call('brief_check', { projectId: 'wide' });
    expect(second.elicitation).toBeUndefined();
    expect(second.questions.length).toBeGreaterThan(0);
    open({ action: 'decline' });
    expect((await first).elicitation).toMatchObject({ action: 'decline' });
  });

  it('ELI-05 negotiation helpers: what declares elicitation, the session ids, and which POST is an answer', () => {
    expect(declaresElicitation({ elicitation: {} })).toBe(true);
    expect(declaresElicitation({ elicitation: { form: {} } })).toBe(true);
    expect(declaresElicitation({ elicitation: { url: {} } })).toBe(false);
    expect(declaresElicitation({})).toBe(false);
    const init = { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: { elicitation: {} }, clientInfo: { name: 'x', version: '1' } } };
    expect(elicitNegotiation(new Headers(), init)).toEqual({ elicit: true, mint: true });
    expect(elicitNegotiation(new Headers({ 'mcp-session-id': newSessionId(true, true) }), {})).toEqual({ elicit: true, mint: false });
    expect(elicitNegotiation(new Headers({ 'mcp-session-id': newSessionId(true, false) }), {})).toEqual({ elicit: false, mint: false });
    expect(newSessionId(true, true)).toMatch(/^rwui1\.el\./);
    expect(onlyResponses({ jsonrpc: '2.0', id: 3, result: { action: 'cancel' } })).toBe(true);
    expect(onlyResponses([{ jsonrpc: '2.0', id: 3, result: {} }, { jsonrpc: '2.0', id: 4, method: 'ping' }])).toBe(false);
  });
});
