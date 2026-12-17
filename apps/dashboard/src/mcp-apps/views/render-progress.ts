import { fill, h, notice, status } from '../../dom';
import { Host, ToolError, toolJson } from '../bridge';
import { outputPanel } from '../output';
import { startView, viewOf } from '../parts';

/**
 * ui://renderweld/render-progress, opened by render_project, preview_scene and retry_job: one panel per job (one
 * per variant), progress per scene (or per unit of a fanned-out render), cancel, and the output when it is done.
 * It follows the job with get_job through the host; nothing here holds a key.
 */
const FINAL = ['succeeded', 'failed', 'cancelled'];
interface Timing {
  id: string;
  durationFrames: number;
}

/** Each scene's share done from the job's progress: "scene 2/3: 40/90 frames" means scene 1 is done, scene 2 is 44 %. */
export function sceneFractions(job: any, scenes: Timing[]): number[] {
  if (job.status === 'succeeded') return scenes.map(() => 1);
  const p = job.progress ?? {};
  const m = /scene (\d+)\/(\d+)(?:: (\d+)\/(\d+) frames)?/.exec(String(p.detail ?? ''));
  if (!m) return scenes.map(() => (p.fraction >= 0.86 ? 1 : 0));
  const at = Number(m[1]) - 1;
  return scenes.map((_, i) => (i < at ? 1 : i > at ? 0 : m[4] ? Number(m[3]) / Number(m[4]) : 0));
}

const pct = (f: number) => `${Math.round(Math.max(0, Math.min(1, f)) * 100)} %`;

function jobPanel(host: Host, first: any, timing: Timing[], heading: string): HTMLElement {
  const panel = h('section', { class: 'job', 'aria-label': heading });
  const live = h('p', { class: 'job-line', role: 'status' });
  const rows = h('ol', { class: 'progress-rows' });
  const result = h('div');
  const actions = h('div', { class: 'actions' });
  const scenes = Array.isArray(first.params?.sceneIds) ? timing.filter((t) => (first.params.sceneIds as string[]).includes(t.id)) : timing;
  let job = first;
  let cancelling = false;
  const row = (label: string, sub: string, f: number, done: boolean) =>
    h('li', null, h('span', { class: 'row-label' }, label, h('span', { class: 'sub mono' }, ` ${sub}`)), h('progress', { max: 1, value: f, class: done ? 'settled' : '', 'aria-label': `${label} ${pct(f)}` }), h('span', { class: 'num mono' }, pct(f)));

  const draw = (units: any[] | null) => {
    const final = FINAL.includes(job.status);
    fill(live, status(job.status), h('span', { class: 'figure' }, pct(job.progress?.fraction ?? 0)), h('span', { class: 'meta' }, [job.progress?.stage, job.progress?.detail].filter(Boolean).join(' · ')));
    if (units?.length) {
      fill(
        rows,
        units
          .filter((u) => u.type === 'render_unit')
          .sort((a, b) => (a.params.index ?? 0) - (b.params.index ?? 0))
          .map((u) => row(`Unit ${(u.params.index ?? 0) + 1} · ${u.params.sceneId ?? ''}`, u.params.range ? `frames ${u.params.range[0]}–${u.params.range[1]}` : u.status, u.status === 'succeeded' ? 1 : u.progress?.fraction ?? 0, FINAL.includes(u.status)))
      );
    } else {
      const f = sceneFractions(job, scenes);
      fill(rows, scenes.map((s, i) => row(s.id, `${s.durationFrames} frames`, f[i]!, final || f[i] === 1)));
    }
    if (final) fill(actions);
    else if (cancelling)
      fill(
        actions,
        h('span', { class: 'meta' }, 'Cancel this render? Earlier renders are kept.'),
        h('button', { type: 'button', class: 'btn btn-danger', onclick: () => void cancel() }, 'Cancel now'),
        h('button', { type: 'button', class: 'btn btn-quiet', onclick: () => ((cancelling = false), draw(units)) }, 'Keep rendering')
      );
    else fill(actions, h('button', { type: 'button', class: 'btn', onclick: () => ((cancelling = true), draw(units), actions.querySelector<HTMLButtonElement>('.btn-danger')?.focus()) }, `Cancel ${job.type === 'preview' ? 'preview' : 'render'}`));
  };
  const cancel = async () => {
    try {
      job = (await host.callTool('cancel_job', { jobId: job.id })).json;
      cancelling = false;
      draw(null);
    } catch (e) {
      fill(actions, notice(`Not cancelled: ${e instanceof ToolError ? e.message : String(e)}`, 'error'));
    }
  };
  const follow = async () => {
    let units: any[] | null = null;
    while (!FINAL.includes(job.status)) {
      job = (await host.callTool('get_job', { jobId: job.id, waitSeconds: 5 })).json;
      if (job.pendingChildren !== undefined) units = (await host.callTool('list_jobs', { parentId: job.id, limit: 200 })).json.jobs;
      draw(units);
    }
    if (job.status === 'succeeded') {
      const get = async () => {
        const n = await host.callTool('get_render_output', { jobId: job.id, includePoster: false });
        return { json: n.json, view: viewOf(n.result) };
      };
      const out = await get();
      fill(result, outputPanel(host, out.json, out.view, get));
    } else if (job.status === 'failed') fill(result, notice(`${job.error?.code ?? 'failed'}: ${job.error?.message ?? ''}`, 'error'));
  };
  draw(null);
  fill(panel, h('h2', null, heading), live, rows, actions, result);
  void follow().catch((e) => fill(result, notice(`Lost track of the job: ${e instanceof Error ? e.message : String(e)}`, 'error')));
  return panel;
}

startView('render-progress', 'Render', async (host, root, r) => {
  const json = toolJson(r);
  if (r.isError) return fill(root, h('h1', null, 'Render'), notice(json?.error?.message ?? 'the render did not start', 'error'));
  const jobs: any[] = json.jobs ?? (json.job ? [json.job] : []);
  if (!jobs.length) return fill(root, h('h1', null, 'Render'), notice('No job in this answer.', 'error'));
  const projectId = jobs[0].projectId as string;
  const timing = ((await host.callTool('get_project', { projectId })).json.timing ?? []) as Timing[];
  const kind = jobs[0].type === 'preview' ? 'Preview' : 'Render';
  fill(root, h('h1', null, `${kind} of ${projectId}`), jobs.map((j) => jobPanel(host, j, timing, typeof j.params?.variant === 'string' ? `${kind}: ${j.params.variant}` : `${kind} ${j.id}`)));
});
