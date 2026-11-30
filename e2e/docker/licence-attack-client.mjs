// Test-only MCP client for e2e/docker/licence-attack.sh (#859). It runs inside the e2e image (which has the
// MCP SDK) and prints one JSON line.
//   node licence-attack-client.mjs licence | caps | activate [key] | deactivate | project | render | preview
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const [op, arg] = process.argv.slice(2);
const t = new StreamableHTTPClientTransport(new URL(process.env.URL), { requestInit: { headers: { Authorization: `Bearer ${process.env.KEY}` } } });
const c = new Client({ name: 'licence-attack', version: '1' });
await c.connect(t);
const raw = async (name, args = {}) => {
  const r = await c.callTool({ name, arguments: args });
  const text = r.content.map((x) => x.text ?? '').join('');
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { isError: Boolean(r.isError), body };
};
const P = 'licence-attack';
const manifest = {
  schemaVersion: '0.2',
  projectId: P,
  title: 'Licence attack',
  output: { width: 320, height: 240, fps: 30, format: 'mp4' },
  scenes: [{ id: 'a', engine: 'html', template: 'html-title', durationFrames: 30, props: { headline: 'x' } }],
};
let out;
if (op === 'licence') out = (await raw('get_licence')).body;
else if (op === 'caps') out = (await raw('get_capabilities')).body.licence;
else if (op === 'activate') out = await raw('activate_licence', arg ? { key: arg } : {});
else if (op === 'deactivate') out = await raw('deactivate_licence', {});
else if (op === 'project') out = await raw('create_project', { manifest });
else if (op === 'render') out = await raw('render_project', { projectId: P });
else if (op === 'preview') out = await raw('preview_scene', { projectId: P });
else throw new Error(`unknown op ${op}`);
console.log(JSON.stringify(out));
await c.close();
