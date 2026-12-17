import { ApiError } from '@renderweld/core';

/**
 * Input guards shared by the REST routes and the MCP tools (#289).
 *
 * A JSON body or tool arguments nested deeper than MAX_JSON_DEPTH levels are refused before any handler sees them:
 * JSON.parse accepts any depth, but the code behind it (merge patches, redaction, idempotency fingerprints, schema
 * checks) walks values recursively, and 20 000 levels overflowed the stack (a 500, and the raw RangeError text in
 * an MCP tool result). No manifest, brand kit or setting comes close: the deepest example is 6 levels.
 */
export const MAX_JSON_DEPTH = 64;

/**
 * The NUL character (U+0000) is refused in every string and key of a body, tool arguments, path and query (#289).
 * PostgreSQL text cannot hold it: a lookup or write with one failed in the driver (22021, a 500 or an `internal`
 * tool error), and Prisma folds concurrent findUnique calls into one query, so one NUL id also failed the other
 * calls of an MCP batch. SQLite and MySQL stored it. Refusing it here gives the same 400 on every database. No
 * manifest, caption, name or id needs it; other control characters stay a matter for each field's schema.
 */
const NUL = '\u0000';

/** What is wrong with `value`, if anything: nested deeper than `max` levels, or a NUL in a string or key. Iterative, so it cannot overflow itself. */
function jsonProblem(value: unknown, max: number): 'depth' | 'nul' | null {
  const stack: Array<[unknown, number]> = [[value, 0]];
  while (stack.length) {
    const [v, depth] = stack.pop()!;
    if (typeof v === 'string') {
      if (v.includes(NUL)) return 'nul';
      continue;
    }
    if (v === null || typeof v !== 'object') continue;
    if (depth + 1 > max) return 'depth';
    if (Array.isArray(v)) {
      for (const child of v) stack.push([child, depth + 1]);
      continue;
    }
    for (const [k, child] of Object.entries(v)) {
      if (k.includes(NUL)) return 'nul';
      stack.push([child, depth + 1]);
    }
  }
  return null;
}

/**
 * Throws bad_request when `value` is nested too deeply or has a NUL character in a string or key; `what` names it
 * in the message ("body", "arguments").
 */
export function assertSafeJson(value: unknown, what: string): void {
  const problem = jsonProblem(value, MAX_JSON_DEPTH);
  if (problem === 'depth') throw new ApiError('bad_request', 400, `${what} nested deeper than ${MAX_JSON_DEPTH} levels`, { maxDepth: MAX_JSON_DEPTH });
  if (problem === 'nul') throw new ApiError('bad_request', 400, `${what} must not contain the NUL character (\\u0000)`);
}

/** Throws bad_request when a request URL's path or query has a NUL character, raw or percent-encoded (%00). */
export function assertNoNulInUrl(url: string): void {
  if (url.includes(NUL) || /%00/i.test(url)) throw new ApiError('bad_request', 400, 'the path and query must not contain the NUL character (%00)');
}

/**
 * An optional positive integer query parameter (`?version=`, `?tail=`). Anything else is bad_request, not a NaN,
 * Infinity or an integer too large for a database column (which reached the repositories and answered 500).
 */
export function positiveIntQuery(raw: string | undefined, name: string, max = 2_147_483_647): number | undefined {
  if (raw === undefined || raw === '') return undefined;
  const n = /^\d{1,10}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > max) throw new ApiError('bad_request', 400, `${name} must be an integer from 1 to ${max}`);
  return n;
}
