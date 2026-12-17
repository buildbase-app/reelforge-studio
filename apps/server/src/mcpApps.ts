import { randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { RenderWeldService, currentRequest, sceneSpans, type RenderSummary } from '@renderweld/core';
import { sheetTileRect } from '@renderweld/media-pipeline';
import type { ServerConfig } from './config';
import { DEFAULT_DASHBOARD_DIR } from './dashboard';

/**
 * MCP Apps (#354): the `io.modelcontextprotocol/ui` extension (SEP-1865, stable 2026-01-26). A client that declares
 * it gets four `ui://` views (render progress, player, storyboard, QA report), the links to them on the tools that
 * open them (`_meta.ui.resourceUri` in tools/list) and, on those tools' results, the data the view needs under
 * `_meta["renderweld/view"]`: short-lived signed links to this server's media, never a key. Every other client gets
 * exactly today's answers. The views are static HTML built with the dashboard (apps/dashboard/src/mcp-apps).
 */

export const UI_EXTENSION = 'io.modelcontextprotocol/ui';
export const UI_MIME = 'text/html;profile=mcp-app';
/** The result `_meta` key that carries a view's data (signed links, timeline); not part of the model's context. */
export const VIEW_META = 'renderweld/view';
/**
 * This server is stateless (one MCP server per HTTP request), so a 2025-11-25 client's `initialize` is not seen by
 * its later requests. When that `initialize` declares the extension, the answer carries an `Mcp-Session-Id` with
 * this prefix and the client sends it back on every request. It holds no state and grants nothing: it only says
 * "this client renders MCP Apps". A 2026-07-28 client declares its capabilities on each request instead.
 */
export const UI_SESSION_PREFIX = 'rwui1.';
/** Signed media links in a view's data live this long (seconds), at most the server's own link lifetime. */
export const VIEW_LINK_SECONDS = 900;

export interface ViewDef {
  id: 'render-progress' | 'player' | 'storyboard' | 'qa-report';
  title: string;
  description: string;
  /** The tools whose results open this view. */
  tools: string[];
}

export const VIEWS: ViewDef[] = [
  { id: 'render-progress', title: 'Render progress', description: 'Progress of a render or preview per scene or unit, with cancel; the output and its approve and request-changes actions when it finishes.', tools: ['render_project', 'preview_scene', 'retry_job'] },
  { id: 'player', title: 'Player', description: 'A finished render or preview: poster, play, a frame-exact scrubber with the scene timeline, the other variants of the same render side by side, its quality checks, and approve or request changes.', tools: ['get_render_output'] },
  { id: 'storyboard', title: 'Storyboard', description: 'The render plan as a storyboard: every scene with its timing and a thumbnail from the newest render, the estimate, and approve the plan or request changes.', tools: ['plan_render'] },
  { id: 'qa-report', title: 'QA report', description: 'What validate_project found, by scene, and the quality checks of the newest render.', tools: ['validate_project'] },
];

export const viewUri = (id: ViewDef['id']) => `ui://renderweld/${id}`;
export const viewOfTool = (tool: string) => VIEWS.find((v) => v.tools.includes(tool));

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined);

/** Whether a capabilities object declares the extension with the HTML profile. */
export function declaresUi(capabilities: unknown): boolean {
  const ext = obj(obj(obj(capabilities)?.extensions)?.[UI_EXTENSION]);
  return Array.isArray(ext?.mimeTypes) && ext.mimeTypes.includes(UI_MIME);
}

/**
 * Did this HTTP request's client negotiate MCP Apps? `mint` is true when it is an `initialize` that declares the
 * extension: the answer then carries the session id. Per request (2026-07-28) capabilities in `_meta` count too.
 */
export function uiNegotiation(headers: Headers, body: unknown): { ui: boolean; mint: boolean } {
  let ui = (headers.get('mcp-session-id') ?? '').startsWith(UI_SESSION_PREFIX);
  let mint = false;
  for (const m of Array.isArray(body) ? body : [body]) {
    const msg = obj(m);
    const params = obj(msg?.params);
    if (msg?.method === 'initialize' && declaresUi(params?.capabilities)) ui = mint = true;
    if (declaresUi(obj(params?._meta)?.['io.modelcontextprotocol/clientCapabilities'])) ui = true;
  }
  return { ui, mint };
}

export const newUiSessionId = () => UI_SESSION_PREFIX + randomBytes(16).toString('hex');

/** Where the built views are: dist/mcp-apps of the dashboard build (the image builds it, D-115). */
export const viewsDir = (config: ServerConfig) => join(config.dashboardAssetsDir ?? DEFAULT_DASHBOARD_DIR, 'mcp-apps');

const cache = new Map<string, { mtimeMs: number; html: string }>();
/** A view's HTML, or null when it is not built. Read once per file change. */
export async function viewHtml(config: ServerConfig, id: ViewDef['id']): Promise<string | null> {
  const file = join(viewsDir(config), `${id}.html`);
  const s = await stat(file).catch(() => null);
  if (!s?.isFile()) return null;
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === s.mtimeMs) return hit.html;
  const html = await readFile(file, 'utf8');
  cache.set(file, { mtimeMs: s.mtimeMs, html });
  return html;
}

/** MCP Apps are offered when the setting is on and every view is built (a host must never get a broken link). */
export async function appsAvailable(service: RenderWeldService, config: ServerConfig): Promise<boolean> {
  const on = service.settings?.current.config.mcp.apps ?? config.resolved.config.mcp.apps;
  if (!on) return false;
  for (const v of VIEWS) if ((await viewHtml(config, v.id)) === null) return false;
  return true;
}

/** This server's origin as the views see it: the signed links point here, and the view's CSP allows only it. */
export function serverOrigin(service: RenderWeldService): string | null {
  const base = service.publicUrl || currentRequest()?.baseUrl;
  try {
    return base ? new URL(base).origin : null;
  } catch {
    return null;
  }
}

/** `_meta.ui` of a view's resources/read answer: media from this server only, no connections, no frames. */
export function viewResourceMeta(service: RenderWeldService) {
  const origin = serverOrigin(service);
  return { ui: { csp: { connectDomains: [], resourceDomains: origin ? [origin] : [], frameDomains: [] }, prefersBorder: true } };
}

/** The view's own CSP names this server's origin for media: the build leaves a placeholder for it (no origin: none). */
export const ORIGIN_PLACEHOLDER = '%RENDERWELD_ORIGIN%';
export const servedViewHtml = (html: string, service: RenderWeldService) => html.replaceAll(ORIGIN_PLACEHOLDER, serverOrigin(service) ?? "'none'");

/** A signed link to one file of a render on this server (never a bucket link: the view may load only this origin). */
function link(service: RenderWeldService, runId: string, file: string): string {
  return service.signedDownload(runId, file, Math.min(VIEW_LINK_SECONDS, service.config.signedUrlTtlSeconds ?? 3600)).downloadUrl;
}

/** The media a player needs for one render: the delivered file, the poster and the contact sheet. */
function media(service: RenderWeldService, r: RenderSummary) {
  const kind = /^(mp4|mov|webm)$/.test(r.format) ? 'video' : r.format === 'gif' ? 'image' : /^(m4a|wav)$/.test(r.format) ? 'audio' : 'none';
  return {
    kind,
    ...(kind !== 'none' ? { src: link(service, r.renderId, r.file) } : {}),
    ...(r.posterUrl ? { poster: link(service, r.renderId, 'poster.png') } : {}),
  };
}

/** Thumbnails for scenes from a render's stored contact sheet: one crop per scene, its middle frame where there is one. */
function thumbnails(service: RenderWeldService, r: RenderSummary | undefined) {
  const cs = r?.contactSheet;
  if (!r || !cs) return undefined;
  const byScene: Record<string, { x: number; y: number; w: number; h: number; frame: number }> = {};
  cs.tiles.forEach((t, i) => {
    if (!t.sceneId || (byScene[t.sceneId] && t.position !== 'mid')) return;
    byScene[t.sceneId] = { ...sheetTileRect(i, cs.columns, cs.tileWidth, cs.tileHeight), frame: t.frame };
  });
  return { renderId: r.renderId, createdAt: r.createdAt, sheet: link(service, r.renderId, cs.file), width: cs.columns, tiles: byScene };
}

async function newestRender(service: RenderWeldService, projectId: string, want: (r: RenderSummary) => boolean) {
  // The newest page (the most a page holds): views show a recent render, not the whole history.
  return (await service.listRenders(projectId, { limit: 200 })).renders.find(want);
}

/** What a render's quality checks said, for the QA views (#294): the same fields get_render_output reports. */
function qaOf(r: RenderSummary, checks: unknown) {
  return {
    renderId: r.renderId,
    kind: r.kind,
    createdAt: r.createdAt,
    checks,
    ...(r.videoQa ? { videoQa: r.videoQa } : {}),
    ...(r.audio ? { audio: r.audio } : {}),
    ...(r.captions ? { captions: { approved: r.captions.approved, qa: r.captions.qa } } : {}),
    ...(r.qaFailure ? { qaFailure: r.qaFailure } : {}),
  };
}

/**
 * The data a view needs beyond the tool's own answer (which it also gets), or undefined. Only signed links to this
 * server with a short lifetime; computed only for a client that negotiated MCP Apps.
 */
export async function viewData(service: RenderWeldService, tool: string, args: Json, result: unknown): Promise<Json | undefined> {
  const res = obj(result);
  if (!res) return undefined;
  if (tool === 'get_render_output' && typeof res.renderId === 'string') {
    const r = await service.getRender(res.renderId);
    const manifest = obj(await service.getRenderManifest(r.renderId));
    const clips = (Array.isArray(manifest?.scenes) ? manifest.scenes : []).map((s) => obj(s)).filter((s): s is Json => typeof s?.sceneId === 'string' && typeof s.startFrame === 'number' && typeof s.frames === 'number');
    // One span per scene (a fanned-out scene has several chunks), in timeline order.
    const scenes = sceneSpans(clips as Array<{ sceneId: string; startFrame: number; frames: number }>).map((s) => ({ sceneId: s.sceneId, start: s.first, end: s.last }));
    // The other variants of the same render_project call (#287), side by side.
    const job = await service.repos.jobs.jobOfRun(r.renderId);
    const batchId = typeof job?.params.batchId === 'string' ? job.params.batchId : null;
    const variants: Json[] = [];
    if (batchId && job?.projectId) {
      const page = await service.listJobs({ projectId: job.projectId, type: 'render', status: 'succeeded' }, { limit: 200 });
      for (const j of page.jobs) {
        const rid = j.result?.renderId;
        if (j.params.batchId !== batchId || typeof rid !== 'string') continue;
        const v = rid === r.renderId ? r : await service.getRender(rid).catch(() => null);
        if (v) variants.push({ renderId: v.renderId, variant: typeof j.params.variant === 'string' ? j.params.variant : null, width: v.width, height: v.height, media: media(service, v) });
      }
      // In the manifest's order of variants (the list is newest first).
      const order = (await service.getProject(job.projectId).catch(() => null))?.manifest.variants?.map((x) => x.id) ?? [];
      const rank = (v: Json) => (typeof v.variant === 'string' && order.includes(v.variant) ? order.indexOf(v.variant) : order.length);
      variants.sort((a, b) => rank(a) - rank(b));
    }
    return {
      view: 'player',
      linksExpireInSeconds: VIEW_LINK_SECONDS,
      variant: typeof job?.params.variant === 'string' ? job.params.variant : null,
      media: media(service, r),
      ...(r.contactSheet ? { contactSheet: link(service, r.renderId, r.contactSheet.file) } : {}),
      scenes,
      ...(variants.length > 1 ? { variants } : {}),
      qa: qaOf(r, manifest?.checks),
    };
  }
  if ((tool === 'plan_render' || tool === 'validate_project') && typeof args.projectId === 'string') {
    const p = await service.getProject(args.projectId);
    const scenes = RenderWeldService.sceneTiming(p.manifest).map((t, i) => {
      const s = p.manifest.scenes[i]!;
      return { ...t, engine: s.engine, ...('template' in s && s.template ? { template: s.template } : {}) };
    });
    const base = { projectId: p.manifest.projectId, title: p.manifest.title, version: p.meta.version, fps: p.manifest.output.fps, scenes };
    if (tool === 'plan_render') {
      const r = await newestRender(service, args.projectId, (x) => Boolean(x.contactSheet));
      const thumbs = thumbnails(service, r);
      return { view: 'storyboard', linksExpireInSeconds: VIEW_LINK_SECONDS, ...base, ...(thumbs ? { thumbnails: thumbs } : {}) };
    }
    const r = await newestRender(service, args.projectId, () => true);
    const manifest = r ? obj(await service.getRenderManifest(r.renderId)) : undefined;
    return { view: 'qa-report', ...base, ...(r ? { newestRender: qaOf(r, manifest?.checks) } : {}) };
  }
  return undefined;
}
