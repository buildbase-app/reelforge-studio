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

/** True when `value` has objects or arrays nested deeper than `max` levels. Iterative, so it cannot overflow itself. */
export function deeperThan(value: unknown, max = MAX_JSON_DEPTH): boolean {
  const stack: Array<[unknown, number]> = [[value, 0]];
  while (stack.length) {
    const [v, depth] = stack.pop()!;
    if (v === null || typeof v !== 'object') continue;
    if (depth + 1 > max) return true;
    for (const child of Array.isArray(v) ? v : Object.values(v)) if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
  }
  return false;
}

/** Throws bad_request when `value` is nested too deeply; `what` names it in the message ("body", "arguments"). */
export function assertDepth(value: unknown, what: string): void {
  if (deeperThan(value)) throw new ApiError('bad_request', 400, `${what} nested deeper than ${MAX_JSON_DEPTH} levels`, { maxDepth: MAX_JSON_DEPTH });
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
