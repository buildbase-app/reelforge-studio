import { describe, expect, it } from 'vitest';
import {
  BUILTIN_CATALOG,
  BUILTIN_THEMES,
  applyBrandKit,
  brandKitTheme,
  brandRuleIssues,
  logoForBackground,
  mergeTokens,
  parseProject,
  tagsToSpaces,
  type BrandFile,
  type BrandKit,
  type Project,
} from '../src/index';

/** #296: a project that names a brand kit, resolved and checked (pure; the server passes the kit and its files). */
const LOGO_DARK = 'ast-00000000000000d1';
const LOGO_LIGHT = 'ast-00000000000000e1';
const FONT = 'ast-00000000000000f1';
const file = (sha: string): BrandFile => ({ sha256: sha.repeat(64), contentType: 'image/png', bytes: 10, license: { name: 'user-provided', redistributable: false } });
const files = new Map([
  [LOGO_DARK, file('a')],
  [LOGO_LIGHT, file('b')],
  [FONT, { ...file('c'), contentType: 'font/ttf' }],
]);
const kit = (over: Partial<BrandKit> = {}): BrandKit => ({
  id: 'bk_test000001',
  version: 3,
  latestVersion: 3,
  status: 'active',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  name: 'Acme',
  theme: { colors: { background: '#101418', text: '#f4f1ea', accent: '#e4572e' }, fontFamily: 'Acme Sans, Inter, sans-serif', motionSpeed: 1.2 },
  logos: { onLight: { asset: LOGO_LIGHT }, onDark: { asset: LOGO_DARK } },
  fonts: [{ asset: FONT }],
  ...over,
});
function project(over: Record<string, unknown> = {}): Project {
  const r = parseProject({
    schemaVersion: '0.2',
    projectId: 'p',
    title: 'P',
    output: { width: 1080, height: 1920, fps: 30, format: 'mp4' },
    brandKit: { id: 'bk_test000001' },
    scenes: [
      { id: 'a', engine: 'html', template: 'html-title', durationSeconds: 3, props: { headline: 'Hello' } },
      { id: 'b', engine: 'html', template: 'logo-reveal', durationSeconds: 3, props: { mark: { asset: 'brand-logo' } } },
    ],
    ...over,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.project;
}

describe('BRANDKIT-PROJECT a project naming a kit (#296)', () => {
  it('may use the kit assets without listing them; other unknown ids are still refused', () => {
    expect(project().brandKit).toEqual({ id: 'bk_test000001' });
    const r = parseProject({ ...project(), scenes: [{ id: 'b', engine: 'html', template: 'logo-reveal', durationSeconds: 3, props: { mark: { asset: 'not-there' } } }] });
    expect(r.ok).toBe(false);
    // Without a kit, brand-logo is an unknown asset like any other.
    const { brandKit: _k, ...noKit } = project();
    expect(parseProject(noKit).ok).toBe(false);
    expect(parseProject({ ...project(), brandKit: { id: 'acme' } }).ok).toBe(false);
  });

  it("lays the kit's tokens under the project's inline tokens, over the project's base theme", () => {
    expect(brandKitTheme('midnight', kit())).toEqual({ base: 'midnight', tokens: kit().theme });
    const t = brandKitTheme({ base: 'default', tokens: { colors: { accent: '#ffffff' }, motionSpeed: 2 } }, kit());
    expect(t).toEqual({ base: 'default', tokens: { colors: { background: '#101418', text: '#f4f1ea', accent: '#ffffff' }, fontFamily: 'Acme Sans, Inter, sans-serif', motionSpeed: 2 } });
    expect(brandKitTheme('default', kit({ theme: undefined }))).toBe('default');
  });

  it('adds the logos and fonts as manifest assets with their hashes, picks the logo for the background, pins the version', () => {
    const { project: p, issues } = applyBrandKit(project(), kit(), { files, background: '#101418', catalog: BUILTIN_CATALOG });
    expect(issues).toEqual([]);
    expect(p.brandKit).toEqual({ id: 'bk_test000001', version: 3 });
    expect(p.assets.map((a) => [a.id, a.uri])).toEqual([
      ['brand-logo', `asset://${LOGO_DARK}`],
      ['brand-logo-on-light', `asset://${LOGO_LIGHT}`],
      ['brand-logo-on-dark', `asset://${LOGO_DARK}`],
      ['brand-font-1', `asset://${FONT}`],
    ]);
    expect(p.assets[0]).toMatchObject({ sha256: 'a'.repeat(64), mediaType: 'image', license: { name: 'user-provided' } });
    // A light background gets the logo made for light backgrounds; a kit with one logo uses it on both.
    expect(applyBrandKit(project(), kit(), { files, background: '#fafafa' }).project.assets[0]!.uri).toBe(`asset://${LOGO_LIGHT}`);
    expect(logoForBackground({ logos: { onLight: { asset: LOGO_LIGHT } } }, '#000000')).toBe('onLight');
    expect(logoForBackground({ logos: { onLight: { asset: LOGO_LIGHT } } }, '#000000', 'on-dark')).toBeNull();
    // The parsed result is still a valid manifest.
    expect(parseProject(p).ok).toBe(true);
  });

  it('reports a project asset that takes a kit id, and a kit file gone from the store', () => {
    const own = project({ assets: [{ id: 'brand-logo', uri: 'asset://ast-0000000000000123', mediaType: 'image' }] });
    expect(applyBrandKit(own, kit(), { files }).issues).toEqual([{ path: 'assets.0.id', message: expect.stringMatching(/the brand kit provides; rename/) }]);
    const gone = applyBrandKit(project(), kit(), { files: new Map([[LOGO_DARK, file('a')]]), background: '#101418' });
    expect(gone.issues.map((i) => i.message)).toEqual([expect.stringMatching(/logos.onLight .* no longer in this workspace/), expect.stringMatching(/fonts.0 .* no longer/)]);
  });

  it('puts the watermark on built-in template scenes that take a logo and have none', () => {
    const p = project({
      scenes: [
        { id: 'a', engine: 'html', template: 'html-title', durationSeconds: 3, props: { headline: 'Hello' } },
        { id: 'b', engine: 'html', template: 'html-title', durationSeconds: 3, props: { headline: 'Own', logo: { asset: 'brand-logo-on-light', corner: 'bottom-left', size: 20 } } },
        { id: 'c', engine: 'html', html: '<p>source</p>', durationSeconds: 3 },
      ],
    });
    const { project: out } = applyBrandKit(p, kit({ watermark: { logo: 'on-dark', corner: 'bottom-right', size: 9 } }), { files, catalog: BUILTIN_CATALOG });
    expect(out.scenes[0]!.props).toEqual({ headline: 'Hello', logo: { asset: 'brand-logo-on-dark', corner: 'bottom-right', size: 9 } });
    expect(out.scenes[1]!.props.logo).toEqual({ asset: 'brand-logo-on-light', corner: 'bottom-left', size: 20 });
    expect(out.scenes[2]!.props).toEqual(p.scenes[2]!.props);
    expect(parseProject(out).ok).toBe(true);
  });

  it("fills the voice track's provider and voice, and adds the kit's glossary after the project's own terms", () => {
    const p = project({ audio: { voice: { text: 'Acme is here', provider: 'other' } }, glossary: [{ term: 'Acme', spoken: 'ack me' }] });
    const { project: out } = applyBrandKit(p, kit({ voice: { provider: 'elevenlabs', voiceId: 'v-acme' }, glossary: [{ term: 'ACME', spoken: 'a c m e' }, { term: 'Widget' }] }), { files });
    expect(out.audio.voice).toMatchObject({ provider: 'other', voiceId: 'v-acme', text: 'Acme is here' });
    expect(out.glossary).toEqual([{ term: 'Acme', spoken: 'ack me' }, { term: 'Widget' }]);
  });
});

describe('BRANDKIT-RULES the kit rules at their paths (#296)', () => {
  const tokens = (p: Project) => {
    const t = typeof p.theme === 'string' ? { base: p.theme, tokens: {} } : p.theme;
    return mergeTokens(BUILTIN_THEMES.find((x) => x.id === t.base)!.tokens, t.tokens);
  };
  const resolved = (over: Record<string, unknown>, k: BrandKit) => applyBrandKit(project(over), k, { files, catalog: BUILTIN_CATALOG }).project;

  it('allowed colours: theme colours, caption colours and colour props', () => {
    const k = kit({ theme: { colors: { background: '#101418', surface: '#101418', text: '#f4f1ea', mutedText: '#f4f1ea', accent: '#e4572e', accent2: '#e4572e' } }, rules: { allowedColors: ['#101418', '#F4F1EA', '#e4572e'] } });
    const p = resolved({ scenes: [{ id: 'a', engine: 'html', template: 'html-title', durationSeconds: 3, props: { headline: 'Hi', accent: '#00ff00' } }], captions: { enabled: true, style: { color: '#ffffff', background: 'none' } } }, k);
    const issues = brandRuleIssues(p, k, tokens(p));
    expect(issues.map((i) => i.path)).toEqual(['captions.style.color', 'scenes.0.props.accent']);
    expect(issues[1]!.message).toMatch(/#00ff00 is not one of the brand kit "Acme" v3's allowedColors/);
    // Captions off: their colours are not on screen, so they are not checked (the default caption style is white on black).
    const off = resolved({ scenes: [{ id: 'a', engine: 'html', template: 'html-title', durationSeconds: 3, props: { headline: 'Hi' } }] }, k);
    expect(brandRuleIssues(off, k, tokens(off))).toEqual([]);
  });

  it('smallest logo, end card last, banned words as whole words in props, html and captions, font families', () => {
    const k = kit({ rules: { minLogoSize: 12, requireEndCard: true, bannedWords: ['cheap', 'best ever'], maxFontFamilies: 1 }, endCard: { template: 'outro', props: { name: 'Acme' } } });
    const p = resolved(
      {
        scenes: [
          { id: 'a', engine: 'html', template: 'html-title', durationSeconds: 3, props: { headline: 'Cheapest? No. CHEAP!', logo: { asset: 'brand-logo', size: 8 } } },
          { id: 'b', engine: 'html', html: '<h1 class="cheap">The best  ever</h1>', durationSeconds: 3 },
        ],
        captions: { enabled: true, cues: [{ start: 0, end: 1, text: 'not cheap at all' }], style: { fontFamily: 'Georgia, serif' } },
      },
      k
    );
    expect(brandRuleIssues(p, k, tokens(p))).toEqual([
      { path: 'scenes.0.props.logo.size', message: 'the logo is 8 layout units; the brand kit "Acme" v3 asks for at least 12' },
      { path: 'scenes.1.template', message: expect.stringMatching(/end card as the last scene .*add its endCard \(outro/) },
      { path: 'scenes.0.props.headline', message: '"cheap" is a banned word of the brand kit "Acme" v3' },
      // The tag's class attribute is markup, not text; "best  ever" with two spaces is not the phrase.
      { path: 'captions.cues.0.text', message: '"cheap" is a banned word of the brand kit "Acme" v3' },
      { path: 'captions.style.fontFamily', message: expect.stringMatching(/^2 font families \(acme sans, georgia\)/) },
    ]);
    const ok = resolved({ scenes: [{ id: 'a', engine: 'html', template: 'outro', durationSeconds: 3, props: { name: 'Cheaply made', mark: { asset: 'brand-logo', size: 12 } } }] }, k);
    expect(brandRuleIssues(ok, k, tokens(ok))).toEqual([]);
  });

  it("text colours under the contrast minimum (4.5:1, or the kit's), at the project's own token when it set one", () => {
    const k = kit({ theme: { colors: { background: '#ffffff', surface: '#ffffff', text: '#111111', mutedText: '#777777' } } });
    const p = resolved({}, k);
    expect(brandRuleIssues(p, k, tokens(p)).map((i) => [i.path, i.message.slice(0, 40)])).toEqual([
      ['brandKit', 'mutedText #777777 on background #ffffff '],
      ['brandKit', 'mutedText #777777 on surface #ffffff has'],
    ]);
    const own = resolved({ theme: { base: 'default', tokens: { colors: { text: '#bbbbbb' } } } }, kit({ ...k, rules: { minContrast: 3 } }));
    expect(brandRuleIssues(own, kit({ ...k, rules: { minContrast: 3 } }), tokens(own)).map((i) => i.path)).toEqual(['theme.tokens.colors.text', 'theme.tokens.colors.text']);
  });
});

describe('tagsToSpaces (scene HTML for banned words)', () => {
  it('BKT-1 is what /<[^>]*>/g with a space does, on fixed and seeded random markup', () => {
    const regex = (h: string) => h.replace(/<[^>]*>/g, ' ');
    const fixed = ['', 'plain', '<b>x</b>', 'a < b', 'a > b', '<<b>>', '<a href="x">y<', '>>><<<', '<<<<x', 'x<y>z<', '<p>one</p><p>two</p>'];
    for (const h of fixed) expect(tagsToSpaces(h)).toBe(regex(h));
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const alphabet = ['<', '>', 'a', ' ', '/', '"'];
    for (let n = 0; n < 2000; n++) {
      const h = Array.from({ length: Math.floor(next() * 24) }, () => alphabet[Math.floor(next() * alphabet.length)]).join('');
      expect(tagsToSpaces(h), JSON.stringify(h)).toBe(regex(h));
    }
  });

  it('BKT-2 a long run of "<" with no ">" (the CodeQL polynomial-regex case) takes linear time', () => {
    const hostile = '<'.repeat(200_000);
    const t0 = performance.now();
    expect(tagsToSpaces(hostile)).toBe(hostile);
    expect(tagsToSpaces(`${hostile}x>`)).toBe(' ');
    expect(performance.now() - t0).toBeLessThan(250);
  });
});
