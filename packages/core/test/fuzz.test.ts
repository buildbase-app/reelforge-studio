import { posix } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isPrivateAddress, ipv6Groups } from '../src/assets';
import { parseAuditQuery } from '../src/audit';
import { batchRowsPage } from '../src/batch';
import { ApiError } from '../src/errors';
import { applyMergePatch } from '../src/mergePatch';
import { encodeCursor, parsePageQuery, MAX_PAGE_SIZE } from '../src/paging';
import { checkKey, checkPrefix, normalisePrefix } from '../src/storage/keys';
import { checkTargetUrl } from '../src/webhooks/http';

/**
 * Property and fuzz tests (#289) for the core parsers that take untrusted input: the paging cursors, the JSON merge
 * patch (brand kits, projects), storage keys, and the SSRF guard's address and URL parsing.
 *
 * A fixed seed and a moderate number of runs keep CI fast and repeatable; on a failure fast-check prints the seed and
 * the counterexample path. Reproduce or search further with FC_SEED=<seed> FC_RUNS=<n> pnpm --filter @renderweld/core test fuzz.
 */
fc.configureGlobal({ seed: Number(process.env.FC_SEED ?? 289), numRuns: Number(process.env.FC_RUNS ?? 500) });

/** Runs `fn`; anything thrown must be a 400 bad_request ApiError (or `code` when given). */
function onlyBadRequest(fn: () => unknown, code = 'bad_request'): void {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).code).toBe(code);
    expect((e as ApiError).status).toBe(400);
  }
}
const hostileString = fc.oneof(fc.string(), fc.string({ unit: 'binary' }), fc.constantFrom('', '\u0000', '..', '__proto__', 'constructor', 'x'.repeat(5000), '!!!', '%%%', '1e309', '-1', 'NaN'));
const anything: fc.Arbitrary<unknown> = fc.oneof(hostileString, fc.double(), fc.integer(), fc.boolean(), fc.constant(null), fc.constant(undefined), fc.jsonValue(), fc.array(hostileString));
/** JSON objects whose keys include the prototype-pollution names, as JSON.parse makes them (own keys). */
const jsonWithProto: fc.Arbitrary<unknown> = fc
  .letrec((tie) => ({
    v: fc.oneof({ depthSize: 'small' }, fc.string(), fc.integer(), fc.boolean(), fc.constant(null), fc.array(tie('v'), { maxLength: 3 }), fc.dictionary(fc.oneof(fc.constantFrom('__proto__', 'constructor', 'prototype', 'a', 'b'), fc.string({ maxLength: 4 })), tie('v'), { maxKeys: 4 })),
  }))
  .v.map((v) => JSON.parse(JSON.stringify(v)));

describe('fuzz: paging cursors (parsePageQuery, the batch rows cursor, the audit cursor)', () => {
  const b64 = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
  const cursorLike = fc.oneof(
    hostileString,
    anything,
    jsonWithProto.map(b64),
    fc.record({ v: anything, l: fc.constantFrom('projects', 'jobs', 'x'), f: fc.constantFrom('', 'p=1'), t: anything, i: anything }, { requiredKeys: [] }).map(b64)
  );
  const rowId = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,40}$/);
  const createdAt = fc.date({ min: new Date('1970-01-01T00:00:00.000Z'), max: new Date('9999-12-31T23:59:59.999Z'), noInvalidDate: true }).map((d) => d.toISOString());

  it('FUZZ-CORE-01 any limit and cursor is a page request or a 400 bad_request, never another error', () => {
    fc.assert(
      fc.property(anything, cursorLike, (limit, cursor) => {
        onlyBadRequest(() => {
          const r = parsePageQuery('projects', '', { limit, cursor });
          expect(Number.isInteger(r.limit) && r.limit >= 1 && r.limit <= MAX_PAGE_SIZE).toBe(true);
        });
        onlyBadRequest(() => batchRowsPage(100, { limit, cursor }));
        onlyBadRequest(() => parseAuditQuery({ limit, cursor, from: cursor, to: limit, result: cursor }));
      })
    );
  });

  it('FUZZ-CORE-02 a cursor round-trips to the row it was made from, and only for its own list and filter', () => {
    fc.assert(
      fc.property(fc.constantFrom('projects', 'jobs', 'assets'), fc.string({ maxLength: 20 }), createdAt, rowId, fc.string({ maxLength: 20 }), (list, filter, at, id, other) => {
        const cursor = encodeCursor(list, filter, { createdAt: at, id });
        expect(parsePageQuery(list, filter, { cursor }).after).toEqual({ createdAt: at, id });
        if (other !== filter) expect(() => parsePageQuery(list, other, { cursor })).toThrow(ApiError);
        expect(() => parsePageQuery(`${list}-other`, filter, { cursor })).toThrow(ApiError);
      })
    );
  });
});

describe('fuzz: JSON merge patch (RFC 7396)', () => {
  const plain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  /** Every object in a result has the ordinary prototype: a "__proto__" key in a patch is data, never the prototype. */
  function ordinaryPrototypes(v: unknown): void {
    if (Array.isArray(v)) {
      v.forEach(ordinaryPrototypes);
      return;
    }
    if (!plain(v)) return;
    expect(Object.getPrototypeOf(v)).toBe(Object.prototype);
    for (const k of Object.keys(v)) ordinaryPrototypes(v[k]);
  }

  it('FUZZ-CORE-03 never throws, never pollutes a prototype, and follows RFC 7396 key by key', () => {
    fc.assert(
      fc.property(jsonWithProto, jsonWithProto, (target, patch) => {
        const before = JSON.stringify(target);
        const out = applyMergePatch(target, patch);
        expect(JSON.stringify(target)).toBe(before); // the target is not changed
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        ordinaryPrototypes(out);
        if (!plain(patch)) {
          expect(out).toEqual(patch);
          return;
        }
        const result = out as Record<string, unknown>;
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) expect(Object.hasOwn(result, k)).toBe(false);
          else expect(Object.hasOwn(result, k)).toBe(true);
          if (v !== null && !plain(v)) expect(result[k]).toEqual(v);
        }
        if (plain(target)) for (const k of Object.keys(target)) if (!Object.hasOwn(patch, k)) expect(result[k]).toEqual(target[k]);
      })
    );
  });

  it('FUZZ-CORE-04 applying the same patch twice changes nothing more (idempotent)', () => {
    fc.assert(
      fc.property(jsonWithProto, jsonWithProto, (target, patch) => {
        const once = applyMergePatch(target, patch);
        expect(applyMergePatch(once, patch)).toEqual(once);
      })
    );
  });
});

describe('fuzz: storage keys', () => {
  const segment = fc.oneof(fc.constantFrom('..', '.', '', 'a', 'renders', '.tmp-x', '...', 'C:', 'file:', '\u0000', '%2e%2e', '\\..'), fc.string({ maxLength: 6 }));
  const keyArb = fc.oneof(fc.string(), fc.array(segment, { minLength: 1, maxLength: 7 }).map((s) => s.join('/')), fc.tuple(fc.constantFrom('/', '//', 'C:/', 's3://b/', '\\'), fc.string()).map(([a, b]) => a + b));

  it('FUZZ-CORE-05 an accepted key, prefix or bucket prefix never escapes its root; a refusal is an Error', () => {
    const insideRoot = (k: string) => {
      const resolved = posix.normalize(posix.join('/data/root', k));
      expect(resolved.startsWith('/data/root/')).toBe(true);
      expect(k.split('/')).not.toContain('..');
      expect(k).not.toMatch(/\0|\\|^\//);
    };
    fc.assert(
      fc.property(keyArb, (k) => {
        for (const check of [checkKey, checkPrefix, normalisePrefix]) {
          let out: string;
          try {
            out = check(k);
          } catch (e) {
            expect(e).toBeInstanceOf(Error);
            continue;
          }
          if (out !== '') insideRoot(out.replace(/\/$/, '') || 'x');
        }
      })
    );
  });
});

describe('fuzz: the SSRF guard (address classification and target URLs)', () => {
  /** A private IPv4 address as 32 bits, from the ranges the guard must refuse. */
  const PRIVATE: Array<[number, number]> = [
    [0x0a000000, 8], [0x7f000000, 8], [0xa9fe0000, 16], [0xac100000, 12], [0xc0a80000, 16], [0x64400000, 10], [0x00000000, 8],
  ];
  const privateV4 = fc.tuple(fc.constantFrom(...PRIVATE), fc.integer({ min: 0, max: 0xffffffff })).map(([[net, bits], r]) => (net | (r >>> bits)) >>> 0);
  const dotted = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  /** Spellings of one IPv4 address in a URL host that the WHATWG URL parser turns back into the address. */
  const spellings = (n: number) => [dotted(n), String(n), `0x${n.toString(16)}`, [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].map((b) => `0${b.toString(8)}`).join('.'), `[::ffff:${dotted(n)}]`, `[::ffff:${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}]`];

  it('FUZZ-CORE-06 classifying any string never throws, and IPv6 parsing gives eight 16-bit groups or null', () => {
    fc.assert(
      fc.property(fc.oneof(hostileString, fc.ipV4(), fc.ipV6(), fc.ipV4Extended(), fc.tuple(fc.ipV6(), fc.string({ maxLength: 8 })).map(([a, z]) => `${a}%${z}`)), (s) => {
        expect(typeof isPrivateAddress(s)).toBe('boolean');
        const g = ipv6Groups(s);
        if (g) expect(g.length === 8 && g.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff)).toBe(true);
      })
    );
  });

  it('FUZZ-CORE-07 a private IPv4 address is private however it is written, IPv4-mapped IPv6 included', () => {
    fc.assert(
      fc.property(privateV4, (n) => {
        expect(isPrivateAddress(dotted(n))).toBe(true);
        expect(isPrivateAddress(`::ffff:${dotted(n)}`)).toBe(true);
        expect(isPrivateAddress(`::ffff:${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`)).toBe(true);
      })
    );
  });

  it('FUZZ-CORE-08 a target URL naming a private address in any spelling is refused; any other input is a URL or a 400', () => {
    const policy = { allowHttp: true, allowPrivateNetworks: false };
    fc.assert(
      fc.property(privateV4, fc.constantFrom('http', 'https'), fc.option(fc.integer({ min: 1, max: 65535 })), (n, scheme, port) => {
        for (const host of spellings(n)) {
          const url = `${scheme}://${host}${port ? `:${port}` : ''}/hook`;
          expect(() => checkTargetUrl(url, policy), url).toThrow(ApiError);
        }
      })
    );
    fc.assert(
      fc.property(fc.oneof(hostileString, fc.webUrl(), fc.tuple(fc.constantFrom('http://', 'https://', 'ftp://', 'file://', 'javascript:'), fc.string()).map(([a, b]) => a + b)), (raw) => {
        try {
          checkTargetUrl(raw, policy);
        } catch (e) {
          expect(e).toBeInstanceOf(ApiError);
          expect(['bad_request', 'url_not_allowed']).toContain((e as ApiError).code);
          expect((e as ApiError).status).toBe(400);
        }
      })
    );
  });
});

describe('found by the property tests (#289)', () => {
  it('FUZZ-CORE-09 a merge patch\'s "__proto__" key is an own key of the result, never its prototype', () => {
    const out = applyMergePatch({ name: 'kit' }, JSON.parse('{"__proto__":{"name":"inherited"}}')) as Record<string, unknown>;
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(out.name).toBe('kit');
    expect(Object.keys(out)).toEqual(['name', '__proto__']);
  });
});
