/**
 * The fake MCP Apps host page for the view tests (#354), run in Chromium. It is the official SDK's host side,
 * AppBridge and PostMessageTransport from @modelcontextprotocol/ext-apps/app-bridge (the package's host
 * implementation; it ships no packaged test harness), embedding the view as a desktop host does: one sandboxed
 * iframe (scripts only, an opaque origin) with the CSP the spec says a host builds from the resource's `_meta.ui.csp`.
 * Tool calls go to the test process (Playwright's exposed `hostCallTool`), which holds the key; the page never does.
 */
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';

declare function hostCallTool(name: string, args: Record<string, unknown>): Promise<any>;
declare function hostRecord(kind: string, message: unknown): Promise<void>;

interface Csp {
  connectDomains?: string[];
  resourceDomains?: string[];
  frameDomains?: string[];
}

/** SEP-1865 "Restrictive Default", widened only by the declared domains. */
export function hostCsp(csp: Csp = {}): string {
  const res = (csp.resourceDomains ?? []).join(' ');
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline' ${res}`,
    `style-src 'self' 'unsafe-inline' ${res}`,
    `img-src 'self' data: ${res}`,
    `media-src 'self' data: ${res}`,
    `font-src 'self' ${res}`,
    `connect-src ${(csp.connectDomains ?? []).join(' ') || "'none'"}`,
    `frame-src ${(csp.frameDomains ?? []).join(' ') || "'none'"}`,
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; ');
}

async function mount(o: { html: string; csp: Csp; args: Record<string, unknown>; result: unknown; theme: 'light' | 'dark'; width: number }) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.title = 'RenderWeld view';
  iframe.width = String(o.width);
  iframe.height = '400';
  iframe.srcdoc = o.html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${hostCsp(o.csp)}">`);
  document.body.append(iframe);
  const bridge = new AppBridge(null, { name: 'renderweld-test-host', version: '1.0.0' }, { serverTools: {}, logging: {} }, {
    hostContext: { theme: o.theme, displayMode: 'inline', availableDisplayModes: ['inline'], containerDimensions: { width: o.width, maxHeight: 4000 }, platform: 'web', locale: 'en-GB' },
  });
  bridge.oncalltool = async (params) => {
    const r = await hostCallTool(params.name, (params.arguments ?? {}) as Record<string, unknown>);
    await hostRecord('call', { name: params.name, arguments: params.arguments, isError: r.isError === true });
    return r;
  };
  bridge.onmessage = async (p) => (await hostRecord('message', p), {});
  bridge.onupdatemodelcontext = async (p) => (await hostRecord('context', p), {});
  bridge.onsizechange = ({ height }) => {
    if (height) iframe.height = String(Math.ceil(height));
  };
  const initialized = new Promise<void>((ok) => (bridge.oninitialized = () => ok()));
  const transport = new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!);
  // Record every message the host sends the view: the test checks none carries a secret.
  const send = transport.send.bind(transport);
  transport.send = async (m, opts) => (await hostRecord('to-view', m), send(m, opts));
  await bridge.connect(transport);
  await initialized;
  await bridge.sendToolInput({ arguments: o.args });
  await bridge.sendToolResult(o.result as never);
  (window as unknown as { bridge: AppBridge }).bridge = bridge;
}

(window as unknown as { mountView: typeof mount }).mountView = mount;
