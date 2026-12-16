import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  LicenceManager,
  RuntimeConfig,
  createLicenceManager,
  createMemoryRepositories,
  decodeOfflineLicence,
  maskLicenceKey,
  parseBuildInfo,
  verifyOfflineLicence,
  type LicenceApi,
  type OfflineLicence,
} from '../src/index';

// A test key pair made for these tests only; no real licence key is in this repository.
const T0 = Date.parse('2026-12-16T12:00:00.000Z');
const DAY = 86_400_000;
const SECRET = 'offline-licence-test-secret-0123456789abcdef';

function keyPair(kid: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { kid, privateKey, entry: `${kid}:${publicKey.export({ format: 'jwk' }).x}` };
}
const RW = keyPair('rw1');
const OTHER = keyPair('rw1'); // same kid, different key: what an operator signing their own licence would make

function issue(over: Partial<OfflineLicence> = {}, key: KeyObject = RW.privateKey): string {
  const payload: OfflineLicence = {
    v: 1,
    kid: 'rw1',
    id: 'ord_1001',
    item: { id: 'itm_rw1_commercial', title: 'RenderWeld 1 Commercial' },
    tier: 'commercial',
    licensee: 'Example Studio',
    issuedAt: new Date(T0 - DAY).toISOString(),
    expiresAt: null,
    ...over,
  };
  const body = `RWL1.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  return `${body}.${sign(null, Buffer.from(body), key).toString('base64url')}`;
}

/** A licence API that fails the test if anything calls it: offline licences never use the network. */
const noNetwork: LicenceApi = {
  validate: () => Promise.reject(new Error('the licence server was called')),
  activate: () => Promise.reject(new Error('the licence server was called')),
  deactivate: () => Promise.reject(new Error('the licence server was called')),
};

const check = (token: string, over: { publicKeys?: string[]; instanceId?: string; now?: number } = {}) =>
  verifyOfflineLicence(token, { publicKeys: over.publicKeys ?? [RW.entry], instanceId: over.instanceId ?? 'rf-a', now: over.now ?? T0 });

describe('verifyOfflineLicence', () => {
  it('OFL-1 a licence signed with a trusted key is valid and answers like the licence server', () => {
    const a = check(issue());
    expect(a).toMatchObject({
      valid: true,
      reason: null,
      item: { id: 'itm_rw1_commercial', title: 'RenderWeld 1 Commercial' },
      key: { activations: 1, activationLimit: null, expiresAt: null },
      offline: { id: 'ord_1001', tier: 'commercial', licensee: 'Example Studio' },
    });
  });

  it('OFL-2 a licence signed with any other key is refused, even with the trusted kid', () => {
    expect(check(issue({}, OTHER.privateKey)).reason).toBe('offline_bad_signature');
    expect(check(issue(), { publicKeys: [] }).reason).toBe('offline_untrusted');
    expect(check(issue({ kid: 'rw9' })).reason).toBe('offline_untrusted');
  });

  it('OFL-3 changing any byte of the payload breaks the signature', () => {
    const t = issue({ tier: 'personal' });
    const [, payload, sig] = t.split('.');
    const forged = JSON.parse(Buffer.from(payload!, 'base64url').toString());
    forged.tier = 'commercial';
    const tampered = `RWL1.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${sig}`;
    expect(check(tampered)).toMatchObject({ valid: false, reason: 'offline_bad_signature' });
    expect(check(tampered).offline).toBeUndefined();
  });

  it('OFL-4 expiry, start date and instance binding', () => {
    expect(check(issue({ expiresAt: new Date(T0 - 1).toISOString() })).reason).toBe('expired');
    expect(check(issue({ expiresAt: new Date(T0 + DAY).toISOString() })).valid).toBe(true);
    expect(check(issue({ notBefore: new Date(T0 + DAY).toISOString() })).reason).toBe('not_yet');
    const bound = issue({ instances: ['rf-a', 'rf-b'] });
    expect(check(bound, { instanceId: 'rf-b' })).toMatchObject({ valid: true, key: { activationLimit: 2 } });
    expect(check(bound, { instanceId: 'rf-c' }).reason).toBe('offline_wrong_instance');
  });

  it('OFL-5 malformed licences and unknown fields are refused', () => {
    for (const bad of ['RWL1.', 'RWL1.abc', 'RWL1.a.b.c', `RWL1.${Buffer.from('{}').toString('base64url')}.AAAA`, 'RWL1.!!!.???']) {
      expect(check(bad).reason).toBe('offline_malformed');
    }
    expect(check(issue({ extra: 1 } as Partial<OfflineLicence>)).reason).toBe('offline_malformed');
    expect(decodeOfflineLicence(issue())?.id).toBe('ord_1001');
    expect(maskLicenceKey(issue())).toBe('RWL1.*****');
  });
});

function manager(token: string, over: { publicKeys?: string[]; itemIds?: string[]; clock?: { t: number } } = {}) {
  const clock = over.clock ?? { t: T0 };
  return {
    clock,
    m: new LicenceManager({
      repo: createMemoryRepositories().licence,
      api: noNetwork,
      key: () => ({ value: token, source: 'env (RENDERWELD_LICENCE_KEY)' }),
      mode: 'required',
      graceDays: 14,
      licenceServer: { url: 'https://licence.example.test', orgId: 'org123456' },
      now: () => clock.t,
      timers: false,
      sealSecret: SECRET,
      newInstanceId: () => 'rf-a',
      publicKeys: over.publicKeys ?? [RW.entry],
      itemIds: over.itemIds,
    }),
  };
}

describe('LicenceManager with an offline licence', () => {
  it('OFL-6 activates and renders with no network at all; get_licence shows the offline licence', async () => {
    const { m } = manager(issue());
    await m.init();
    const r = await m.activateNow();
    expect(r).toMatchObject({ status: 'valid', renderAllowed: true, key: 'RWL1.*****', offline: { tier: 'commercial', id: 'ord_1001' } });
    await expect(m.assertRenderAllowed()).resolves.toBeUndefined();
  });

  it('OFL-7 an expiring licence stops at the next daily check, without a grace period', async () => {
    const { m, clock } = manager(issue({ expiresAt: new Date(T0 + DAY / 2).toISOString() }));
    await m.init();
    expect((await m.check('start')).status).toBe('valid');
    clock.t = T0 + DAY;
    const r = await m.check('scheduled');
    expect(r).toMatchObject({ status: 'invalid', reason: 'expired', renderAllowed: false });
    expect(r.fix).toMatch(/Renew/);
  });

  it('OFL-8 a forged or foreign licence is refused with a fix; the major-version item check still applies', async () => {
    const forged = manager(issue({}, OTHER.privateKey));
    await forged.m.init();
    expect(await forged.m.activateNow()).toMatchObject({ status: 'invalid', reason: 'offline_bad_signature', renderAllowed: false });
    const wrongItem = manager(issue(), { itemIds: ['itm_rw2_commercial'] });
    await wrongItem.m.init();
    expect((await wrongItem.m.activateNow()).reason).toBe('wrong_version');
  });

  it('OFL-9 deactivate stops it here without calling the licence server; activate brings it back', async () => {
    const { m } = manager(issue());
    await m.init();
    await m.activateNow();
    expect(await m.deactivate()).toMatchObject({ status: 'invalid', reason: 'deactivated' });
    expect((await m.activateNow()).status).toBe('valid');
  });
});

describe('which public keys a build trusts', () => {
  const env = (extra: Record<string, string> = {}) => ({ RENDERWELD_SECRET_KEY: SECRET, RENDERWELD_LICENCE_KEY: issue(), ...extra });

  it('OFL-10 a dev build takes them from RENDERWELD_LICENCE_PUBLIC_KEYS', async () => {
    const settings = new RuntimeConfig(createMemoryRepositories(), { env: env({ RENDERWELD_LICENCE_PUBLIC_KEYS: RW.entry }) });
    await settings.load();
    const lic = createLicenceManager(settings, createMemoryRepositories(), { api: noNetwork, timers: false, log: () => {} });
    await lic.init();
    expect((await lic.activateNow()).status).toBe('valid');
  });

  it('OFL-11 a release build trusts only the keys it was built with; an operator cannot add their own', async () => {
    const locked = { 'licence.mode': 'required', 'licence.serverUrl': 'https://licence.example.test', 'licence.orgId': 'org123456' };
    // No key fixed by the build: offline licences are refused, and RENDERWELD_LICENCE_PUBLIC_KEYS is not used.
    const bare = new RuntimeConfig(createMemoryRepositories(), { env: env({ RENDERWELD_LICENCE_PUBLIC_KEYS: RW.entry }), build: parseBuildInfo({ edition: 'release', locked }) });
    await bare.load();
    const refused = createLicenceManager(bare, createMemoryRepositories(), { api: noNetwork, timers: false, log: () => {} });
    await refused.init();
    expect((await refused.activateNow()).reason).toBe('offline_untrusted');
    // Fixed by the build: valid, and the environment cannot change the list.
    const build = parseBuildInfo({ edition: 'release', locked: { ...locked, 'licence.publicKeys': [RW.entry] } });
    const ok = new RuntimeConfig(createMemoryRepositories(), { env: env(), build });
    await ok.load();
    const lic = createLicenceManager(ok, createMemoryRepositories(), { api: noNetwork, timers: false, log: () => {} });
    await lic.init();
    expect((await lic.activateNow()).status).toBe('valid');
    expect(() => new RuntimeConfig(createMemoryRepositories(), { env: env({ RENDERWELD_LICENCE_PUBLIC_KEYS: OTHER.entry }), build })).toThrow(/licence\.publicKeys.*fixed by this release build/);
  });
});
