// Renders a short video with a real licence key on a published image (#860; verify-published.yml,
// e2e/docker/published-render.sh). Runs in a second container of the same image, so it needs nothing
// but the image. Env: URL (the server's /mcp), KEY (its bootstrap key), LICENCE_KEY (never printed).
// Writes /out/published-render.mp4 and always deactivates, so the key's activation slot is freed.
import { writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const { URL: URL_, KEY, LICENCE_KEY } = process.env;
if (!URL_ || !KEY || !LICENCE_KEY) throw new Error('set URL, KEY and LICENCE_KEY');
const t = new StreamableHTTPClientTransport(new URL(URL_), { requestInit: { headers: { Authorization: `Bearer ${KEY}` } } });
const c = new Client({ name: 'published-render', version: '1' });
await c.connect(t);
const hide = (s) => s.split(LICENCE_KEY).join('<licence key>');
const call = async (name, args = {}) => {
  const r = await c.callTool({ name, arguments: args });
  const text = r.content.map((x) => x.text ?? '').join('');
  if (r.isError) throw new Error(`${name}: ${hide(text).slice(0, 600)}`);
  return JSON.parse(text);
};
const step = (s) => console.log(`✔ ${hide(s)}`);
let activated = false;
let code = 0;
try {
  const l0 = await call('get_licence');
  if (l0.status !== 'unlicensed') throw new Error(`expected a fresh unlicensed server, got ${l0.status}`);
  step('fresh server: unlicensed, renders refused');
  const a = await call('activate_licence', { key: LICENCE_KEY });
  activated = a.status === 'valid';
  if (!activated) throw new Error(`activate_licence: ${a.status} ${a.reason ?? ''}`);
  step(`activate_licence: valid (${a.activations?.used ?? '?'} of ${a.activations?.limit ?? 'unlimited'} activations)`);
  const projectId = `published-${Date.now().toString(36)}`;
  await call('create_project', {
    manifest: {
      schemaVersion: '0.2',
      projectId,
      title: 'Published image check',
      output: { width: 1080, height: 1920, fps: 30, format: 'mp4' },
      scenes: [
        { id: 'html', engine: 'html', template: 'html-title', durationFrames: 60, props: { headline: 'RenderWeld', subline: 'Published image' } },
        { id: 'hf', engine: 'hyperframes', template: 'hyperframes-title', durationFrames: 60, props: { headline: 'Licensed render' } },
      ],
    },
  });
  step(`create_project ${projectId}`);
  const job = (await call('render_project', { projectId })).job;
  let j;
  const t0 = Date.now();
  for (;;) {
    j = await call('get_job', { jobId: job.id, waitSeconds: 45 });
    if (['succeeded', 'failed', 'cancelled'].includes(j.status)) break;
    if (Date.now() - t0 > 15 * 60_000) throw new Error('the render took more than 15 minutes');
  }
  if (j.status !== 'succeeded') throw new Error(`render ${j.status}: ${JSON.stringify(j).slice(0, 800)}`);
  step(`render succeeded in ${Math.round((Date.now() - t0) / 1000)} s`);
  const out = await call('get_render_output', { jobId: job.id });
  const url = out.downloadUrl ?? out.output?.downloadUrl;
  const res = await fetch(url.startsWith('http') ? url : new URL(url, URL_).href);
  if (!res.ok) throw new Error(`download: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync('/out/published-render.mp4', buf);
  step(`downloaded ${buf.length} bytes`);
} catch (e) {
  console.log(`✘ ${hide(String(e?.message ?? e))}`);
  code = 1;
} finally {
  if (activated) {
    await call('deactivate_licence')
      .then(() => step('deactivate_licence: done, the activation slot is free again'))
      .catch((e) => {
        console.log(`✘ deactivate_licence: ${hide(String(e?.message ?? e))} (free the slot by hand)`);
        code = 1;
      });
  }
  await c.close();
}
process.exit(code);
