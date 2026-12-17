import { randomBytes } from 'node:crypto';
import type { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { ClientCapabilitiesSchema, JSONRPCMessageSchema, type ElicitRequestFormParams } from '@modelcontextprotocol/sdk/types.js';
import { BRIEF_QUESTION_IDS, MAX_PROJECT_SECONDS, type BriefAnswers, type BriefQuestion, type BriefQuestionId } from '@renderweld/project-schema';
import { UI_SESSION_PREFIX } from './mcpApps';

/**
 * MCP elicitation for brief_check (#297): a client that declares `elicitation` (form mode) in `initialize` is asked
 * the brief's open questions as a form, and the answers are saved for it.
 *
 * This server is stateless (one MCP server per HTTP request; JSON answers), and an elicitation is a request from the
 * server to the client in the middle of a tool call, answered by the client in a separate POST. So:
 * - the `initialize` answer of such a client carries an `Mcp-Session-Id` that says "this client takes elicitation"
 *   (`rw1.el.<random>`, or `rwui1.el.<random>` with MCP Apps); it holds no state and grants nothing;
 * - a brief_check call from it is answered as an SSE stream, on which the server sends `elicitation/create`;
 * - the client's answer (a POST of JSON-RPC responses with that session id and the same key) is handed to the
 *   transport of the waiting call in this process (deliverAnswers). One call per session waits at a time; another
 *   asks nothing.
 *
 * Behind several server processes the answer may reach another one: it is then dropped, the question times out, and
 * brief_check returns the questions for the agent to ask instead (the same as for a client without elicitation).
 */

/** Session ids that say the client takes elicitation (after the MCP Apps prefix, or "rw1."). */
const ELICIT_SESSION = /^rw(?:ui)?1\.el\./;
/** How long brief_check waits for the person to fill the form. */
export const ELICIT_TIMEOUT_MS = 10 * 60_000;
/** Questions in one form, required first (the video-brief skill asks at most about eight at once). */
export const ELICIT_MAX_QUESTIONS = 8;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined);

/** Whether a capabilities object declares form elicitation (`elicitation: {}` means form, per the 2025-11-25 spec). */
export function declaresElicitation(capabilities: unknown): boolean {
  const r = ClientCapabilitiesSchema.safeParse(capabilities ?? {});
  return Boolean(r.success && r.data.elicitation?.form);
}

/** Did this request's client negotiate elicitation (its session id), or is it an `initialize` that declares it (`mint`)? */
export function elicitNegotiation(headers: Headers, body: unknown): { elicit: boolean; mint: boolean } {
  let elicit = ELICIT_SESSION.test(headers.get('mcp-session-id') ?? '');
  let mint = false;
  for (const m of Array.isArray(body) ? body : [body]) {
    const msg = obj(m);
    if (msg?.method === 'initialize' && declaresElicitation(obj(msg.params)?.capabilities)) elicit = mint = true;
  }
  return { elicit, mint };
}

/** The session id of an `initialize` answer: MCP Apps and elicitation each say so. */
export const newSessionId = (ui: boolean, elicit: boolean) => (ui ? UI_SESSION_PREFIX : 'rw1.') + (elicit ? 'el.' : '') + randomBytes(16).toString('hex');

/** A POST that holds only JSON-RPC responses (the client answering a request of the server). */
export function onlyResponses(body: unknown): boolean {
  const list = Array.isArray(body) ? body : [body];
  return list.length > 0 && list.every((m) => {
    const msg = obj(m);
    return Boolean(msg && msg.method === undefined && msg.id !== undefined && ('result' in msg || 'error' in msg));
  });
}

/** A POST that calls this tool. */
export function callsTool(body: unknown, name: string): boolean {
  return (Array.isArray(body) ? body : [body]).some((m) => obj(m)?.method === 'tools/call' && obj(obj(m)?.params)?.name === name);
}

const waiting = new Map<string, { keyId: string; transport: WebStandardStreamableHTTPServerTransport }>();

/** Hold a transport for the client's answer; null when a call of this session already waits. Returns the release. */
export function holdForAnswers(sessionId: string, keyId: string, transport: WebStandardStreamableHTTPServerTransport): (() => void) | null {
  if (waiting.has(sessionId)) return null;
  const entry = { keyId, transport };
  waiting.set(sessionId, entry);
  return () => {
    if (waiting.get(sessionId) === entry) waiting.delete(sessionId);
  };
}

/** The transport a call of this session (and key) waits on, if any. */
export function waitingTransport(sessionId: string, keyId: string): WebStandardStreamableHTTPServerTransport | undefined {
  const w = waiting.get(sessionId);
  return w && w.keyId === keyId ? w.transport : undefined;
}

/**
 * Hand the client's answers to the waiting call's transport, as its own POST handling would (a stateless transport
 * takes one HTTP request only, so this one cannot go through handleRequest). Answers 202, as the transport does.
 */
export function deliverAnswers(transport: WebStandardStreamableHTTPServerTransport, body: unknown, authInfo: { token: string; clientId: string; scopes: string[] }): Response {
  const messages = (Array.isArray(body) ? body : [body]).map((m) => JSONRPCMessageSchema.safeParse(m));
  if (messages.some((m) => !m.success)) return Response.json({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error: Invalid JSON-RPC message' }, id: null }, { status: 400 });
  for (const m of messages) if (m.success) transport.onmessage?.(m.data, { authInfo });
  return new Response(null, { status: 202 });
}

const LABELS: Record<BriefQuestionId, string> = {
  'size-platform': 'Size for the platform',
  'length-scenes': 'Length',
  'length-voice': 'Voice-over length',
  platform: 'Where it is published',
  size: 'Size and aspect ratio',
  goal: 'Goal',
  audience: 'Audience',
  length: 'Length (seconds)',
  language: 'Language',
  cta: 'Call to action',
  style: 'Tone',
  brand: 'Brand',
  captions: 'Captions',
  voice: 'Voice-over',
  music: 'Music',
  content: 'Exact content',
};
/** Questions whose options are the only answers (a pick list); the rest take free text. */
const CLOSED = new Set<BriefQuestionId>(['captions', 'voice', 'music']);

/** The form for these questions: one field each, named by question id, prefilled with its default; none required. */
export function briefForm(questions: BriefQuestion[]): ElicitRequestFormParams {
  const properties: Record<string, Json> = {};
  for (const q of questions) {
    const description = `${q.question} ${q.why}${CLOSED.has(q.id) ? '' : ` Suggestions: ${q.options.map((o) => o.value).join(', ')}.`}`.slice(0, 1000);
    if (q.id === 'length') {
      properties[q.id] = { type: 'number', title: LABELS[q.id], description, minimum: 1, maximum: MAX_PROJECT_SECONDS, ...(q.default !== null && Number(q.default) > 0 ? { default: Number(q.default) } : {}) };
    } else if (CLOSED.has(q.id)) {
      properties[q.id] = { type: 'string', title: LABELS[q.id], description, oneOf: q.options.map((o) => ({ const: o.value, title: o.label })), ...(q.default !== null ? { default: q.default } : {}) };
    } else {
      properties[q.id] = { type: 'string', title: LABELS[q.id], description, maxLength: 500, ...(q.default !== null ? { default: q.default } : {}) };
    }
  }
  return {
    mode: 'form',
    message: `A few questions about the video before it is designed (${questions.length}, most important first). Leave a field empty to decide later; a suggested value is what is used if you leave the choice to the agent.`,
    requestedSchema: { type: 'object', properties, required: [] } as unknown as ElicitRequestFormParams['requestedSchema'],
  };
}

/** The answers in a form's content: non-empty values of the asked questions, as text. */
export function answersFromForm(content: unknown, asked: BriefQuestion[]): BriefAnswers {
  const c = obj(content) ?? {};
  const out: BriefAnswers = {};
  for (const q of asked) {
    if (!(BRIEF_QUESTION_IDS as readonly string[]).includes(q.id)) continue;
    const v = c[q.id];
    const text = typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(', ') : '';
    if (text) out[q.id] = text.slice(0, 500);
  }
  return out;
}
