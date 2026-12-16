/**
 * Catalogue metadata in list_templates (#381, first part, for the motion component templates of #382): a template
 * that declares a title, jobs, tags and examples is listed with them; one that does not is listed as before.
 */
import { describe, expect, it } from 'vitest';
import { COMPONENT_TEMPLATES } from '@renderweld/project-schema';
import { PluginRegistry } from '../src/index';
import { fakeEngine } from './helpers';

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
