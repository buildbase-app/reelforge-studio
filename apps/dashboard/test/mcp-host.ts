import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { EXTENSION_ID, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { build } from 'esbuild';
import type { Browser, Frame } from 'playwright';

/**
 * The test side of the fake MCP Apps host (#354): an MCP client that declares the extension (with the official
 * package's own identifiers), the host page (test/mcp-host-page.ts, bundled), and a `mount` that calls the tool,
 * reads the view and hands both to the page, recording everything the view is sent.
 */
const here = dirname(fileURLToPath(import.meta.url));
export const UI_CAPS = { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } };

let bundle: Promise<string> | undefined;
export const hostBundle = () =>
  (bundle ??= build({ entryPoints: [join(here, 'mcp-host-page.ts')], bundle: true, format: 'iife', platform: 'browser', write: false, logLevel: 'silent' }).then((r) => r.outputFiles[0]!.text));

export async function mcpClient(url: string, key: string): Promise<Client> {
  const client = new Client({ name: 'renderweld-test-host', version: '1.0.0' }, { capabilities: UI_CAPS as never });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
  return client;
}

export interface Records {
  toView: unknown[];
  messages: Array<{ content: Array<{ text: string }> }>;
  contexts: unknown[];
  calls: Array<{ name: string; arguments: Record<string, unknown>; isError: boolean }>;
  html: string[];
  requests: string[];
}

export async function openHost(browser: Browser, client: Client, o: { colorScheme?: 'light' | 'dark'; width?: number } = {}) {
  const width = o.width ?? 720;
  const context = await browser.newContext({ colorScheme: o.colorScheme ?? 'light', viewport: { width: width + 32, height: 900 }, deviceScaleFactor: 2 });
  // Runs in every frame, the view's too (an init script is not subject to its CSP): CSP violations are kept.
  await context.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const page = await context.newPage();
  const records: Records = { toView: [], messages: [], contexts: [], calls: [], html: [], requests: [] };
  page.on('request', (r) => records.requests.push(r.url()));
  await page.exposeFunction('hostCallTool', async (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args }));
  await page.exposeFunction('hostRecord', async (kind: string, m: any) => {
    if (kind === 'to-view') records.toView.push(m);
    else if (kind === 'message') records.messages.push(m);
    else if (kind === 'context') records.contexts.push(m);
    else if (kind === 'call') records.calls.push(m);
  });
  await page.setContent('<!doctype html><html lang="en"><head><title>Host</title></head><body></body></html>');
  await page.addScriptTag({ content: await hostBundle() });

  /** Call `tool` as the agent would, then show its view with the result, as a host does. */
  async function mount(view: string, tool: string, args: Record<string, unknown>): Promise<{ frame: Frame; result: any }> {
    const result = await client.callTool({ name: tool, arguments: args });
    const read = await client.readResource({ uri: `ui://renderweld/${view}` });
    const c = read.contents[0] as { text: string; mimeType: string; _meta?: { ui?: { csp?: unknown } } };
    if (c.mimeType !== RESOURCE_MIME_TYPE) throw new Error(`view ${view} has mime type ${c.mimeType}`);
    records.html.push(c.text);
    await page.evaluate((o) => (window as any).mountView(o), { html: c.text, csp: (c._meta?.ui?.csp ?? {}) as object, args, result, theme: o.colorScheme ?? 'light', width });
    const frame = page.frames().find((f) => f.parentFrame() === page.mainFrame());
    if (!frame) throw new Error('no view frame');
    return { frame, result };
  }
  return { page, context, records, mount };
}

/** CSP violations the view's document saw. */
export const cspViolations = (frame: Frame) => frame.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
