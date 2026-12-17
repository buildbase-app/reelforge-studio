import { fill, h, notice } from '../dom';
import { Host } from './bridge';
import { qaList, renderQa, steer } from './parts';
import { RwPlayer, sceneAt, timecode, type PlayerSource } from './player';

/**
 * A finished render or preview: the player (variants side by side), its checks and the decision. Used by the player
 * view (get_render_output) and by the progress view once the job succeeds.
 */
export function outputPanel(host: Host, json: any, view: any, refresh: () => Promise<{ json: any; view: any }>): HTMLElement {
  const wrap = h('div', { class: 'output' });
  const draw = (json: any, view: any, refreshed: boolean) => {
    if (!view) return fill(wrap, notice('This server sent no media links for the player. Ask the agent for get_render_output in a client with MCP Apps.', 'error'));
    const source = (label: string, media: any, width: number, height: number): PlayerSource => ({ label, kind: media.kind, src: media.src, poster: media.poster, width, height });
    const sources: PlayerSource[] = view.variants?.length
      ? view.variants.map((v: any) => source(v.variant ?? v.renderId, v.media, v.width, v.height))
      : [source(view.variant ?? json.renderId, view.media, json.width, json.height)];
    const player = document.createElement('rw-player') as RwPlayer;
    player.data = { title: `${json.kind === 'preview' ? 'Preview' : 'Render'} of ${json.projectId}`, fps: json.fps, frames: json.frames, sources, scenes: view.scenes ?? [] };
    // Signed links expire (15 minutes): fetch fresh ones once when the media stops loading.
    if (!refreshed) player.addEventListener('rw-media-error', () => void refresh().then((n) => draw(n.json, n.view, true)).catch(() => undefined), { once: true });
    const where = () => {
      const f = player.frame;
      const scene = sceneAt(view.scenes ?? [], f);
      return `${timecode(f, json.fps)} (frame ${f + 1}${scene ? `, scene "${scene}"` : ''})`;
    };
    const subject = `${json.kind === 'preview' ? 'preview' : 'render'} ${json.renderId} of project ${json.projectId}`;
    const approve =
      json.kind === 'preview'
        ? () => approvePlan(host, json.projectId, undefined, `the preview ${json.renderId}`)
        : async () => `I approve ${subject} for delivery.`;
    fill(
      wrap,
      player,
      h('p', { class: 'meta' }, [`${json.width} × ${json.height}`, `${json.fps} fps`, `${Number(json.durationSeconds).toFixed(1)} s`, json.renderId].join(' · ')),
      steer(host, { subject, approve, approveLabel: json.kind === 'preview' ? 'Approve and plan the render' : 'Approve', where }),
      h('section', { 'aria-labelledby': 'qa-h' }, h('h2', { id: 'qa-h' }, 'Quality checks'), qaList(renderQa(view.qa), json.fps, (s) => player.seek(s * json.fps)))
    );
  };
  draw(json, view, false);
  return wrap;
}

/**
 * Approve a render plan (#485) the way an agent would: plan_render, then approve_render_plan (needs the approve
 * scope, checked by the server). The message hands the agent the single-use token so it can start that render.
 */
export async function approvePlan(host: Host, projectId: string, variant: string | undefined, what: string, planId?: string): Promise<string> {
  let id = planId;
  if (!id) {
    const plan = (await host.callTool('plan_render', { projectId, ...(variant ? { variant } : {}) })).json;
    if (!plan.valid) throw new Error(`the plan does not validate (${plan.errors.length} errors); fix them first`);
    id = plan.planId as string;
  }
  const ok = (await host.callTool('approve_render_plan', { projectId, planId: id, ...(variant ? { variant } : {}) })).json;
  return (
    `I approve ${what}: plan ${ok.planId} of project ${projectId} (version ${ok.projectVersion}${variant ? `, variant ${variant}` : ''}). ` +
    `Start it with render_project { projectId: "${projectId}", planId: "${ok.planId}", approvalToken: "${ok.approvalToken}"${variant ? `, variant: "${variant}"` : ''} }. The approval expires at ${ok.expiresAt}.`
  );
}
