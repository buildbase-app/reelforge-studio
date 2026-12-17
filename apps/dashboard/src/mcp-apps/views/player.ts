import { fill, h, notice } from '../../dom';
import { toolJson } from '../bridge';
import { outputPanel } from '../output';
import { startView, viewOf } from '../parts';

/** ui://renderweld/player, opened by get_render_output. */
startView('player', 'Render', (host, root, r) => {
  const json = toolJson(r);
  if (r.isError) return fill(root, h('h1', null, 'Render'), notice(json?.error?.message ?? 'get_render_output failed', 'error'));
  const refresh = async () => {
    const n = await host.callTool('get_render_output', { renderId: json.renderId, includePoster: false });
    return { json: n.json, view: viewOf(n.result) };
  };
  fill(root, h('h1', null, `${json.kind === 'preview' ? 'Preview' : 'Render'} of ${json.projectId}`), outputPanel(host, json, viewOf(r), refresh));
});
