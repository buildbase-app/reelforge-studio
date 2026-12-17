/**
 * The view side of MCP Apps (#354; SEP-1865, protocol 2026-01-26): JSON-RPC 2.0 over postMessage with the host
 * that embeds the view. The view asks the host to call tools (the host uses its own connection and the person's own
 * key; the view never holds one), to post a message to the chat, and to update the model's context. It accepts
 * messages only from its parent window. No SDK: the spec says a view does not need one, and this keeps each view a
 * few kilobytes.
 */
export const PROTOCOL_VERSION = '2026-01-26';

export interface ToolResult {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

export interface HostContext {
  theme?: 'light' | 'dark';
  styles?: { variables?: Record<string, string | undefined> };
  locale?: string;
  [k: string]: unknown;
}

type Pending = { resolve(v: unknown): void; reject(e: Error): void };

/** The JSON a tool answered (its text content), or the error it answered. */
export function toolJson(r: ToolResult): any {
  if (r.structuredContent && !r.isError) return r.structuredContent;
  const text = r.content?.find((c) => c.type === 'text')?.text;
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { error: { code: 'not_json', message: text ?? '' } };
  }
}

/** A tool call that failed: its error code and message, as the server worded them. */
export class ToolError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export class Host {
  private next = 1;
  private pending = new Map<number, Pending>();
  context: HostContext = {};
  ontoolinput?: (args: Record<string, unknown>) => void;
  ontoolresult?: (r: ToolResult) => void;
  ontoolcancelled?: (reason: string) => void;
  oncontext?: (c: HostContext) => void;
  onteardown?: () => void;

  constructor(private readonly win: Window = window) {
    win.addEventListener('message', (e) => {
      // Only the window that embeds us speaks for the host.
      if (e.source !== win.parent || !e.data || e.data.jsonrpc !== '2.0') return;
      this.receive(e.data as Record<string, any>);
    });
  }

  private post(msg: Record<string, unknown>): void {
    this.win.parent.postMessage({ jsonrpc: '2.0', ...msg }, '*');
  }

  private receive(m: Record<string, any>): void {
    if (m.id !== undefined && (m.result !== undefined || m.error !== undefined) && !m.method) {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.reject(new ToolError(String(m.error.code ?? 'host_error'), String(m.error.message ?? 'the host refused')));
      else p.resolve(m.result);
      return;
    }
    const params = m.params ?? {};
    switch (m.method) {
      case 'ui/notifications/tool-input':
        this.ontoolinput?.(params.arguments ?? {});
        break;
      case 'ui/notifications/tool-result':
        this.ontoolresult?.(params);
        break;
      case 'ui/notifications/tool-cancelled':
        this.ontoolcancelled?.(String(params.reason ?? 'cancelled'));
        break;
      case 'ui/notifications/host-context-changed':
        this.setContext({ ...this.context, ...params });
        break;
      case 'ui/resource-teardown':
        this.onteardown?.();
        this.post({ id: m.id, result: {} });
        break;
      case 'ping':
        this.post({ id: m.id, result: {} });
        break;
      default:
        // An unknown request gets "method not found"; an unknown notification is ignored.
        if (m.id !== undefined) this.post({ id: m.id, error: { code: -32601, message: `unknown method ${String(m.method)}` } });
    }
  }

  private request(method: string, params: Record<string, unknown>): Promise<any> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.post({ id, method, params });
    });
  }

  private setContext(c: HostContext): void {
    this.context = c;
    applyTheme(c);
    this.oncontext?.(c);
  }

  /** The handshake: ui/initialize, then ui/notifications/initialized. */
  async connect(name: string): Promise<void> {
    const r = await this.request('ui/initialize', {
      protocolVersion: PROTOCOL_VERSION,
      appInfo: { name: `renderweld-${name}`, version: '1.0.0' },
      appCapabilities: { availableDisplayModes: ['inline'] },
    });
    this.setContext((r?.hostContext ?? {}) as HostContext);
    this.post({ method: 'ui/notifications/initialized', params: {} });
    this.autoResize();
  }

  /** Call a tool on the server through the host. Throws ToolError with the server's code when the tool fails. */
  async callTool(name: string, args: Record<string, unknown>): Promise<{ json: any; result: ToolResult }> {
    const result = (await this.request('tools/call', { name, arguments: args })) as ToolResult;
    const json = toolJson(result);
    if (result.isError) throw new ToolError(String(json?.error?.code ?? 'tool_error'), String(json?.error?.message ?? 'the tool failed'));
    return { json, result };
  }

  /** Post a message to the chat as the person (the agent reads it and acts). */
  message(text: string): Promise<unknown> {
    return this.request('ui/message', { role: 'user', content: [{ type: 'text', text }] });
  }

  /** Tell the model what the person did here, for its next turn (overwrites the previous update). */
  updateContext(text: string, structured?: Record<string, unknown>): Promise<unknown> {
    return this.request('ui/update-model-context', { content: [{ type: 'text', text }], ...(structured ? { structuredContent: structured } : {}) });
  }

  private autoResize(): void {
    let last = '';
    const send = () => {
      const width = Math.ceil(document.documentElement.scrollWidth);
      const height = Math.ceil(document.documentElement.scrollHeight);
      const key = `${width}x${height}`;
      if (key === last) return;
      last = key;
      this.post({ method: 'ui/notifications/size-changed', params: { width, height } });
    };
    new ResizeObserver(send).observe(document.documentElement);
    send();
  }
}

/** Standard host style variables (SEP-1865 theming) we accept: names only from its families. */
const HOST_VARIABLE = /^--(color-(background|text|border|ring)-[a-z]+|font-(sans|mono)|border-radius-[a-z]+)$/;

/** The host's theme and style variables onto the document (CSSOM, so the strict CSP holds). */
export function applyTheme(c: HostContext): void {
  const root = document.documentElement;
  if (c.theme === 'light' || c.theme === 'dark') root.dataset.theme = c.theme;
  for (const [k, v] of Object.entries(c.styles?.variables ?? {})) {
    if (HOST_VARIABLE.test(k) && typeof v === 'string' && v.length < 200 && !/url\(|expression|[;{}<>]/i.test(v)) root.style.setProperty(k, v);
  }
}
