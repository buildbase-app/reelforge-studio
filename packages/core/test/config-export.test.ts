import { describe, expect, it } from 'vitest';
import { ApiError, CONFIG_EXPORT_KIND, RuntimeConfig, SETTINGS, createMemoryRepositories, type ConfigExport } from '../src/index';

/**
 * Configuration export and import (#290): the document never holds a secret, the import's dry run says what it would
 * do key by key with update_config's validation, and applying is all or nothing.
 */
const KEY = 'config-export-test-secret-key-0123456789abcdef';
const VERSION = '9.9.9-test';

/** A value of the setting's own type that contains `mark`, so a leak can be found with a plain search. */
function canaryFor(def: (typeof SETTINGS)[number], mark: string): string {
  const candidates = [
    `${mark}${mark}`,
    `rf_${mark}${mark}`,
    `postgres://u:${mark}@db.example.com/${mark}`,
    `redis://:${mark}@redis.example.com:6379`,
    `x-k=${mark}`,
    JSON.stringify({ type: 'service_account', private_key: mark, client_email: `${mark}@x.iam.gserviceaccount.com` }),
  ];
  const v = candidates.find((c) => def.schema.safeParse(c).success);
  if (!v) throw new Error(`no canary value fits ${def.key}`);
  return v;
}

const fresh = async (env: NodeJS.ProcessEnv = { RENDERWELD_SECRET_KEY: KEY }) => {
  const rc = new RuntimeConfig(createMemoryRepositories(), { env });
  await rc.load();
  return rc;
};

describe('configuration export (#290)', () => {
  it('CFG-EXP-01 no secret reaches the export: every secret setting from the environment and at runtime is left out', async () => {
    const secrets = SETTINGS.filter((d) => d.secret);
    expect(secrets.length).toBeGreaterThan(20);
    const env: NodeJS.ProcessEnv = {};
    secrets.forEach((d, i) => (env[d.env] = canaryFor(d, `envcanary${i}q7z3w1v5u8t2s6r4p0n`)));
    const rc = await fresh(env);
    // Runtime secrets set over update_config win over the environment's; each one is another canary.
    const runtimeSecrets = secrets.filter((d) => d.scope === 'runtime');
    await rc.update(Object.fromEntries(runtimeSecrets.map((d, i) => [d.key, canaryFor(d, `rtcanary${i}k2m4n6p8r0t2v4x6z8`)])));
    await rc.setProviderValues({ SOME_PLUGIN_TOKEN: 'plugcanary-0123456789abcdef' }, 'someplugin');
    // And a non-secret runtime value, which must be exported.
    await rc.update({ 'limits.renderConcurrency': 3 });

    const doc = rc.exportDocument(VERSION);
    const text = JSON.stringify(doc);
    expect(text).not.toMatch(/envcanary|rtcanary|plugcanary/);
    expect(doc.settings).toEqual({ 'limits.renderConcurrency': 3 });
    expect(doc.secretsOmitted.sort()).toEqual([...runtimeSecrets.map((d) => d.key), 'provider:SOME_PLUGIN_TOKEN'].sort());
    // Start-up secrets are listed read-only with where they come from, as "set".
    const secretKey = doc.fileAndEnv.find((e) => e.key === 'security.secretKey');
    expect(secretKey).toMatchObject({ scope: 'startup', source: 'env', origin: 'RENDERWELD_SECRET_KEY', value: 'set' });
    expect(doc).toMatchObject({ kind: CONFIG_EXPORT_KIND, schemaVersion: 1, serverVersion: VERSION, edition: expect.any(String), exportedAt: expect.any(String) });
  });

  it('CFG-EXP-02 the dry run answers added, changed, unchanged and refused, and changes nothing', async () => {
    const rc = await fresh();
    await rc.update({ 'limits.renderConcurrency': 2, 'limits.rateLimitPerMinute': 50, 'logging.level': 'warn' });
    const doc: ConfigExport = {
      ...rc.exportDocument(VERSION),
      settings: {
        'limits.renderConcurrency': 2, // unchanged
        'limits.rateLimitPerMinute': 70, // changed
        'logging.level': null, // changed: cleared
        'limits.maxJsonBytes': 2_000_000, // added
        'server.port': 8080, // start-up only
        'licence.key': 'ABCDE-FGHJK', // secret
        'limits.nope': 1, // unknown
        'limits.inflightWaitMs': 'soon', // invalid
      },
    };
    const before = JSON.stringify(rc.report().settings);
    const plan = rc.planImport(doc, VERSION);
    expect(plan.diff.unchanged).toEqual([{ key: 'limits.renderConcurrency', value: 2 }]);
    expect(plan.diff.changed).toEqual([
      { key: 'limits.rateLimitPerMinute', from: 50, to: 70 },
      { key: 'logging.level', from: 'warn', to: null },
    ]);
    expect(plan.diff.added).toEqual([{ key: 'limits.maxJsonBytes', to: 2_000_000 }]);
    const refused = Object.fromEntries(plan.diff.refused.map((r) => [r.key, r.code]));
    expect(refused).toEqual({ 'server.port': 'startup_only', 'licence.key': 'secret_not_imported', 'limits.nope': 'unknown_setting', 'limits.inflightWaitMs': 'invalid_value' });
    expect(plan.diff.refused.find((r) => r.key === 'server.port')!.reason).toContain('RENDERWELD_PORT');
    expect(plan.diff.refused.find((r) => r.key === 'licence.key')!.reason).not.toContain('ABCDE');
    expect(JSON.stringify(rc.report().settings)).toBe(before);
  });

  it('CFG-EXP-03 a round trip to another server copies the runtime layer; documents of another kind or a newer version are refused', async () => {
    const a = await fresh();
    await a.update({ 'limits.renderConcurrency': 4, 'server.allowedHosts': ['studio.example.com'], 'logging.level': 'debug' });
    const doc = a.exportDocument(VERSION);
    const b = await fresh();
    const plan = b.planImport(JSON.parse(JSON.stringify(doc)), VERSION);
    expect(plan.diff.refused).toEqual([]);
    await b.update(plan.patch);
    expect(b.exportDocument(VERSION).settings).toEqual(doc.settings);
    expect(b.planImport(doc, VERSION).diff.unchanged).toHaveLength(3);

    const code = (d: unknown) => {
      try {
        b.planImport(d, VERSION);
        return 'accepted';
      } catch (e) {
        return (e as ApiError).code;
      }
    };
    expect(code({ ...doc, kind: 'something-else' })).toBe('bad_request');
    expect(code({ ...doc, schemaVersion: 2 })).toBe('unsupported_config_version');
    expect(code({ ...doc, settings: [] })).toBe('bad_request');
    expect(code(null)).toBe('bad_request');
    expect(b.planImport({ ...doc, serverVersion: '0.0.1' }, VERSION).warnings[0]).toContain('0.0.1');
  });
});
