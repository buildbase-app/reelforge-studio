import type { BrandKit, BrandKitSummary } from '../api';
import { fill, h, s as svg, status, tableWrap } from '../dom';
import { ago, dateTime } from '../format';
import type { View } from '../main';
import { failed, frame } from './settings';

/**
 * Settings, brand kits (#296): the workspace's kits, and one kit as an end frame in its own colours, its palette by
 * role, its rules, files, voice and end card. Read only: kits change through create_brand_kit and update_brand_kit
 * (admin). Kit text goes in as text nodes; kit colours are used only after a hex check, as SVG fill attributes, so
 * the dashboard's no-inline-style CSP holds.
 */

/** The colour roles of a theme, in the order the palette shows them. */
export const ROLES: Array<[role: string, label: string]> = [
  ['background', 'Background'],
  ['surface', 'Surface'],
  ['text', 'Text'],
  ['mutedText', 'Muted text'],
  ['accent', 'Accent'],
  ['accent2', 'Second accent'],
];
/** The studio's default theme, which fills roles a kit leaves to the project. */
const DEFAULT_COLORS: Record<string, string> = { background: '#0b0b14', surface: '#1a1a2b', text: '#ffffff', mutedText: '#c9c9d6', accent: '#ff3d71', accent2: '#00d1b2' };

/** A colour the page may draw with: only #rrggbb, so nothing else from a kit reaches an attribute. */
export function safeHex(v: unknown): string | null {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
}

function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

/** WCAG contrast of two colours, one decimal, as the studio's check reports it. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return Math.floor(((x! + 0.05) / (y! + 0.05)) * 10) / 10;
}

/** The logo the studio picks for a background (the dark-background logo on a dark one), with the other as fallback. */
export function logoFor(kit: Pick<BrandKit, 'logos'>, background: string, choice: 'auto' | 'on-light' | 'on-dark' = 'auto'): 'onLight' | 'onDark' | null {
  const want = choice === 'on-light' ? 'onLight' : choice === 'on-dark' ? 'onDark' : luminance(background) < 0.179 ? 'onDark' : 'onLight';
  const other = want === 'onDark' ? 'onLight' : 'onDark';
  return kit.logos?.[want] ? want : kit.logos?.[other] ? other : null;
}

/** The kit's colours by role, the default theme's where the kit sets none. */
export function palette(kit: Pick<BrandKit, 'theme'>): Record<string, { hex: string; fromKit: boolean }> {
  const own = (kit.theme?.colors ?? {}) as Record<string, unknown>;
  return Object.fromEntries(ROLES.map(([role]) => [role, safeHex(own[role]) ? { hex: safeHex(own[role])!, fromKit: true } : { hex: DEFAULT_COLORS[role]!, fromKit: false }]));
}

const kitPath = (id: string) => `/v1/brand-kits/${encodeURIComponent(id)}`;

/** #/settings/brand-kits: the workspace's kits, newest first, in pages; archived ones on request. */
export const brandKitsView: View = (ctx, main) => {
  const ac = new AbortController();
  const body = frame(main, 'brand-kits');
  const rows = h('tbody');
  const more = h('div', { class: 'actions' });
  const msg = h('div', { 'aria-live': 'polite' });
  let archived = false;
  const toggle = h('input', { id: 'bk-archived', type: 'checkbox', onchange: () => ((archived = toggle.checked), void reload()) });
  const table = tableWrap(
    'Brand kits',
    h(
      'table',
      { class: 'table panel-table' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Brand'), h('th', { scope: 'col', class: 'num' }, 'Version'), h('th', { scope: 'col', class: 'wide' }, 'Updated'), h('th', { scope: 'col' }, 'State'))),
      rows
    )
  );
  const row = (k: BrandKitSummary) =>
    h(
      'tr',
      null,
      h('td', null, h('a', { href: `#/settings/brand-kits/${encodeURIComponent(k.id)}` }, k.name), h('span', { class: 'sub mono' }, k.id)),
      h('td', { class: 'num' }, `v${k.version}`),
      h('td', { class: 'wide' }, ago(k.updatedAt), h('span', { class: 'sub' }, dateTime(k.updatedAt))),
      h('td', null, k.status === 'archived' ? status('cancelled', 'Archived') : status('succeeded', 'Active'))
    );
  const page = async (cursor?: string) => {
    const q = new URLSearchParams({ limit: '50' });
    if (archived) q.set('includeArchived', 'true');
    if (cursor) q.set('cursor', cursor);
    const r = await ctx.api.get<{ brandKits: BrandKitSummary[]; nextCursor: string | null }>(`/v1/brand-kits?${q}`, ac.signal);
    rows.append(...r.brandKits.map(row));
    fill(more, r.nextCursor ? h('button', { type: 'button', class: 'btn', onclick: () => void page(r.nextCursor!).catch((e) => failed(ctx, msg, 'Brand kits', e, ac.signal)) }, 'Show more kits') : null);
    return r;
  };
  const empty = h('p', { class: 'empty' }, 'No brand kits yet. An admin key creates one with create_brand_kit or POST /v1/brand-kits; agents then use it with brandKit in a project.');
  const reload = async () => {
    rows.replaceChildren();
    fill(msg);
    try {
      const r = await page();
      table.hidden = !r.brandKits.length;
      empty.hidden = Boolean(r.brandKits.length);
    } catch (e) {
      failed(ctx, msg, 'Brand kits', e, ac.signal);
    }
  };
  fill(
    body,
    h('div', { class: 'panel-head' }, h('p', { class: 'help bk-intro' }, 'A kit holds a brand for agents to design with: palette, logos, fonts, voice and rules that validate_project checks.'), h('label', { class: 'check', for: 'bk-archived' }, toggle, ' Show archived')),
    msg,
    table,
    empty,
    more
  );
  table.hidden = true;
  empty.hidden = true;
  void reload();
  return () => ac.abort();
};

/** An end frame in the kit's colours: background, a surface card with the name, muted line, accent bar and the logo. */
function specimen(kit: BrandKit, colors: ReturnType<typeof palette>, logoUrl: string | null): SVGElement {
  const font = kit.theme?.fontFamily ?? null;
  const c = (role: string) => colors[role]!.hex;
  const ratio = contrast(c('text'), c('background'));
  const corner = kit.watermark?.corner ?? 'top-right';
  const [lx, ly] = [corner.endsWith('left') ? 16 : 236, corner.startsWith('top') ? 14 : 136];
  return svg(
    'svg',
    { viewBox: '0 0 320 180', class: 'bk-frame', role: 'img', 'aria-label': `${kit.name} in its own colours: text on background ${ratio} to 1` },
    svg('rect', { width: '320', height: '180', fill: c('background') }),
    svg('rect', { x: '16', y: '52', width: '196', height: '96', rx: '8', fill: c('surface') }),
    svg('text', { x: '28', y: '86', fill: c('text'), 'font-size': '20', 'font-weight': String(kit.theme?.headingWeight ?? 600), 'font-family': font }, kit.name.length > 18 ? `${kit.name.slice(0, 17)}…` : kit.name),
    svg('text', { x: '28', y: '108', fill: c('mutedText'), 'font-size': '11', 'font-family': font }, `Text on background ${ratio}:1`),
    svg('rect', { x: '28', y: '122', width: '56', height: '12', rx: '6', fill: c('accent') }),
    svg('rect', { x: '90', y: '122', width: '24', height: '12', rx: '6', fill: c('accent2') }),
    logoUrl ? svg('image', { href: logoUrl, x: String(lx), y: String(ly), width: '68', height: '30', preserveAspectRatio: corner.endsWith('left') ? 'xMinYMid meet' : 'xMaxYMid meet' }) : null
  );
}

function swatch(hex: string, size = 16): SVGElement {
  return svg('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: 'bk-swatch', 'aria-hidden': 'true', focusable: 'false' }, svg('rect', { width: String(size), height: String(size), rx: '4', fill: hex }));
}

/** "bottom-right" as "Bottom right". */
export const cornerText = (corner: string) => corner.charAt(0).toUpperCase() + corner.slice(1).replace('-', ' ');

const facts = (list: Array<[string, string | HTMLElement | null | undefined]>) =>
  h('dl', { class: 'facts' }, list.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))));
const yes = (b: boolean | undefined) => (b ? 'Yes' : 'No');

/** #/settings/brand-kits/:id: one kit, newest version first; older versions from the select. */
export const brandKitView: View = (ctx, main, id) => {
  const kitId = id!;
  const ac = new AbortController();
  const body = frame(main, 'brand-kits', 'Brand kit');
  const title = main.querySelector('h1')!;
  const content = h('div');
  const urls: string[] = [];
  const asset = async (assetId: string) => {
    const url = await ctx.api.objectUrl(`/v1/assets/${encodeURIComponent(assetId)}/file`, ac.signal);
    urls.push(url);
    return url;
  };
  fill(body, h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, h('a', { href: '#/settings/brand-kits' }, 'Brand kits'), h('span', { 'aria-current': 'page', class: 'mono' }, kitId)), content);
  fill(content, h('p', { class: 'meta' }, 'Loading'));

  const show = async (version?: number) => {
    const kit = await ctx.api.get<BrandKit>(`${kitPath(kitId)}${version ? `?version=${version}` : ''}`, ac.signal);
    title.textContent = kit.name;
    document.title = `${kit.name} · RenderWeld`;
    const colors = palette(kit);
    const bg = colors.background!.hex;
    const pick = logoFor(kit, bg, kit.watermark?.logo ?? 'auto');
    const logoUrl = pick ? await asset(kit.logos![pick]!.asset).catch(() => null) : null;
    const select = h(
      'select',
      { id: 'bk-version', onchange: () => void show(Number(select.value)).catch((e) => failed(ctx, content, 'The brand kit', e, ac.signal)) },
      Array.from({ length: kit.latestVersion }, (_, i) => kit.latestVersion - i).map((v) => h('option', { value: String(v), selected: v === kit.version }, v === kit.latestVersion ? `v${v}, newest` : `v${v}`))
    );
    const r = kit.rules ?? {};
    const logoTile = (which: 'onLight' | 'onDark', label: string) => {
      const l = kit.logos?.[which];
      if (!l) return h('li', null, h('span', { class: 'bar-name' }, label), h('span', { class: 'sub' }, 'None'));
      const img = svg('image', { x: '8', y: '8', width: '104', height: '40', preserveAspectRatio: 'xMidYMid meet' });
      void asset(l.asset).then((u) => img.setAttribute('href', u), () => img.remove());
      return h(
        'li',
        { class: 'bk-logo' },
        svg('svg', { viewBox: '0 0 120 56', width: '120', height: '56', class: 'bk-logo-tile', role: 'img', 'aria-label': `${label} logo` }, svg('rect', { width: '120', height: '56', rx: '8', fill: which === 'onDark' ? (luminance(bg) < 0.179 ? bg : '#141413') : luminance(bg) >= 0.179 ? bg : '#f4f3ef' }), img),
        h('div', null, h('span', { class: 'bar-name' }, label), h('span', { class: 'sub mono' }, l.asset), l.safeSpace !== undefined ? h('span', { class: 'sub' }, `Clear space ${l.safeSpace} × logo height`) : null)
      );
    };
    fill(
      content,
      h(
        'div',
        { class: 'bk-head' },
        h('p', { class: 'meta head-meta' }, `Version ${kit.version} of ${kit.latestVersion} · ${kit.status === 'archived' ? 'archived' : 'active'} · updated ${ago(kit.updatedAt)}`),
        h('label', { class: 'bk-version', for: 'bk-version' }, 'Version ', select)
      ),
      kit.description ? h('p', { class: 'bk-description' }, kit.description) : null,
      h(
        'div',
        { class: 'grid-2 bk-top' },
        h('figure', { class: 'bk-figure' }, specimen(kit, colors, logoUrl), h('figcaption', { class: 'sub' }, `An end frame in the kit's colours${kit.theme?.fontFamily ? ` and type (${kit.theme.fontFamily})` : ''}`)),
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'bk-pal-h' },
          h('h2', { id: 'bk-pal-h' }, 'Palette'),
          h(
            'ul',
            { class: 'bk-palette' },
            ROLES.map(([role, label]) => {
              const c = colors[role]!;
              return h('li', null, swatch(c.hex), h('span', null, label), h('span', { class: 'mono' }, c.fromKit ? c.hex : 'From the project'));
            })
          ),
          r.allowedColors?.length ? h('p', { class: 'help' }, `Allowed colours: ${r.allowedColors.join(', ')}`) : null
        )
      ),
      h(
        'div',
        { class: 'grid-2' },
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'bk-rules-h' },
          h('h2', { id: 'bk-rules-h' }, 'Rules'),
          facts([
            ['Problems are', r.strict ? 'Errors: render refused' : 'Warnings'],
            ['Smallest logo', r.minLogoSize !== undefined ? `${r.minLogoSize} layout units` : 'Any size'],
            ['End card last', yes(r.requireEndCard)],
            ['Font families', r.maxFontFamilies !== undefined ? `At most ${r.maxFontFamilies}` : 'Any number'],
            ['Text contrast', `At least ${r.minContrast ?? 4.5}:1`],
            ['Banned words', r.bannedWords?.length ? r.bannedWords.join(', ') : 'None'],
          ]),
          h('p', { class: 'help' }, 'validate_project reports each problem at its path in the manifest.')
        ),
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'bk-files-h' },
          h('h2', { id: 'bk-files-h' }, 'Logos and fonts'),
          h('ul', { class: 'providers' }, logoTile('onLight', 'For light backgrounds'), logoTile('onDark', 'For dark backgrounds')),
          kit.fonts?.length
            ? h('ul', { class: 'provider-settings bk-fonts' }, kit.fonts.map((f, i) => h('li', null, h('code', null, `brand-font-${i + 1}`), ` ${f.asset}${f.licenseNote ? ` · ${f.licenseNote}` : ''}`)))
            : h('p', { class: 'help' }, 'No font files: the theme names its family.')
        )
      ),
      h(
        'div',
        { class: 'grid-2' },
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'bk-voice-h' },
          h('h2', { id: 'bk-voice-h' }, 'Voice and words'),
          facts([
            ['Voice', kit.voice?.voiceId ? h('span', { class: 'mono' }, `${kit.voice.provider ?? 'any provider'} · ${kit.voice.voiceId}`) : 'Not set'],
            ['Tone', kit.voice?.tone ? kit.voice.tone.charAt(0).toUpperCase() + kit.voice.tone.slice(1) : null],
            ['Notes', kit.voice?.notes],
            ['Music', kit.musicMood],
            ['Glossary', kit.glossary?.length ? kit.glossary.map((g) => g.term).join(', ') : 'None'],
          ])
        ),
        h(
          'section',
          { class: 'panel', 'aria-labelledby': 'bk-end-h' },
          h('h2', { id: 'bk-end-h' }, 'End card and watermark'),
          facts([
            ['End card', kit.endCard ? h('span', { class: 'mono' }, `${kit.endCard.template} · ${kit.endCard.durationSeconds ?? 3} s`) : 'None'],
            ['Watermark', kit.watermark ? `${cornerText(kit.watermark.corner ?? 'top-right')}, size ${kit.watermark.size ?? 10}, ${kit.watermark.logo === 'on-light' ? 'light-background logo' : kit.watermark.logo === 'on-dark' ? 'dark-background logo' : 'logo picked for the background'}` : 'None'],
            ['In a project', h('code', null, `"brandKit": { "id": "${kit.id}" }`)],
          ]),
          h('p', { class: 'help' }, ctx.can('admin') ? 'Change the kit with update_brand_kit or PATCH /v1/brand-kits/:id; every change is a new version.' : 'Changing a kit needs the admin scope.')
        )
      )
    );
  };
  show().catch((e) => failed(ctx, content, 'The brand kit', e, ac.signal));
  return () => {
    ac.abort();
    for (const u of urls) URL.revokeObjectURL(u);
  };
};

