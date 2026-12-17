/**
 * Catalogue metadata in list_templates (#381, first part, for the motion component templates of #382): a template
 * that declares a title, jobs, tags and examples is listed with them; one that does not is listed as before.
 */
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMPONENT_TEMPLATES } from '@renderweld/project-schema';
import { PluginRegistry, RenderWeldService, createMemoryRepositories } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

describe('list_templates catalogue metadata', () => {
  const infos = new PluginRegistry().registerEngine(fakeEngine('html')).templateInfos('html');
  const byId = Object.fromEntries(infos.map((t) => [t.id, t]));

  it('lists the title, jobs, tags and examples of each component template', () => {
    for (const [id, t] of Object.entries(COMPONENT_TEMPLATES)) {
      expect(byId[id], id).toMatchObject({ engine: 'html', title: t.title, jobs: t.jobs, tags: t.tags, examples: t.examples });
      expect(byId[id]!.propsSchema, id).toMatchObject({ type: 'object', additionalProperties: false });
    }
  });

  it('leaves the fields out for a template without them', () => {
    for (const key of ['title', 'jobs', 'tags', 'examples']) expect(byId['html-title']).not.toHaveProperty(key);
  });
});

describe('list_templates filters (#382): an agent asks for the templates it uses, not every props schema at once', () => {
  const { dir, cleanup } = tempDir('renderweld-template-filter-');
  let svc: RenderWeldService;
  beforeAll(async () => {
    const registry = new PluginRegistry().registerEngine(fakeEngine('remotion')).registerEngine(fakeEngine('html'));
    svc = await RenderWeldService.create(registry, { repositories: createMemoryRepositories(), dataDir: join(dir, 'data'), configSources: { env: { RENDERWELD_LICENCE_MODE: 'off' } } });
  });
  afterAll(async () => {
    await svc.jobs.shutdown(0);
    await svc.stop();
    cleanup();
  });
  const size = (v: unknown) => JSON.stringify(v).length;

  it('one template with its props schema is small (every schema at once is over 100 KB on a full server)', () => {
    // Claude Code, for one, refuses an MCP result over 25,000 tokens and saves it to a file the agent may not read.
    for (const id of Object.keys(COMPONENT_TEMPLATES)) expect(size(svc.listTemplates(undefined, { ids: [id] })), id).toBeLessThan(16_000);
  });

  it('templates: only the ids given, in catalogue order, with their props schema', () => {
    const t = svc.listTemplates(undefined, { ids: ['checklist', 'big-number'] });
    expect(t.map((x) => x.id)).toEqual(['big-number', 'checklist']);
    expect(t[0]!.propsSchema).toMatchObject({ type: 'object' });
  });

  it('an unknown id is not_found and the message lists the templates there are', () => {
    expect(() => svc.listTemplates(undefined, { ids: ['big-numbers'] })).toThrow(/no template "big-numbers"; templates: .*big-number/);
    expect(() => svc.listTemplates('remotion', { ids: ['checklist'] })).toThrow(/no template "checklist" for engine "remotion"; templates: kinetic-title/);
  });

  it('job: only catalogue templates that do it; an unknown job is a bad request that lists the jobs', () => {
    const ends = svc.listTemplates(undefined, { job: 'end-card' }).map((t) => t.id);
    expect(ends).toEqual(Object.entries(COMPONENT_TEMPLATES).filter(([, t]) => (t.jobs as readonly string[]).includes('end-card')).map(([id]) => id));
    expect(ends).toContain('cta-end-card');
    expect(() => svc.listTemplates(undefined, { job: 'ending' })).toThrow(/unknown job "ending"; jobs: hook, title, list/);
  });
});
