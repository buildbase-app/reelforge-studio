#!/usr/bin/env node
// Issue an offline licence (RWL1.…) signed with a private key from keygen.mjs.
//
//   node scripts/licence/sign.mjs --key /secure/place/renderweld-licence-rw1.pem --kid rw1 \
//     --id ord_123 --item-id itm_renderweld1_commercial --item-title "RenderWeld 1 Commercial" \
//     --tier commercial [--licensee "Example Ltd"] [--expires 2027-12-31T00:00:00Z] [--not-before …] \
//     [--instance rf-… --instance rf-…]
//
// Prints the licence on one line; the buyer sets it as RENDERWELD_LICENCE_KEY (or _FILE, or activate_licence).
// The fields are those of OfflineLicenceSchema in packages/core/src/licence-offline.ts.
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

export function issueLicence(payload, privateKeyPem) {
  const body = `RWL1.${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}`;
  const sig = sign(null, Buffer.from(body, 'utf8'), createPrivateKey(privateKeyPem));
  return `${body}.${sig.toString('base64url')}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: {
      key: { type: 'string' },
      kid: { type: 'string' },
      id: { type: 'string' },
      'item-id': { type: 'string' },
      'item-title': { type: 'string' },
      tier: { type: 'string' },
      licensee: { type: 'string' },
      expires: { type: 'string' },
      'not-before': { type: 'string' },
      instance: { type: 'string', multiple: true },
    },
  });
  const missing = ['key', 'kid', 'id', 'item-id', 'item-title', 'tier'].filter((k) => !values[k]);
  if (missing.length || !['personal', 'commercial'].includes(values.tier)) {
    console.error(`missing or wrong: ${missing.join(', ') || 'tier (personal or commercial)'}; see the header of this file`);
    process.exit(2);
  }
  const iso = (v) => (v ? new Date(v).toISOString() : undefined);
  const payload = {
    v: 1,
    kid: values.kid,
    id: values.id,
    item: { id: values['item-id'], title: values['item-title'] },
    tier: values.tier,
    ...(values.licensee ? { licensee: values.licensee } : {}),
    issuedAt: new Date().toISOString(),
    ...(values['not-before'] ? { notBefore: iso(values['not-before']) } : {}),
    expiresAt: iso(values.expires) ?? null,
    ...(values.instance?.length ? { instances: values.instance } : {}),
  };
  console.log(issueLicence(payload, readFileSync(values.key, 'utf8')));
}
