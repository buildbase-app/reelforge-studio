#!/usr/bin/env node
// Make the Ed25519 key pair that signs offline licences (packages/core/src/licence-offline.ts).
//
//   node scripts/licence/keygen.mjs --kid rw1 --out /secure/place/renderweld-licence-rw1.pem
//
// Writes the PRIVATE key to --out (mode 0600; never commit it, never put it in an image or CI log) and
// prints the public entry for licence.publicKeys / the Dockerfile build arg LICENCE_PUBLIC_KEYS.
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { kid: { type: 'string' }, out: { type: 'string' } } });
if (!values.kid || !/^[A-Za-z0-9_-]{1,32}$/.test(values.kid) || !values.out) {
  console.error('usage: keygen.mjs --kid <1-32 of A-Z a-z 0-9 _ -> --out <private key file outside the repository>');
  process.exit(2);
}
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
writeFileSync(values.out, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
console.log(`${values.kid}:${publicKey.export({ format: 'jwk' }).x}`);
console.error(`private key written to ${values.out} (keep it offline; anyone with it can issue licences)`);
