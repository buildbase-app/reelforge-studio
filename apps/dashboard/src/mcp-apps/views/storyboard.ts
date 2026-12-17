import { fill, h, notice } from '../../dom';
import { toolJson } from '../bridge';
import { approvePlan } from '../output';
import { startView, steer, viewOf } from '../parts';
import { issueList, issuesOf, sceneIndex, sceneList } from '../scenes';

/** ui://renderweld/storyboard, opened by plan_render: the plan as scenes with timings and pictures, then the decision. */
let input: Record<string, unknown> = {};
const host = startView('storyboard', 'Storyboard', (host, root, r) => {
  const plan = toolJson(r);
  if (r.isError) return fill(root, h('h1', null, 'Storyboard'), notice(plan?.error?.message ?? 'plan_render failed', 'error'));
  const view = viewOf(r);
  if (!view) return fill(root, h('h1', null, 'Storyboard'), notice('This server sent no storyboard data.', 'error'));
  const variant = typeof input.variant === 'string' ? input.variant : undefined;
  const issues = issuesOf(plan);
  const seconds = plan.total?.renderSeconds;
  const outputs = (plan.outputs ?? []) as Array<{ variant: string | null; width: number; height: number; seconds: number; format: string }>;
  fill(
    root,
    h('h1', null, view.title ?? plan.projectId),
    h('p', { class: 'meta' }, `Version ${plan.projectVersion} · ${view.scenes.length} scenes · ${outputs.map((o) => `${o.variant ? `${o.variant} ` : ''}${o.width} × ${o.height}, ${o.seconds.toFixed(1)} s ${o.format}`).join(' · ')}`),
    h(
      'p',
      { class: 'estimate' },
      seconds === null || seconds === undefined ? 'No estimate yet: this workspace has no finished render to measure.' : `About ${Math.ceil(seconds)} s to render`,
      plan.queue?.queued ? ` · ${plan.queue.queued} jobs ahead in the queue` : ''
    ),
    plan.valid ? null : notice(`${plan.errors.length} ${plan.errors.length === 1 ? 'error blocks' : 'errors block'} this render. Request changes, or ask the agent to fix them.`, 'error'),
    issueList(issues.filter((i) => sceneIndex(i.path) === null)),
    h('h2', null, 'Scenes'),
    sceneList(view, issues),
    view.thumbnails ? h('p', { class: 'meta fine' }, `Pictures from ${view.thumbnails.renderId}, the newest render with a contact sheet; scenes changed since then look different.`) : null,
    steer(host, {
      subject: `the plan ${plan.planId} of project ${plan.projectId}`,
      approveLabel: 'Approve this plan',
      ...(plan.valid ? { approve: () => approvePlan(host, plan.projectId, variant, 'this render plan', plan.planId) } : {}),
    })
  );
});
host.ontoolinput = (args) => (input = args);
