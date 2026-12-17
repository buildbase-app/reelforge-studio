import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { PipelineError, burnSubtitles, hasLibass, type Tools } from '@renderweld/media-pipeline';
import {
  breakLines,
  captionColor,
  codePointLabel,
  fontFamilies,
  checkCaptions,
  cueTokens,
  formatSrt,
  formatVtt,
  fpsValue,
  vttCueSettings,
  resolveCaptions,
  type CaptionCue,
  type CaptionMode,
  type CaptionQa,
  type ResolvedCaptions,
  type OutputSettings,
  type Project,
  type ThemeTokens,
  type CaptionEntry,
  type CaptionRegion,
} from '@renderweld/project-schema';
import { BUNDLED_FONTS, bundledFontFaces, readFontInfo } from './fonts';
import { CHAR_EM, assText, entryTags, estimateLine, measureCaptionLines, roundedRect, type CaptionMetrics } from './caption-layout';
import type { ResolvedAsset } from './plugins';

/**
 * Captions in a render (issue #300, D-107, docs/CAPTIONS.md): the style from
 * the theme's caption tokens, an ASS file generated from it, sidecar files and
 * the libass burn-in pass that runs after assembly.
 */

export interface SafeArea {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * Where captions may go without being covered by platform UI. Portrait (9:16
 * social): 12% top, 20% bottom (the caption, buttons and progress bar of
 * TikTok / Reels / Shorts), 8% sides. Landscape and square: 10% "title safe".
 *
 * TODO(#287): a local helper; switch to the shared safe-area helper of the
 * any-format work when it lands.
 */
export function captionSafeArea(width: number, height: number): SafeArea {
  if (height > width) {
    return { top: Math.round(height * 0.12), bottom: Math.round(height * 0.2), left: Math.round(width * 0.08), right: Math.round(width * 0.08) };
  }
  return { top: Math.round(height * 0.1), bottom: Math.round(height * 0.1), left: Math.round(width * 0.1), right: Math.round(width * 0.1) };
}

/** The caption style a render uses: theme tokens, then the project's `captions.style`, resolved to pixels. */
export interface CaptionRenderStyle {
  fontName: string;
  /** Font size in pixels (fontScale x min(width, height), reduced if a full line would not fit the safe width). */
  fontPx: number;
  bold: boolean;
  color: string;
  background: string | null;
  backgroundOpacity: number;
  outline: string | null;
  highlightColor: string;
  position: 'top' | 'center' | 'bottom';
  safeArea: SafeArea;
  maxLineChars: number;
  /** Where the burned font comes from (#447): a project font asset, the bundled set, the system, or fontconfig's closest match for a family that is none of these. */
  fontSource?: CaptionFontSource;
  /** Box padding in pixels (#397): left and right, top and bottom. */
  padX: number;
  padY: number;
  /** Corner radius of the line boxes and highlight boxes in pixels; 0 is square. */
  radiusPx: number;
  highlightStyle: 'color' | 'box';
  /** Text colour of a word on its highlight box. */
  highlightTextColor: string;
  uppercase: boolean;
  entry: CaptionEntry;
  entryMs: number;
  /** captions.style.region as given, or null. */
  region: CaptionRegion | null;
  /** Where captions are laid out, in pixels: the region clamped to the safe area, or the safe area. */
  area: { left: number; top: number; right: number; bottom: number };
  /** The region reached outside the safe area and was cut to it (or lay wholly outside it: then the safe area is used). */
  regionClamped: boolean;
}

/** The first family of a CSS font-family list, unquoted (libass takes one name and asks fontconfig for the closest match). */
export function firstFontFamily(list: string): string {
  const first = (list.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '').trim();
  return first || 'sans-serif';
}

const installedFonts = new Map<string, string | null>();

/**
 * The installed family fontconfig picks for a CSS font-family list (the first
 * installed one, aliases such as Arial -> Liberation Sans included), so libass
 * draws what the list asks for and the manifest records what was used. Null
 * when fc-match is not installed; libass then gets the list's first family.
 */
export function installedFontFamily(list: string): string | null {
  if (installedFonts.has(list)) return installedFonts.get(list)!;
  const pattern = list
    .split(',')
    .map((f) => f.trim().replace(/^["']|["']$/g, '').trim())
    .filter(Boolean)
    .map((f) => f.replace(/[-\\:]/g, (m) => `\\${m}`))
    .join(',');
  const r = spawnSync('fc-match', ['-f', '%{family[0]}', pattern], { encoding: 'utf8', timeout: 5000 });
  const family = r.status === 0 && r.stdout.trim() && !/[,{}\\]/.test(r.stdout) ? r.stdout.trim() : null;
  installedFonts.set(list, family);
  return family;
}

/** The caption font-family list: captions.style, then the theme's caption tokens, then the theme font. */
export function captionFontList(project: Project, theme: ThemeTokens): string {
  return project.captions.style?.fontFamily ?? theme.captionStyle.fontFamily ?? theme.fontFamily;
}

export type CaptionFontSource = 'project' | 'bundled' | 'installed' | 'fallback';

const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong']);

/**
 * Which family burned captions use for a CSS font-family list (#447), the way
 * the scene engines pick it: the first family of the list that is a font asset
 * of the project (`projectFamilies`, by the family inside the file), one of the
 * bundled fonts, or installed on this machine. None of them: fontconfig's
 * closest installed family (`fallback`), named so the manifest and
 * validate_project can say what is drawn instead.
 */
export function captionFontChoice(list: string, projectFamilies: Iterable<string>): { family: string; source: CaptionFontSource; requested: string } {
  const families = fontFamilies(list);
  const requested = families.find((f) => !GENERIC_FAMILIES.has(f.toLowerCase())) ?? firstFontFamily(list);
  const project = new Map([...projectFamilies].map((f) => [f.toLowerCase(), f]));
  const bundled = new Map(BUNDLED_FONTS.map((f) => [f.family.toLowerCase(), f.family as string]));
  for (const f of families) {
    const key = f.toLowerCase();
    if (GENERIC_FAMILIES.has(key)) continue;
    if (project.has(key)) return { family: project.get(key)!, source: 'project', requested };
    if (bundled.has(key)) return { family: bundled.get(key)!, source: 'bundled', requested };
    if (installedFontFamily(f)?.toLowerCase() === key) return { family: installedFontFamily(f)!, source: 'installed', requested };
  }
  return { family: installedFontFamily(list) ?? firstFontFamily(list), source: 'fallback', requested };
}

/** A name libass can take in an ASS Style line (fields are comma-separated). */
const assSafeName = (name: string) => /^[^,\r\n{}\\]{1,200}$/.test(name);

/**
 * The font burned captions use and the files libass needs for it (#447): the
 * project's font assets of that family, or the bundled faces of it (every
 * weight, style and unicode subset; libass picks the face per glyph). Installed
 * and fallback families need no files (fontconfig finds them).
 */
export async function captionFont(list: string, assets: ReadonlyMap<string, ResolvedAsset> = new Map()): Promise<{ family: string; source: CaptionFontSource; requested: string; files: string[] }> {
  const project: Array<{ family: string; inFile: string; file: string }> = [];
  for (const a of assets.values()) {
    if (a.mediaType !== 'font') continue;
    try {
      const info = readFontInfo(await readFile(a.file));
      project.push({ family: info.family, inFile: info.familyInFile, file: a.file });
    } catch (e) {
      throw new PipelineError('captions:font', `font asset "${a.id}" cannot be read: ${(e as Error).message}`);
    }
  }
  const choice = captionFontChoice(list, project.map((p) => p.family));
  if (choice.source === 'project') {
    const faces = project.filter((p) => p.family.toLowerCase() === choice.family.toLowerCase());
    // libass matches the family name inside the file; the CSS form only drops characters CSS lists cannot hold.
    const inFile = faces[0]!.inFile;
    return { ...choice, family: assSafeName(inFile) ? inFile : choice.family, files: faces.map((p) => p.file) };
  }
  if (choice.source === 'bundled') return { ...choice, files: bundledFontFaces().filter((f) => f.family === choice.family).map((f) => f.file) };
  return { ...choice, files: [] };
}

/** Default box padding, in em. */
const BOX_PAD_EM = 0.22;

/**
 * Where captions go (#397): the region (fractions of the output) cut to the
 * caption safe area, or the safe area. A region wholly outside the safe area
 * (or thinner than a tenth of it) falls back to the safe area.
 */
export function captionArea(output: Pick<OutputSettings, 'width' | 'height'>, safeArea: SafeArea, region: CaptionRegion | null | undefined): { area: CaptionRenderStyle['area']; clamped: boolean } {
  const safe = { left: safeArea.left, top: safeArea.top, right: output.width - safeArea.right, bottom: output.height - safeArea.bottom };
  if (!region) return { area: safe, clamped: false };
  const r = { left: region.x * output.width, top: region.y * output.height, right: (region.x + region.width) * output.width, bottom: (region.y + region.height) * output.height };
  const cut = { left: Math.max(r.left, safe.left), top: Math.max(r.top, safe.top), right: Math.min(r.right, safe.right), bottom: Math.min(r.bottom, safe.bottom) };
  const round = (a: typeof r) => ({ left: Math.round(a.left), top: Math.round(a.top), right: Math.round(a.right), bottom: Math.round(a.bottom) });
  if (cut.right - cut.left < (safe.right - safe.left) / 10 || cut.bottom - cut.top < (safe.bottom - safe.top) / 10) return { area: safe, clamped: true };
  const clamped = cut.left > r.left + 0.5 || cut.top > r.top + 0.5 || cut.right < r.right - 0.5 || cut.bottom < r.bottom - 0.5;
  return { area: round(cut), clamped };
}

export function captionRenderStyle(project: Project, theme: ThemeTokens, output: OutputSettings, maxLineChars: number): CaptionRenderStyle {
  const s = { ...theme.captionStyle, ...Object.fromEntries(Object.entries(project.captions.style ?? {}).filter(([, v]) => v !== undefined)) } as ThemeTokens['captionStyle'];
  const safeArea = captionSafeArea(output.width, output.height);
  const { area, clamped } = captionArea(output, safeArea, s.region);
  const background = captionColor(s.background);
  const padEm = typeof s.boxPadding === 'number' ? { x: s.boxPadding, y: s.boxPadding } : { x: s.boxPadding?.x ?? BOX_PAD_EM, y: s.boxPadding?.y ?? BOX_PAD_EM };
  const wanted = s.fontScale * Math.min(output.width, output.height);
  const pad = background ? wanted * padEm.x : 0;
  const safeWidth = area.right - area.left - 2 * pad;
  const fontPx = Math.max(8, Math.round(Math.min(wanted, safeWidth / (maxLineChars * CHAR_EM))));
  return {
    fontName: firstFontFamily(s.fontFamily ?? theme.fontFamily),
    fontPx,
    bold: (s.weight ?? 700) >= 600,
    color: s.color,
    background,
    backgroundOpacity: s.backgroundOpacity ?? 0.8,
    outline: s.outline === undefined ? '#000000' : captionColor(s.outline),
    highlightColor: s.highlightColor ?? theme.colors.accent,
    position: s.position,
    safeArea,
    maxLineChars,
    padX: Math.round(fontPx * padEm.x),
    padY: Math.round(fontPx * padEm.y),
    radiusPx: Math.round(fontPx * (s.boxRadius ?? 0)),
    highlightStyle: s.highlightStyle ?? 'color',
    highlightTextColor: s.highlightTextColor ?? s.color,
    uppercase: s.textTransform === 'uppercase',
    entry: s.entry ?? 'none',
    entryMs: s.entryMs ?? 120,
    region: s.region ?? null,
    area,
    regionClamped: clamped,
  };
}

/**
 * Whether the ASS needs our own layout (#397): rounded line boxes ("chips")
 * and highlight boxes are vector drawings placed around measured text. Other
 * styles keep libass's own layout (one event per cue, BorderStyle 3 box).
 */
export function usesCaptionLayout(st: Pick<CaptionRenderStyle, 'background' | 'radiusPx' | 'highlightStyle'>): boolean {
  return (st.background !== null && st.radiusPx > 0) || st.highlightStyle === 'box';
}

/** A cue's lines as burned: our line break, then capitals when textTransform is "uppercase". */
export function displayLines(c: CaptionCue, st: Pick<CaptionRenderStyle, 'maxLineChars' | 'uppercase'>, language?: string | null): string[] {
  const lines = breakLines(c.text, st.maxLineChars);
  if (!st.uppercase) return lines;
  return lines.map((l) => {
    try {
      return l.toLocaleUpperCase(language ?? undefined);
    } catch {
      return l.toUpperCase();
    }
  });
}

/** "#rrggbb" + opacity -> ASS "&HAABBGGRR" (AA = transparency). */
export function assColor(hex: string, opacity = 1): string {
  const h = hex.replace('#', '');
  const a = Math.round((1 - opacity) * 255);
  const to = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
  return `&H${to(a)}${h.slice(4, 6).toUpperCase()}${h.slice(2, 4).toUpperCase()}${h.slice(0, 2).toUpperCase()}`;
}

/** "#rrggbb" -> "&HBBGGRR&", the form of the \\1c override tag. */
export function assRgb(hex: string): string {
  const h = hex.replace('#', '').toUpperCase();
  return `&H${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}&`;
}

/** Seconds -> ASS "h:mm:ss.cc". */
export function assTime(seconds: number): string {
  const cs = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

/**
 * An ASS script for the cues (PlayRes = the output size, so every number is
 * a pixel), lines broken by our line breaker (WrapStyle 0 only as a safety
 * net). Two layouts:
 *
 * - libass layout (square box, outline, or no box): one event per cue in the
 *   area (the safe area, or captions.style.region cut to it). With word
 *   timings and `highlight: "word"`, a second layer draws only the word being
 *   spoken in the highlight colour with the same layout (the other words are
 *   fully transparent), so the box under the cue stays one piece.
 * - our layout (#397; rounded boxes or `highlightStyle: "box"`): one event
 *   per line at a computed `\pos`, a rounded box per line drawn as a vector
 *   shape (`\p1`) behind it, and a box behind the spoken word (one event per
 *   word time span) and behind emphasised words. Box sizes come from
 *   `metrics` (libass measurements, measureCaptionLines) or an estimate.
 *
 * `entry` adds the same animation to every event of a cue (`\fad`, `\move`,
 * `\fscx`/`\fscy` with `\t`); a highlight box appears the same way per word.
 */
export function toAss(cues: readonly CaptionCue[], output: Pick<OutputSettings, 'width' | 'height'>, st: CaptionRenderStyle, highlight: 'none' | 'word', language?: string | null, metrics?: CaptionMetrics): string {
  const box = st.background !== null;
  const layout = usesCaptionLayout(st);
  const outlineWidth = box ? st.padY : st.outline ? Math.max(1, Math.round(st.fontPx * 0.08)) : 0;
  const edge = box ? assColor(st.background!, st.backgroundOpacity) : assColor(st.outline ?? '#000000');
  const { area } = st;
  const alignment = st.position === 'top' ? 8 : st.position === 'center' ? 5 : 2;
  // libass layout margins: the region's insets, or the safe area's (unchanged from before regions).
  const inset = st.region ? { left: area.left, right: output.width - area.right, top: area.top, bottom: output.height - area.bottom } : st.safeArea;
  const marginV = st.position === 'top' ? inset.top : st.position === 'bottom' ? inset.bottom : 0;
  const style = (name: string, primary: string, edgeColour: string, borderStyle: number, outline: number, align: number, margins: [number, number, number]) =>
    `Style: ${[name, st.fontName.replace(/,/g, ' '), st.fontPx, primary, primary, edgeColour, edgeColour, st.bold ? -1 : 0, 0, 0, 0, 100, 100, 0, 0, borderStyle, outline, 0, align, ...margins, 1].join(',')}`;
  const events: string[] = [];
  const event = (layer: number, name: string, start: number, end: number, text: string) => {
    if (assTime(end) === assTime(start)) return;
    events.push(`Dialogue: ${layer},${assTime(start)},${assTime(end)},${name},,0,0,0,,${text}`);
  };
  const ms = st.entry === 'none' ? 0 : st.entryMs;
  const hl = assColor(st.highlightColor);
  const onBox = st.highlightStyle === 'box';
  // The colour an emphasised word's text takes: on its box, highlightTextColor; else the highlight colour.
  const emphasisText = `{\\1c${assRgb(onBox ? st.highlightTextColor : st.highlightColor)}}`;
  const plainText = `{\\1c${assRgb(st.color)}}`;
  /** The word time spans of a cue; with an entry animation, no span but the first starts before it ends, so overlays match the animated base. */
  const spans = (c: CaptionCue) => {
    const words = c.words!;
    const starts = words.map((w, i) => {
      const s = Math.max(w.start, c.start);
      return i > 0 && ms ? Math.max(s, c.start + ms / 1000) : s;
    });
    return words.map((_, i) => ({ start: starts[i]!, end: Math.min(i + 1 < words.length ? starts[i + 1]! : c.end, c.end), first: i === 0 }));
  };
  let overlay = false;
  let boxes = false;

  for (const c of cues) {
    const lines = displayLines(c, st, language);
    const tokens = highlight === 'word' ? cueTokens(c) : null;
    const emphasis = new Set(c.emphasis ?? []);
    const lineTokens: number[][] = [];
    let k = 0;
    for (const l of lines) lineTokens.push(l.split(' ').map(() => k++));
    const word = (i: number, t: string) => (emphasis.has(i) ? `${emphasisText}${assText(t)}${plainText}` : assText(t));
    /** Line text with only the tokens of word `active` visible (others transparent, same layout); the event starts with \\1a&HFF&. */
    const only = (line: number, active: number) =>
      lines[line]!
        .split(' ')
        .map((t, j) => (tokens![lineTokens[line]![j]!]!.word === active ? `{\\1a&H00&}${assText(t)}{\\1a&HFF&}` : assText(t)))
        .join(' ');

    if (!layout) {
      // libass layout: an anchor point is needed for an animation or a centred region.
      const usePos = ms > 0 || (st.region !== null && st.position === 'center');
      const anchor = { x: (area.left + area.right) / 2, y: st.position === 'top' ? area.top : st.position === 'bottom' ? area.bottom : (area.top + area.bottom) / 2 };
      /** Override tags of an event (no braces): its position and, for `animated`, the entry; box padding when x and y differ. */
      const tags = (animated: boolean) =>
        (usePos ? entryTags(animated ? st.entry : 'none', animated ? ms : 0, anchor, anchor, st.fontPx * 0.4) : '') + (box && st.padX !== st.padY ? `\\xbord${st.padX}\\ybord${st.padY}` : '');
      const head = tags(true);
      // The base text is one run: a colour change inside it would split the opaque box into overlapping pieces.
      event(0, 'Caption', c.start, c.end, (head ? `{${head}}` : '') + lines.map(assText).join('\\N'));
      if (emphasis.size) {
        // Key words: an overlay with only them visible, in the highlight colour.
        overlay = true;
        event(1, 'Word', c.start, c.end, `{${head}\\1a&HFF&}${lines.map((l, i) => l.split(' ').map((t, j) => (emphasis.has(lineTokens[i]![j]!) ? `{\\1a&H00&}${assText(t)}{\\1a&HFF&}` : assText(t))).join(' ')).join('\\N')}`);
      }
      if (!tokens) continue;
      overlay = true;
      for (const [i, sp] of spans(c).entries()) {
        event(1, 'Word', sp.start, sp.end, `{${tags(sp.first)}\\1a&HFF&}${lines.map((_, li) => only(li, i)).join('\\N')}`);
      }
      continue;
    }

    // Our layout: one event per line, boxes as drawings.
    const m = lines.map((l) => (metrics ?? ((x: string) => estimateLine(x, st.fontPx)))(l));
    const lineH = Math.max(...m.map((x) => x.y1 - x.y0));
    const boxH = box ? lineH + 2 * st.padY : lineH;
    const gap = box ? Math.round(st.fontPx * 0.08) : 0;
    const blockH = lines.length * boxH + (lines.length - 1) * gap;
    const top = st.position === 'top' ? area.top : st.position === 'bottom' ? area.bottom - blockH : (area.top + area.bottom - blockH) / 2;
    const cx = (area.left + area.right) / 2;
    const wordPadX = Math.round(st.fontPx * 0.1);
    // The whole cue animates around the centre of its block of lines.
    const B = { x: cx, y: top + blockH / 2 };
    const wordH = box ? lineH + st.padY : lineH + Math.round(st.fontPx * 0.16);
    const slide = st.fontPx * 0.4;
    lines.forEach((line, li) => {
      const lm = m[li]!;
      const L = { x: cx, y: top + li * (boxH + gap) + boxH / 2 };
      // The text's \an5 point, so that its measured box is centred on L.
      const T = { x: L.x - (lm.x0 + lm.x1) / 2, y: L.y - (lm.y0 + lm.y1) / 2 };
      if (box) {
        const w = lm.x1 - lm.x0 + 2 * st.padX;
        event(0, 'Box', c.start, c.end, `{${entryTags(st.entry, ms, L, B, slide)}\\p1}${roundedRect(w, boxH, st.radiusPx)}{\\p0}`);
      }
      const wordBox = (j: number) => {
        const [a, b] = lm.words[j] ?? [lm.x0, lm.x1];
        const w = b - a + 2 * wordPadX;
        return { center: { x: T.x + (a + b) / 2, y: L.y }, shape: roundedRect(w, wordH, Math.min(st.radiusPx, wordH / 2)) };
      };
      if (onBox) {
        line.split(' ').forEach((_, j) => {
          if (!emphasis.has(lineTokens[li]![j]!)) return;
          boxes = true;
          const wb = wordBox(j);
          event(1, 'HBox', c.start, c.end, `{${entryTags(st.entry, ms, wb.center, B, slide)}\\p1}${wb.shape}{\\p0}`);
        });
      }
      event(2, 'Caption', c.start, c.end, `{${entryTags(st.entry, ms, T, B, slide)}\\q2}${line.split(' ').map((t, j) => word(lineTokens[li]![j]!, t)).join(' ')}`);
      if (!tokens) return;
      for (const [i, sp] of spans(c).entries()) {
        const js = line.split(' ').map((_, j) => j).filter((j) => tokens[lineTokens[li]![j]!]!.word === i);
        if (!js.length) continue;
        if (onBox) {
          boxes = true;
          for (const j of js) {
            const wb = wordBox(j);
            // The first word appears with its line; later words get their own entry around their own centre.
            const tags = sp.first ? entryTags(st.entry, ms, wb.center, B, slide) : entryTags(st.entry, ms, wb.center, wb.center, st.fontPx * 0.15);
            event(1, 'HBox', sp.start, sp.end, `{${tags}\\p1}${wb.shape}{\\p0}`);
          }
          if (st.highlightTextColor === st.color) continue;
        }
        overlay = true;
        event(3, 'Word', sp.start, sp.end, `{${sp.first ? entryTags(st.entry, ms, T, B, slide) : entryTags('none', 0, T, T, 0)}\\q2\\1a&HFF&}${only(li, i)}`);
      }
    });
  }

  const wordColour = assColor(onBox ? st.highlightTextColor : st.highlightColor);
  const styles = layout
    ? [
        style('Caption', assColor(st.color), edge, 1, box ? 0 : outlineWidth, 5, [0, 0, 0]),
        ...(overlay ? [style('Word', wordColour, edge, 1, 0, 5, [0, 0, 0])] : []),
        ...(box ? [style('Box', assColor(st.background!, st.backgroundOpacity), edge, 1, 0, 5, [0, 0, 0])] : []),
        ...(boxes ? [style('HBox', hl, hl, 1, 0, 5, [0, 0, 0])] : []),
      ]
    : [
        style('Caption', assColor(st.color), edge, box ? 3 : 1, outlineWidth, alignment, [inset.left, inset.right, marginV]),
        ...(overlay ? [style('Word', assColor(st.highlightColor), edge, 1, 0, alignment, [inset.left, inset.right, marginV])] : []),
      ];
  return [
    '[Script Info]',
    '; Generated by RenderWeld (captions, docs/CAPTIONS.md)',
    'ScriptType: v4.00+',
    // BCP 47 tag of the cues (validated: letters, digits and hyphens only). libass ignores the line; editors show it.
    ...(language ? [`Language: ${language}`] : []),
    `PlayResX: ${output.width}`,
    `PlayResY: ${output.height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}

/** A rendered clip's place in the source timeline and in the output (frames). */
export interface ClipSpan {
  startFrame: number;
  frames: number;
}

/**
 * Cues of a preview of a scene subset: each cue (and word) is clipped to the
 * rendered scenes and moved to where they play in the preview.
 */
export function mapCuesToClips(cues: readonly CaptionCue[], clips: readonly ClipSpan[], fps: number): CaptionCue[] {
  const out: CaptionCue[] = [];
  let at = 0;
  for (const clip of clips) {
    const from = clip.startFrame / fps;
    const to = (clip.startFrame + clip.frames) / fps;
    const shift = at / fps - from;
    for (const c of cues) {
      const start = Math.max(c.start, from);
      const end = Math.min(c.end, to);
      if (end <= start) continue;
      const words = c.words?.filter((w) => w.start >= from && w.start < to).map((w) => ({ ...w, start: w.start + shift, end: Math.min(w.end, to) + shift }));
      out.push({ start: start + shift, end: end + shift, text: c.text, ...(words?.length === c.words?.length && words ? { words } : {}) });
    }
    at += clip.frames;
  }
  return out;
}

/** Sidecar file names of one language: captions.srt/.vtt/.ass and descriptions.vtt for the primary one, captions.<tag>.* and descriptions.<tag>.vtt for the others. */
export function captionFileNames(language: string | null, primary: boolean): { srt: string; vtt: string; ass: string; descriptions: string } {
  const tag = primary || !language ? '' : `.${language}`;
  return { srt: `captions${tag}.srt`, vtt: `captions${tag}.vtt`, ass: `captions${tag}.ass`, descriptions: `descriptions${tag}.vtt` };
}

/** File names a render may have for captions (also checked when a file is served): the base names above, with an optional language tag. */
export const CAPTION_FILE_PATTERN = /^(?:captions|descriptions)(?:\.[A-Za-z0-9-]{2,35})?\.(?:srt|vtt|ass)$/;

/**
 * An etag of what the captions show: mode, burn language, highlight, style
 * and every language's resolved cues (built from the voice or scenes
 * included). It changes whenever any of them changes, so update_captions can
 * refuse edits made on a stale read, and an approval holds only for what was
 * approved. The approval itself is not part of it.
 */
export function captionsEtag(project: Project, r: ResolvedCaptions): string {
  const body = JSON.stringify({
    mode: project.captions.mode ?? null,
    burnLanguage: project.captions.burnLanguage ?? null,
    highlight: project.captions.highlight ?? null,
    style: project.captions.style ?? null,
    tracks: r.tracks.map((t) => [t.language, t.cues, t.descriptions]),
  });
  return `"c-${createHash('sha256').update(body).digest('hex').slice(0, 24)}"`;
}

/** One language of a render's captions (render manifest `captions.tracks`). */
export interface CaptionTrackManifest {
  language: string | null;
  primary: boolean;
  burned: boolean;
  source: 'cues' | 'voice' | 'scenes' | 'none';
  /** The cues as rendered (clipped to the output), for get_captions on a render. */
  cues: CaptionCue[];
  descriptions: CaptionCue[];
  files: { srt?: string; vtt?: string; ass?: string; descriptions?: string };
  qa: CaptionQa;
}

/** What a render records about its captions (render manifest `captions`). The top-level cue fields describe the primary language. */
export interface CaptionManifest {
  mode: CaptionMode;
  modeSource: ResolvedCaptions['modeSource'];
  source: 'cues' | 'voice' | 'scenes' | 'none';
  language: string | null;
  cues: number;
  /** Whether captions were burned into the video (in burnLanguage). */
  burned: boolean;
  burnLanguage: string | null;
  files: { srt?: string; vtt?: string; ass?: string; descriptions?: string };
  style: CaptionRenderStyle | null;
  highlight: 'none' | 'word';
  qa: CaptionQa;
  /** Etag of the captions rendered, and whether they were approved with update_captions (approve: true) in that state. */
  etag: string;
  approved: boolean;
  tracks: CaptionTrackManifest[];
  burnArgs?: string[];
  /** Burned characters libass could draw in no font (#303, `text.missing_glyph`), per cue. Omitted: nothing burned. */
  missingGlyphs?: CaptionMissingGlyphs[];
}

/** One burned cue with characters no font has: libass drew its font's .notdef glyph (tofu) for them. */
export interface CaptionMissingGlyphs {
  language: string | null;
  /** The cue in the manifest (`captions.cues.2`, `captions.tracks.he.cues.0`, as validate_project names it), or how it was built (`captions cue 3, built from voice`). */
  path: string;
  text: string;
  codePoints: number[];
  /** The font libass asked for: family, weight, italic (`Inter, 700, 0`). */
  font: string;
  startSeconds: number;
  endSeconds: number;
}

/** The burned cues that hold the characters libass reported missing (each cue once, with its own characters). */
export function captionMissingGlyphs(
  track: Pick<CaptionTrackManifest, 'language' | 'primary' | 'source' | 'cues'>,
  lines: (c: CaptionCue) => string[],
  missing: ReadonlyArray<{ codePoint: number; font: string }>,
  /** Each cue's index among the manifest's cues of its language (ResolvedCaptionTrack.captionIndex). */
  index: readonly number[] = []
): CaptionMissingGlyphs[] {
  if (!missing.length) return [];
  const font = [...new Set(missing.map((m) => m.font))].join('; ');
  const out: CaptionMissingGlyphs[] = [];
  track.cues.forEach((c, i) => {
    const text = lines(c).join(' ');
    const cps = [...new Set(missing.map((m) => m.codePoint))].filter((cp) => text.includes(String.fromCodePoint(cp))).sort((a, b) => a - b);
    if (!cps.length) return;
    const path = track.source === 'cues' ? `${track.primary ? 'captions.cues' : `captions.tracks.${track.language}.cues`}.${index[i] ?? i}` : `captions cue ${i + 1}, built from ${track.source}`;
    out.push({ language: track.language, path, text: text.slice(0, 80), codePoints: cps, font, startSeconds: c.start, endSeconds: c.end });
  });
  return out;
}

export interface CaptionPassInput {
  project: Project;
  /** The render's resolved assets: font assets of the project can be the caption font (#447). */
  assets?: ReadonlyMap<string, ResolvedAsset>;
  theme: ThemeTokens;
  output: OutputSettings;
  modeOverride?: CaptionMode;
  /** The server's captions.defaultMode when the job was queued. */
  defaultMode?: CaptionMode;
  /** The rendered clips, when they are a subset of the timeline (a preview). */
  subset?: readonly ClipSpan[];
  /** Output seconds. */
  durationSeconds: number;
  /** The render's directory (sidecars go next to final.mp4). */
  dir: string;
  /** Scratch directory (the ASS for burn-only renders). */
  workDir: string;
  /**
   * Another output format (#302): the encoder to burn with and whether the video keeps alpha.
   * null: the output has no pictures (audio only), so captions cannot be burned. Omitted: H.264.
   */
  encoding?: { video: string[]; alpha: boolean } | null;
  tools: Tools;
  signal: AbortSignal;
  log(line: string): void;
}

/**
 * The caption half of a render, after assembly: write the sidecars of every
 * language (modes sidecar and both) and the description tracks (every mode but
 * off: they are never burned), and burn the burn language's cues into
 * `finalFile` with libass (the assembled file is moved aside and replaced).
 * Returns null when captions are off.
 */
export async function captionPass(i: CaptionPassInput, finalFile: string): Promise<CaptionManifest | null> {
  const r = resolveCaptions(i.project, { ...(i.modeOverride ? { mode: i.modeOverride } : {}), ...(i.defaultMode ? { defaultMode: i.defaultMode } : {}), themeCaptionStyle: i.theme.captionStyle });
  if (r.mode === 'off') return null;
  const fit = (cs: readonly CaptionCue[]) =>
    (i.subset ? mapCuesToClips(cs, i.subset, fpsValue(i.output.fps)) : [...cs])
      .filter((c) => c.start < i.durationSeconds)
      .map((c) => (c.end > i.durationSeconds ? { ...c, end: i.durationSeconds } : c));
  const sidecar = r.mode === 'sidecar' || r.mode === 'both';
  const tracks: CaptionTrackManifest[] = r.tracks.map((t) => {
    const cues = fit(t.cues);
    return {
      language: t.language,
      primary: t.primary,
      burned: false,
      source: t.source,
      cues,
      descriptions: fit(t.descriptions).map(({ words: _w, ...c }) => ({ ...c, kind: 'description' as const })),
      files: {},
      qa: checkCaptions(cues, { fps: fpsValue(i.output.fps), maxLineChars: r.maxLineChars, endSeconds: i.durationSeconds, minSeconds: r.minCueSeconds }),
    };
  });
  const primary = tracks[0]!;
  const etag = captionsEtag(i.project, r);
  const base = {
    mode: r.mode,
    modeSource: r.modeSource,
    source: r.source,
    language: r.language ?? null,
    highlight: r.highlight,
    burnLanguage: r.mode === 'burned' || r.mode === 'both' ? (r.tracks.find((t) => t.burned)?.language ?? null) : null,
    etag,
    approved: i.project.captions.approval?.etag === etag,
  } as const;
  if (!tracks.some((t) => t.cues.length || t.descriptions.length)) {
    i.log(`captions: mode "${r.mode}" but no cues; nothing to render`);
    return { ...base, cues: 0, burned: false, files: {}, style: null, qa: primary.qa, tracks };
  }
  const style = captionRenderStyle(i.project, i.theme, i.output, r.maxLineChars);
  // The caption font (#447): a project font asset or a bundled font goes to libass with the burn pass; else an installed family.
  const font = await captionFont(captionFontList(i.project, i.theme), i.assets);
  style.fontName = font.family;
  style.fontSource = font.source;
  if (font.source === 'fallback') i.log(`captions: font "${font.requested}" is not a font asset of the project, a bundled font or installed; using "${font.family}"`);
  if (style.regionClamped) i.log(`captions: the caption region reaches outside the safe area; cut to x ${style.area.left}-${style.area.right}, y ${style.area.top}-${style.area.bottom} px`);
  const burn = r.mode === 'burned' || r.mode === 'both' ? tracks[r.tracks.findIndex((t) => t.burned)] : undefined;
  // libass loads the caption font from workDir/fonts (#447), for the measuring pass and the burn.
  if (font.files.length && (burn?.cues.length || usesCaptionLayout(style))) {
    await mkdir(join(i.workDir, 'fonts'), { recursive: true });
    await Promise.all(font.files.map((f, n) => copyFile(f, join(i.workDir, 'fonts', `f${n}${extname(f).toLowerCase()}`))));
  }
  // Chips and highlight boxes (#397): measure every line that gets an ASS file with libass, so the boxes fit the text exactly.
  let metrics: CaptionMetrics | undefined;
  if (usesCaptionLayout(style)) {
    const lines = tracks.filter((t) => t === burn || sidecar).flatMap((t) => t.cues.flatMap((c) => displayLines(c, style, t.language)));
    if (hasLibass(i.tools.ffmpeg)) {
      const measured = await measureCaptionLines(lines, { ffmpeg: i.tools.ffmpeg, fontName: style.fontName, fontPx: style.fontPx, bold: style.bold, dir: i.workDir, ...(font.files.length ? { fontsDir: 'fonts' } : {}), words: style.highlightStyle === 'box', signal: i.signal });
      metrics = (l) => measured.get(l) ?? estimateLine(l, style.fontPx);
    } else i.log('captions: FFmpeg has no libass, so caption boxes in the ASS file are sized from an estimate');
  }
  const vttSettings = vttCueSettings(style.position, style.region ? { x: style.area.left / i.output.width, y: style.area.top / i.output.height, width: (style.area.right - style.area.left) / i.output.width, height: (style.area.bottom - style.area.top) / i.output.height } : undefined);
  for (const t of tracks) {
    const names = captionFileNames(t.language, t.primary);
    const lang = t.language ? { language: t.language } : {};
    if (sidecar && t.cues.length) {
      await writeFile(join(i.dir, names.srt), formatSrt(t.cues, r.maxLineChars));
      await writeFile(join(i.dir, names.vtt), formatVtt(t.cues, { maxLineChars: r.maxLineChars, ...lang, ...(vttSettings ? { settings: vttSettings } : {}) }));
      await writeFile(join(i.dir, names.ass), toAss(t.cues, i.output, style, r.highlight, t.language, metrics));
      Object.assign(t.files, { srt: names.srt, vtt: names.vtt, ass: names.ass });
    }
    // Audio description as text (WebVTT for <track kind="descriptions">): never burned, so written in every mode but off.
    if (t.descriptions.length) {
      await writeFile(join(i.dir, names.descriptions), formatVtt(t.descriptions, { maxLineChars: 500, kind: 'descriptions', ...lang }));
      t.files.descriptions = names.descriptions;
    }
  }
  const manifest: CaptionManifest = { ...base, cues: primary.cues.length, burned: false, files: primary.files, style, qa: primary.qa, tracks };
  if (burn?.cues.length) {
    const names = captionFileNames(burn.language, burn.primary);
    let assFile = join(i.dir, names.ass);
    await mkdir(i.workDir, { recursive: true });
    // With font files the burn runs from workDir (fonts/ next to the ASS), never from the render's output folder.
    if (!burn.files.ass || font.files.length) {
      assFile = join(i.workDir, names.ass);
      await writeFile(assFile, toAss(burn.cues, i.output, style, r.highlight, burn.language, metrics));
    }
    i.log(
      `captions: burning ${burn.cues.length} cue(s)${burn.language ? ` in ${burn.language}` : ''} (${burn.source}, ${style.fontName} (${font.source}) ${style.fontPx}px, ${style.position}${r.highlight === 'word' && burn.cues.some((c) => c.words?.length) ? ', word highlight' : ''})`
    );
    if (i.encoding === null) throw new PipelineError('captions:burn', 'captions cannot be burned into an audio-only output; use captions mode "sidecar"');
    const assembled = join(i.workDir, `assembled${extname(finalFile)}`);
    await rename(finalFile, assembled);
    const { args, missingGlyphs } = await burnSubtitles({ ffmpeg: i.tools.ffmpeg, input: assembled, assFile, out: finalFile, signal: i.signal, ...(font.files.length ? { fontsDir: 'fonts' } : {}), ...(i.encoding ? { video: i.encoding.video, alpha: i.encoding.alpha } : {}) });
    await rm(assembled, { force: true });
    burn.burned = true;
    manifest.burned = true;
    manifest.burnArgs = args;
    // Missing glyphs (#303): libass names the characters no font had; the cues that hold them are reported.
    manifest.missingGlyphs = captionMissingGlyphs(burn, (c) => displayLines(c, style, burn.language), missingGlyphs, r.tracks[tracks.indexOf(burn)]?.captionIndex);
    if (missingGlyphs.length) i.log(`captions: libass found no font for ${[...new Set(missingGlyphs.map((m) => codePointLabel(m.codePoint)))].join(', ')} (font ${style.fontName}); they show as empty boxes`);
  }
  const issues = tracks.reduce((n, t) => n + t.qa.issues.length, 0);
  if (issues) i.log(`captions: ${issues} quality warning(s); see the render manifest (captions.qa, captions.tracks)`);
  return manifest;
}
