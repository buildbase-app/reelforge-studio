/**
 * JSON Merge Patch (RFC 7396): objects merge recursively, `null` deletes a
 * key, everything else (including arrays) replaces.
 *
 * Every key is data, "__proto__" included (JSON.parse makes it an own key): it is read only as an own property and
 * written with defineProperty, so a patch can never replace the prototype of the result. Assigning it set the
 * prototype instead, and the patch's fields were then inherited rather than own (found by the merge patch property
 * test, #289).
 */
export function applyMergePatch(target: unknown, patch: unknown): unknown {
  if (!isPlainObject(patch)) return structuredClone(patch);
  const result: Record<string, unknown> = isPlainObject(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else Object.defineProperty(result, key, { value: applyMergePatch(Object.hasOwn(result, key) ? result[key] : undefined, value), enumerable: true, writable: true, configurable: true });
  }
  return result;
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
