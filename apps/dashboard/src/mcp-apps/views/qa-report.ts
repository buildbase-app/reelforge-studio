import { fill, h, notice } from '../../dom';
import { toolJson } from '../bridge';
import { qaList, renderQa, startView, steer, viewOf } from '../parts';
import { issueList, issuesOf, sceneIndex, sceneList } from '../scenes';

/** ui://renderweld/qa-report, opened by validate_project: what blocks the next render, by scene, and the newest render's checks. */
startView('qa-report', 'QA report', (host, root, r) => {
  const report = toolJson(r);
  if (r.isError) return fill(root, h('h1', null, 'QA report'), notice(report?.error?.message ?? 'validate_project failed', 'error'));
  const view = viewOf(r);
  if (!view) return fill(root, h('h1', null, 'QA report'), notice('This server sent no QA data.', 'error'));
  const issues = issuesOf(report);
  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = issues.length - errors;
  const last = view.newestRender;
  fill(
    root,
    h('h1', null, `QA report: ${view.title}`),
    h('p', { class: 'verdict' }, h('span', { class: `status status-${errors ? 'failed' : 'succeeded'}` }, h('span', { class: 'dot', 'aria-hidden': 'true' }), errors ? `${errors} ${errors === 1 ? 'error blocks' : 'errors block'} the render` : 'Ready to render'), warnings ? h('span', { class: 'meta' }, ` · ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`) : null),
    h('p', { class: 'meta' }, `Version ${view.version} · ${view.scenes.length} scenes · ${Number(report.summary?.durationSeconds ?? 0).toFixed(1)} s`),
    h('section', { 'aria-labelledby': 'before-h' }, h('h2', { id: 'before-h' }, 'Before rendering'), issueList(issues.filter((i) => sceneIndex(i.path) === null)) ?? (issues.length ? null : h('p', { class: 'empty' }, 'Nothing to fix.')), sceneList(view, issues, false)),
    last
      ? h('section', { 'aria-labelledby': 'last-h' }, h('h2', { id: 'last-h' }, `Newest ${last.kind === 'preview' ? 'preview' : 'render'}: ${last.renderId}`), qaList(renderQa(last), view.fps))
      : h('p', { class: 'meta' }, 'No render yet: its checks appear here after the first one.'),
    steer(host, { subject: `project ${view.projectId} (version ${view.version}) after this QA report` })
  );
});
