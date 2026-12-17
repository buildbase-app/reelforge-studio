/**
 * Builds the MCP Apps views (#354) into self-contained HTML files, one per view:
 *
 *   <out>/render-progress.html, player.html, storyboard.html, qa-report.html
 *
 * Each is one document with its script and style inline (a host loads a view from a string; it cannot fetch files),
 * and its own Content-Security-Policy: the inline script and style by their SHA-256 hash, media and images only from
 * this server (the server writes its origin in place of %RENDERWELD_ORIGIN% when it serves the view), no
 * connections, frames, forms or plugins. No external URL. Called by build.ts, so the image ships them (D-115).
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
export const VIEW_IDS = ['render-progress', 'player', 'storyboard', 'qa-report'] as const;
const TITLES: Record<(typeof VIEW_IDS)[number], string> = { 'render-progress': 'Render progress', player: 'Player', storyboard: 'Storyboard', 'qa-report': 'QA report' };
/** Per view, HTML gzip: a view loads inline in a chat. */
export const VIEW_BUDGET_GZIP_BYTES = 24 * 1024;

const sha = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

export function viewCsp(script: string, style: string): string {
  return [
    "default-src 'none'",
    `script-src ${sha(script)}`,
    `style-src ${sha(style)}`,
    'img-src %RENDERWELD_ORIGIN%',
    'media-src %RENDERWELD_ORIGIN%',
    "connect-src 'none'",
    "font-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

export async function buildMcpApps(outDir: string): Promise<Array<{ name: string; bytes: number; gzip: number }>> {
  const css = await build({ entryPoints: [join(here, 'src', 'mcp-apps', 'apps.css')], bundle: true, minify: true, write: false, logLevel: 'silent' });
  const style = css.outputFiles[0]!.text.trim();
  await mkdir(outDir, { recursive: true });
  const out = [];
  for (const id of VIEW_IDS) {
    const js = await build({
      entryPoints: [join(here, 'src', 'mcp-apps', 'views', `${id}.ts`)],
      bundle: true,
      minify: true,
      format: 'iife',
      target: ['es2022', 'chrome111', 'firefox113', 'safari16.4'],
      write: false,
      legalComments: 'none',
      logLevel: 'silent',
    });
    const script = js.outputFiles[0]!.text.trim();
    if (/<\/script|<!--/i.test(script) || /<\/style/i.test(style)) throw new Error(`the ${id} view would close its own inline tag`);
    const html =
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
      `<meta http-equiv="Content-Security-Policy" content="${viewCsp(script, style)}">` +
      `<meta name="referrer" content="no-referrer"><title>RenderWeld: ${TITLES[id]}</title><style>${style}</style></head>` +
      `<body><script>${script}</script></body></html>\n`;
    const gzip = gzipSync(html, { level: 9 }).byteLength;
    if (gzip > VIEW_BUDGET_GZIP_BYTES) throw new Error(`the ${id} view is ${gzip} bytes gzipped, over its ${VIEW_BUDGET_GZIP_BYTES} byte budget`);
    await writeFile(join(outDir, `${id}.html`), html);
    out.push({ name: `mcp-apps/${id}.html`, bytes: Buffer.byteLength(html), gzip });
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const f of await buildMcpApps(process.argv[2] ?? join(here, 'dist', 'mcp-apps'))) console.log(`${f.name.padEnd(28)} ${String(f.bytes).padStart(7)} B  ${String(f.gzip).padStart(6)} B gzip`);
}
