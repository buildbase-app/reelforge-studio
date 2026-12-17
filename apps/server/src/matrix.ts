/**
 * The scope matrix (#289): for every REST route, besides its scope and MCP tool (routes.ts), what it changes and
 * which rate-limit buckets and quotas it counts against. Derived, never written per route:
 *
 * - side effects from the route's method and success status (openapi.ts) and the MCP tool's annotations (mcp.ts),
 *   plus the audit rule app.ts and mcp.ts apply (every call of a route or tool whose scope is not `read` writes an
 *   audit entry);
 * - buckets from the authentication path in app.ts (client address before the key, then the key and the
 *   workspace) and RENDER_QUOTA_TOOLS, which test/scope-matrix.test.ts checks against the server's behaviour.
 *
 * docs/public/api/endpoints.md shows both columns and docs/public/api/openapi.json carries them as
 * `x-renderweld-side-effects` and `x-renderweld-rate-limit` (scripts/docs/reference.ts, `--check` fails on drift).
 */
import type { RouteEntry } from './routes';
import { TOOLS } from './mcp';

/** Status codes of success, by route (openapi.ts owns the table; passed in to avoid an import cycle). */
type StatusOf = (r: Pick<RouteEntry, 'method' | 'path'>) => number;

/**
 * Tools that start render or preview jobs, so each call counts against the key's render quota (rendersPerDay,
 * rendersPerMonth) and the workspace's (limits.rendersPerDay, rendersPerMonth). render_batch counts once per row.
 */
export const RENDER_QUOTA_TOOLS: ReadonlySet<string> = new Set(['render_project', 'preview_scene', 'render_batch', 'retry_job']);

/** Routes that also take a signed download link instead of a key (only the client-address budget applies then). */
const SIGNED_LINK_ROUTES = new Set(['GET /v1/renders/:id/output']);

const annotationsOf = (tool: string) => {
  const t = TOOLS.find((x) => x.name === tool);
  if (!t) throw new Error(`route names unknown tool ${tool}`);
  return t.annotations ?? {};
};

/** What a call changes: `reads only`, or the kind of change; then outbound calls and the audit entry. */
export function sideEffects(r: RouteEntry, statusOf: StatusOf): string[] {
  const a = annotationsOf(r.tool);
  const status = statusOf(r);
  const out: string[] = [];
  if (r.method === 'GET' || (a.readOnlyHint && r.method !== 'DELETE')) out.push('reads only');
  else {
    out.push(a.destructiveHint || r.method === 'DELETE' ? 'destructive' : status === 201 ? 'creates' : status === 202 ? 'queues work' : 'changes state');
    if (a.destructiveHint && status === 202) out.push('queues work');
    if (a.openWorldHint) out.push('outbound network');
  }
  if (r.scope !== 'read') out.push('audit entry');
  return out;
}

/** The rate-limit buckets and quotas a call counts against, after the client-address budget every request passes. */
export function rateLimitBuckets(r: RouteEntry): string[] {
  const out = ['key', 'workspace'];
  if (RENDER_QUOTA_TOOLS.has(r.tool)) out.push('render quota');
  if (SIGNED_LINK_ROUTES.has(`${r.method} ${r.path}`)) out.push('client address only, with a signed link');
  return out;
}
