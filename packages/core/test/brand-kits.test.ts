import { describe, expect, it } from 'vitest';
import { BrandKitStore, createMemoryRepositories, notFound, type StoredAsset } from '../src/index';

/**
 * Brand kits (#296): versioned per workspace, every asset id a stored file of the caller's workspace of the right
 * kind and shared by its projects, end card props checked against the template, contrast warnings on save.
 */
const asset = (id: string, mediaType: StoredAsset['mediaType'], projects?: string[]): StoredAsset => ({
  id,
  sha256: '0'.repeat(64),
  bytes: 10,
  contentType: mediaType === 'image' ? 'image/png' : 'font/ttf',
  mediaType,
  createdAt: '2026-01-01T00:00:00.000Z',
  source: 'upload',
  ...(projects ? { metadata: { projects } } : {}),
});
const LOGO = 'ast-00000000000000a1';
const FONT = 'ast-00000000000000f1';
const OF_PROJECT = 'ast-00000000000000b1';
const files = new Map([
  [LOGO, asset(LOGO, 'image')],
  [FONT, asset(FONT, 'font')],
  [OF_PROJECT, asset(OF_PROJECT, 'image', ['launch'])],
]);
let tick = 0;
const store = (repos = createMemoryRepositories()) =>
  new BrandKitStore(repos.brandKits, {
    asset: async (id) => files.get(id) ?? Promise.reject(notFound('asset', id)),
    now: () => new Date(Date.parse('2026-02-01T00:00:00.000Z') + tick++ * 1000),
  });
const ACME = {
  name: 'Acme',
  theme: { colors: { background: '#101418', text: '#f4f1ea', accent: '#e4572e' }, fontFamily: 'Acme Sans, Inter, sans-serif' },
  logos: { onDark: { asset: LOGO, safeSpace: 0.5 } },
  fonts: [{ asset: FONT, licenseNote: 'SIL OFL 1.1' }],
  voice: { provider: 'elevenlabs', voiceId: 'v-acme', tone: 'friendly' },
  endCard: { template: 'cta-end-card', props: { headline: 'Try Acme today', action: 'acme.example', mark: { asset: 'brand-logo' } } },
  rules: { allowedColors: ['#101418', '#f4f1ea', '#e4572e'], minLogoSize: 8, requireEndCard: true, bannedWords: ['cheap'] },
};

describe('BRANDKIT-STORE (#296)', () => {
  it('creates version 1 with a server id, and each update is a new version; older versions stay readable', async () => {
    const s = store();
    const { brandKit: v1, warnings } = await s.create(ACME);
    expect(warnings).toEqual([]);
    expect(v1).toMatchObject({ id: expect.stringMatching(/^bk_[0-9a-z]+$/), version: 1, latestVersion: 1, status: 'active', name: 'Acme' });
    // The end card's props come back with the template's defaults filled in.
    expect(v1.endCard?.props).toMatchObject({ mark: { asset: 'brand-logo', size: 14 } });
    const { brandKit: v2 } = await s.update(v1.id, { theme: { colors: { accent: '#f4f1ea' } }, musicMood: 'warm acoustic', rules: { bannedWords: null } });
    expect(v2).toMatchObject({ version: 2, latestVersion: 2, musicMood: 'warm acoustic', theme: { colors: { background: '#101418', accent: '#f4f1ea' } } });
    expect(v2.rules).toEqual({ allowedColors: ACME.rules.allowedColors, minLogoSize: 8, requireEndCard: true });
    const old = await s.get(v1.id, 1);
    expect(old).toMatchObject({ version: 1, latestVersion: 2, theme: { colors: { accent: '#e4572e' } }, rules: { bannedWords: ['cheap'] } });
    await expect(s.get(v1.id, 3)).rejects.toMatchObject({ code: 'not_found', status: 404 });
    // A stale expectedVersion is refused, and nothing is saved.
    await expect(s.update(v1.id, { name: 'Acme 2' }, 1)).rejects.toMatchObject({ code: 'version_conflict', status: 409 });
    expect((await s.get(v1.id)).version).toBe(2);
    // The server owns id, version and status.
    await expect(s.update(v1.id, { status: 'archived' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(s.create({ ...ACME, id: 'bk_mine0001' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('archives and restores; archived kits leave the default list and stay readable', async () => {
    const s = store();
    const a = (await s.create({ name: 'A' })).brandKit;
    const b = (await s.create({ name: 'B' })).brandKit;
    expect((await s.list()).brandKits.map((k) => k.name)).toEqual(['B', 'A']);
    expect(await s.setStatus(a.id, 'archived')).toMatchObject({ status: 'archived', version: 1 });
    expect((await s.list()).brandKits.map((k) => k.id)).toEqual([b.id]);
    expect((await s.list({ includeArchived: true })).brandKits.map((k) => k.id)).toEqual([b.id, a.id]);
    expect((await s.get(a.id)).status).toBe('archived');
    expect((await s.setStatus(a.id, 'active')).status).toBe('active');
    // Pages walk with a cursor bound to the filter.
    const p1 = await s.list({ limit: 1 });
    expect(p1.brandKits).toHaveLength(1);
    expect((await s.list({ limit: 1, cursor: p1.nextCursor })).brandKits.map((k) => k.id)).toEqual([a.id]);
    await expect(s.list({ limit: 1, cursor: p1.nextCursor, includeArchived: true })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('refuses asset ids that are not a shared stored file of this workspace of the right kind, at their paths', async () => {
    const s = store();
    const err = await s
      .create({ name: 'Bad', logos: { onLight: { asset: 'ast-0000000000000999' }, onDark: { asset: OF_PROJECT } }, fonts: [{ asset: LOGO }] })
      .catch((e: { code: string; details: { issues: Array<{ path: string; message: string }> } }) => e);
    expect(err).toMatchObject({ code: 'invalid_manifest' });
    const issues = (err as { details: { issues: Array<{ path: string; message: string }> } }).details.issues;
    expect(issues.map((i) => i.path)).toEqual(['logos.onLight.asset', 'logos.onDark.asset', 'fonts.0.asset']);
    expect(issues[0]!.message).toMatch(/no stored asset .* in this workspace/);
    expect(issues[1]!.message).toMatch(/belongs to project "launch"/);
    expect(issues[2]!.message).toMatch(/is image, expected a font/);
  });

  it('checks the end card against its template, and the fields against the schema', async () => {
    const s = store();
    await expect(s.create({ name: 'E', endCard: { template: 'cta-end-card', props: { headline: 'x' } } })).rejects.toMatchObject({
      code: 'invalid_manifest',
      details: { issues: [{ path: 'endCard.props.action', message: expect.any(String) }] },
    });
    await expect(s.create({ name: 'E', endCard: { template: 'big-number', props: {} } })).rejects.toMatchObject({ details: { issues: [{ path: 'endCard.template' }] } });
    await expect(s.create({ name: 'C', theme: { colors: { accent: 'red' } } })).rejects.toMatchObject({ details: { issues: [{ path: 'theme.colors.accent' }] } });
    // Text is plain: control characters are refused; markup is stored as the text it is (never placed into markup).
    await expect(s.create({ name: 'A\u0007B' })).rejects.toMatchObject({ details: { issues: [{ path: 'name' }] } });
    expect((await s.create({ name: '<svg onload=alert(1)>' })).brandKit.name).toBe('<svg onload=alert(1)>');
    // Theme tokens keep their safe character set (fontFamily goes into CSS).
    await expect(s.create({ name: 'F', theme: { fontFamily: 'x;}</style><script>' } })).rejects.toMatchObject({ details: { issues: [{ path: 'theme.fontFamily' }] } });
  });

  it('warns about text under the contrast minimum and palette colours outside allowedColors', async () => {
    const { warnings } = await store().create({
      name: 'Low',
      theme: { colors: { background: '#ffffff', surface: '#f0f0f0', text: '#999999', accent: '#00ff00' } },
      rules: { allowedColors: ['#ffffff', '#f0f0f0', '#999999'] },
    });
    expect(warnings.map((w) => w.path)).toEqual(['theme.colors.text', 'theme.colors.text', 'theme.colors.accent']);
    expect(warnings[0]!.message).toMatch(/contrast of 2\.84:1, under 4\.5:1/);
  });

  it('keeps workspaces apart: another workspace reads the id as not found', async () => {
    const repos = createMemoryRepositories();
    const a = (await store(repos).create({ name: 'Mine' })).brandKit;
    const other = store(createMemoryRepositories('ws-other'));
    await expect(other.get(a.id)).rejects.toMatchObject({ code: 'not_found', status: 404 });
    await expect(other.update(a.id, { name: 'x' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(other.setStatus(a.id, 'archived')).rejects.toMatchObject({ code: 'not_found' });
    expect((await other.list()).brandKits).toEqual([]);
  });
});
