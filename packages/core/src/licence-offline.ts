import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import type { LicenceAnswer } from './licence';

/**
 * Offline licences (#953, D-028's "signed licence file", D-038 follow-up 1).
 *
 * An offline licence is a signed token the seller issues once:
 *
 *   RWL1.<base64url(JSON payload)>.<base64url(Ed25519 signature of "RWL1.<payload part>")>
 *
 * It goes where an online key goes (RENDERWELD_LICENCE_KEY, RENDERWELD_LICENCE_KEY_FILE,
 * activate_licence) and is checked on this machine against the public keys in
 * `licence.publicKeys`, so rendering never needs the network: no licence server,
 * no proxy, no firewall rule. A release image takes those public keys only from
 * its build (build-info.json, build arg LICENCE_PUBLIC_KEYS), so an operator
 * cannot add a key of their own and sign their own licence.
 *
 * The private key never goes into this repository or the image: the seller signs
 * with scripts/licence/sign.mjs on their own machine.
 */

export const OFFLINE_LICENCE_PREFIX = 'RWL1.';

/** Why an offline licence does not work (besides `expired` and `not_yet`, shared with the online check). */
export const OFFLINE_LICENCE_REASONS = ['offline_malformed', 'offline_untrusted', 'offline_bad_signature', 'offline_wrong_instance'] as const;

const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const time = z.iso.datetime({ offset: true });

/** What an offline licence says. Strict: an unknown field is refused, not ignored. */
export const OfflineLicenceSchema = z
  .object({
    v: z.literal(1),
    /** Which of the trusted public keys signed it (`<kid>:<key>` in licence.publicKeys). */
    kid: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),
    /** The licence's own id (the order or key id at the seller). */
    id,
    /** The product bought, as in an online answer: checked against licence.itemIds (D-142). */
    item: z.object({ id, title: z.string().min(1).max(200) }).strict(),
    tier: z.enum(['personal', 'commercial']),
    licensee: z.string().min(1).max(200).optional(),
    issuedAt: time,
    notBefore: time.optional(),
    /** null: never expires (D-144: a key covers its major version and never expires). */
    expiresAt: time.nullable(),
    /** Instance ids (`renderweld licence status`) it may run on; absent: any deployment. */
    instances: z.array(id).min(1).max(1000).optional(),
  })
  .strict();

export type OfflineLicence = z.output<typeof OfflineLicenceSchema>;

export function isOfflineLicence(key: string | undefined): boolean {
  return Boolean(key?.trim().startsWith(OFFLINE_LICENCE_PREFIX));
}

/** One entry of licence.publicKeys: `<kid>:<base64url of the raw 32-byte Ed25519 public key>`. */
export const PUBLIC_KEY_ENTRY = /^[A-Za-z0-9_-]{1,32}:[A-Za-z0-9_-]{43}$/;

function publicKeys(entries: readonly string[]): Map<string, KeyObject> {
  const keys = new Map<string, KeyObject>();
  for (const entry of entries) {
    if (!PUBLIC_KEY_ENTRY.test(entry)) continue;
    const [kid, x] = entry.split(':') as [string, string];
    try {
      keys.set(kid, createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' }));
    } catch {
      // not a valid Ed25519 point: ignored, like an unknown kid
    }
  }
  return keys;
}

function b64url(part: string): Buffer | undefined {
  return /^[A-Za-z0-9_-]+$/.test(part) ? Buffer.from(part, 'base64url') : undefined;
}

/** Read an offline licence without checking its signature (for messages). */
export function decodeOfflineLicence(token: string): OfflineLicence | undefined {
  const parts = token.trim().slice(OFFLINE_LICENCE_PREFIX.length).split('.');
  if (parts.length !== 2) return undefined;
  try {
    const r = OfflineLicenceSchema.safeParse(JSON.parse(b64url(parts[0]!)?.toString('utf8') ?? ''));
    return r.success ? r.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Check an offline licence on this machine and answer like the licence server
 * would (LicenceAnswer), so the rest of the licence module treats both the same.
 * No network.
 */
export function verifyOfflineLicence(token: string, opts: { publicKeys: readonly string[]; instanceId: string; now: number }): LicenceAnswer {
  const refuse = (reason: string, lic?: OfflineLicence): LicenceAnswer => ({ valid: false, reason, ...(lic ? describe(lic, opts.instanceId) : {}) });
  const t = token.trim();
  const parts = t.slice(OFFLINE_LICENCE_PREFIX.length).split('.');
  const payload = parts.length === 2 ? b64url(parts[0]!) : undefined;
  const sig = parts.length === 2 ? b64url(parts[1]!) : undefined;
  const lic = payload && sig ? decodeOfflineLicence(t) : undefined;
  if (!lic || !sig) return refuse('offline_malformed');
  const key = publicKeys(opts.publicKeys).get(lic.kid);
  if (!key) return refuse('offline_untrusted');
  const signed = Buffer.from(`${OFFLINE_LICENCE_PREFIX}${parts[0]}`, 'utf8');
  if (sig.length !== 64 || !verify(null, signed, key, sig)) return refuse('offline_bad_signature');
  if (lic.notBefore && Date.parse(lic.notBefore) > opts.now) return refuse('not_yet', lic);
  if (lic.expiresAt && Date.parse(lic.expiresAt) <= opts.now) return refuse('expired', lic);
  if (lic.instances && !lic.instances.includes(opts.instanceId)) return refuse('offline_wrong_instance', lic);
  return { valid: true, reason: null, ...describe(lic, opts.instanceId) };
}

function describe(lic: OfflineLicence, instanceId: string): Omit<LicenceAnswer, 'valid' | 'reason'> {
  return {
    key: { status: 'active', activations: 1, activationLimit: lic.instances?.length ?? null, expiresAt: lic.expiresAt },
    item: { id: lic.item.id, title: lic.item.title },
    instance: { instance: instanceId, activatedAt: lic.issuedAt },
    offline: { id: lic.id, tier: lic.tier, issuedAt: lic.issuedAt, ...(lic.licensee ? { licensee: lic.licensee } : {}) },
  };
}
