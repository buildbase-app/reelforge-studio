import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { IconSet } from '@renderweld/project-schema';
import { sanitizeSvg } from './svg';

/**
 * Built-in icons (#441): the Lucide set, ISC licensed (founder decision,
 * 2026-11-24), shipped as the unmodified SVG files of the pinned
 * `lucide-static` npm package. The files are read from the package in
 * node_modules, where its LICENSE (the ISC notice and the MIT notice of the
 * icons derived from Feather) sits next to them, in the repository and in the
 * image alike. They are read-only: they are not rows of the asset store, never
 * copied into a workspace, and every workspace sees the same set.
 *
 * Each icon keeps its Lucide name and the tags from the package's `tags.json`,
 * so agents find one with `list_assets` (`kind: "icon"`, `q`). Names Lucide
 * keeps for compatibility (files with no tags whose drawing is that of a
 * tagged icon, e.g. `alert-circle` for `circle-alert`) are listed as `aliases`
 * of the icon and accepted as its name.
 *
 * An icon is drawn inline in DOM scenes so it takes the theme's colour
 * (`stroke="currentColor"`) and stroke width. It goes through the same SVG
 * sanitiser as an upload first (`sanitizeSvg`): only drawing elements and
 * attributes are kept, whatever the package ships.
 */

/** The pinned package (packages/core/package.json, exact version). */
export const ICON_PACKAGE = 'lucide-static';

export interface IconLicence {
  name: string;
  source: string;
  author: string;
  attribution?: string;
  redistributable: true;
}

/** One built-in icon as list_assets reports it. */
export interface BuiltinIcon {
  /** `icon:<name>`: not an asset store id; templates take the plain `name`. */
  id: string;
  kind: 'icon';
  name: string;
  tags: string[];
  /** Older Lucide names of the same drawing, accepted as `name` too. */
  aliases?: string[];
  builtin: true;
  mediaType: 'image';
  contentType: 'image/svg+xml';
  source: string;
  license: IconLicence;
}

export interface IconLibrary extends IconSet {
  /** The package version the files come from. */
  version: string;
  /** Every icon, by name. */
  icons: readonly BuiltinIcon[];
  /** The icon a name or alias stands for. */
  get(name: string): BuiltinIcon | undefined;
  /** The sanitised SVG of an icon for inline use (inlineSvg), or undefined for an unknown name. */
  svg(name: string): string | undefined;
  /** Icons matching a search (name, alias or tag), best first; every icon by name when `q` is empty. */
  search(q?: string): BuiltinIcon[];
  /** Folder of the SVG files, and the licence file next to it. */
  dir: string;
  licenseFile: string;
}

const ISC: IconLicence = {
  name: 'ISC',
  source: 'https://lucide.dev',
  author: 'Lucide Icons and Contributors',
  redistributable: true,
};
const ISC_AND_MIT: IconLicence = {
  name: 'ISC AND MIT',
  source: 'https://lucide.dev',
  author: 'Lucide Icons and Contributors; Cole Bemis (Feather)',
  attribution: 'Derived from Feather (https://feathericons.com), MIT licence, Copyright (c) 2013-present Cole Bemis',
  redistributable: true,
};

/**
 * Sanitised SVG (sanitizeSvg's output) for inline use in an HTML page: without the XML declaration and the
 * namespace attribute, which the HTML parser gives an inline `<svg>` anyway.
 */
export function inlineSvg(sanitised: Buffer | string): string {
  return sanitised
    .toString()
    .replace(/^<\?xml[^>]*\?>\s*/, '')
    .replace(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, '<svg')
    .trim();
}

/**
 * The drawing of an icon file without its per-name parts, to find aliases: what follows the opening `<svg ...>` tag
 * (the licence comment before it and the per-name class on it are left out). Only compared, never output.
 */
function drawing(svg: string): string {
  const start = svg.search(/<svg[\s>]/);
  const end = start < 0 ? -1 : svg.indexOf('>', start);
  return end < 0 ? svg : svg.slice(end + 1).split(/\s+/).join(' ').trim();
}

/** Icon names listed after "derived from the Feather project:" in the package LICENSE (empty if the wording changed). */
export function featherNames(license: string): string[] {
  const m = /derived from the Feather project:\s*\n\s*\n?([^\n]+)/i.exec(license);
  return m ? m[1]!.split(',').map((s) => s.trim()).filter((s) => /^[a-z0-9-]+$/.test(s)) : [];
}

/** Load the library from a lucide-static package folder (tests point it at a fixture). */
export function loadIconLibrary(pkgDir: string): IconLibrary {
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { version: string };
  const dir = join(pkgDir, 'icons');
  const licenseFile = join(pkgDir, 'LICENSE');
  const tags = JSON.parse(readFileSync(join(pkgDir, 'tags.json'), 'utf8')) as Record<string, string[]>;
  const files = readdirSync(dir).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)).sort();
  const raw = new Map(files.map((n) => [n, readFileSync(join(dir, `${n}.svg`), 'utf8')]));

  // Canonical icons are the tagged ones; an untagged file with the drawing of a tagged one is its alias.
  const byDrawing = new Map<string, string>();
  for (const n of files) if (tags[n]) byDrawing.set(drawing(raw.get(n)!), n);
  const aliasOf = new Map<string, string>();
  const aliases = new Map<string, string[]>();
  for (const n of files) {
    if (tags[n]) continue;
    const target = byDrawing.get(drawing(raw.get(n)!));
    if (!target) continue;
    aliasOf.set(n, target);
    aliases.set(target, [...(aliases.get(target) ?? []), n]);
  }
  const feather = new Set(featherNames(readFileSync(licenseFile, 'utf8')).map((n) => aliasOf.get(n) ?? n));
  const source = `npm:${ICON_PACKAGE}@${pkg.version}`;
  const icons: BuiltinIcon[] = files
    .filter((n) => !aliasOf.has(n))
    .map((name) => ({
      id: `icon:${name}`,
      kind: 'icon' as const,
      name,
      tags: [...new Set(tags[name] ?? [])],
      ...(aliases.get(name) ? { aliases: aliases.get(name)! } : {}),
      builtin: true as const,
      mediaType: 'image' as const,
      contentType: 'image/svg+xml' as const,
      source,
      license: feather.has(name) ? ISC_AND_MIT : ISC,
    }));
  const byName = new Map(icons.map((i) => [i.name, i]));
  const get = (name: string) => byName.get(aliasOf.get(name) ?? name);
  const svgCache = new Map<string, string>();

  return {
    version: pkg.version,
    icons,
    dir,
    licenseFile,
    has: (name) => get(name) !== undefined,
    get,
    svg(name) {
      const icon = get(name);
      if (!icon) return undefined;
      let s = svgCache.get(icon.name);
      if (s === undefined) {
        s = inlineSvg(sanitizeSvg(raw.get(icon.name)!));
        svgCache.set(icon.name, s);
      }
      return s;
    },
    search(q) {
      const words = (q ?? '').toLowerCase().trim().split(/\s+/).filter(Boolean);
      if (!words.length) return [...icons];
      const query = words.join(' ');
      const score = (i: BuiltinIcon): number => {
        const names = [i.name, ...(i.aliases ?? [])];
        if (names.includes(query) || names.includes(words.join('-'))) return 0;
        if (names.some((n) => n.startsWith(query))) return 1;
        if (i.tags.includes(query)) return 2;
        // Every word must match the name, an alias or a tag.
        const hit = (w: string) => names.some((n) => n.split('-').includes(w)) || i.tags.some((t) => t === w || t.split(' ').includes(w));
        if (words.every(hit)) return 3;
        const part = (w: string) => names.some((n) => n.includes(w)) || i.tags.some((t) => t.includes(w));
        return words.every(part) ? 4 : -1;
      };
      return icons
        .map((i) => [score(i), i] as const)
        .filter(([s]) => s >= 0)
        .sort((a, b) => a[0] - b[0] || (a[1].name < b[1].name ? -1 : 1))
        .map(([, i]) => i);
    },
  };
}

let library: IconLibrary | undefined;

/** The built-in icon library from the installed `lucide-static` package, read once. */
export function builtinIcons(): IconLibrary {
  if (!library) {
    const require = createRequire(import.meta.url);
    library = loadIconLibrary(dirname(require.resolve(`${ICON_PACKAGE}/package.json`)));
  }
  return library;
}

/** The sanitised inline SVG of a built-in icon. Throws for an unknown name (manifest validation refuses those first). */
export function builtinIconSvg(name: string): string {
  const svg = builtinIcons().svg(name);
  if (svg === undefined) throw new Error(`unknown built-in icon "${name}"`);
  return svg;
}
