import { describe, expect, it } from 'vitest';
import { parseProject, MAX_VALUES_BYTES } from '../src/index';

const ASSET = 'ast-0123456789abcdef';

/** A template: a title card, a checklist with a conditional item, a product scene repeated per item, a logo. */
function template(): any {
  return {
    schemaVersion: '0.2',
    projectId: 'promo-template',
    title: 'Promo for {{name}}',
    output: { width: 1080, height: 1920, fps: 30, format: 'mp4' },
    variables: {
      name: { type: 'text', default: 'Ada', required: true, maxChars: 30 },
      showList: { type: 'boolean', default: true },
      plan: { type: 'text', default: 'free' },
      accent: { type: 'colour', default: '#ff6600' },
      seconds: { type: 'number', default: 3 },
      logo: { type: 'asset', default: ASSET },
      products: { type: 'list', default: [{ title: 'Kettle', price: 20 }], items: { title: { type: 'text', maxChars: 40 }, price: { type: 'number' } }, maxItems: 5 },
    },
    assets: [{ id: 'logo', uri: '{{logo}}', mediaType: 'image', sha256: 'a'.repeat(64), bytes: 10 }],
    scenes: [
      { id: 'hello', engine: 'html', template: 'html-title', durationSeconds: '{{seconds}}', props: { headline: 'Hello {{name}}', accent: '{{accent}}', logo: { asset: 'logo' } } },
      {
        id: 'list',
        if: 'showList',
        engine: 'html',
        template: 'checklist',
        durationSeconds: 4,
        props: { items: [{ text: 'Sign up' }, { text: 'Go pro', if: { var: 'plan', equals: 'pro' } }, { text: 'Tell a friend' }] },
      },
      { id: 'product', repeat: 'products', engine: 'html', template: 'html-title', durationSeconds: 3, props: { kicker: 'No. {{index}}', headline: '{{item.title}} for {{item.price}} EUR' } },
    ],
  };
}

function ok(input: unknown, values?: unknown) {
  const r = parseProject(input, values === undefined ? {} : { values });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r;
}
function issues(input: unknown, values?: unknown) {
  const r = parseProject(input, values === undefined ? {} : { values });
  if (r.ok) throw new Error('expected problems');
  return r.issues;
}

describe('templates (#308)', () => {
  it('stores the template and renders its defaults', () => {
    const r = ok(template());
    expect(r.project.variables).toBeDefined();
    expect((r.project.scenes[0] as any).props.headline).toBe('Hello {{name}}');
    // Top-level defaults are filled in on the stored template.
    expect(r.project.render).toEqual({ backend: 'local' });
    const c = r.concrete;
    expect(c.variables).toBeUndefined();
    expect(c.title).toBe('Promo for Ada');
    expect(c.scenes.map((s) => s.id)).toEqual(['hello', 'list', 'product-1']);
    expect(c.scenes[0]!.durationSeconds).toBe(3); // a whole placeholder keeps the number type
    expect(c.scenes[0]!.props).toMatchObject({ headline: 'Hello Ada', accent: '#ff6600' });
    expect((c.scenes[1]!.props as any).items).toEqual([{ text: 'Sign up', done: true }, { text: 'Tell a friend', done: true }].map(({ text }) => ({ text })));
    expect(c.scenes[2]!.props).toMatchObject({ kicker: 'No. 1', headline: 'Kettle for 20 EUR' });
    expect(c.assets[0]).toEqual({ id: 'logo', uri: `asset://${ASSET}`, mediaType: 'image' });
  });

  it('resolves values: conditions, repeat per item, equality', () => {
    const c = ok(template(), {
      name: 'Grace',
      showList: false,
      products: [
        { title: 'Lamp', price: 35 },
        { title: 'Desk', price: 120.5 },
      ],
    }).concrete;
    expect(c.scenes.map((s) => s.id)).toEqual(['hello', 'product-1', 'product-2']);
    expect(c.scenes[2]!.props).toMatchObject({ kicker: 'No. 2', headline: 'Desk for 120.5 EUR' });
    const pro = ok(template(), { name: 'Grace', plan: 'pro' }).concrete;
    expect((pro.scenes[1]!.props as any).items.map((i: any) => i.text)).toEqual(['Sign up', 'Go pro', 'Tell a friend']);
  });

  it('is deterministic and never reads a value again for placeholders', () => {
    const a = ok(template(), { name: '{{plan}}<script>x()</script>' }).concrete;
    const b = ok(template(), { name: '{{plan}}<script>x()</script>' }).concrete;
    expect(a).toEqual(b);
    // The value is data: inserted as text, not expanded and not turned into markup (templates escape their props).
    expect(a.scenes[0]!.props.headline).toBe('Hello {{plan}}<script>x()</script>');
    expect(a.scenes[0]!.html).toBeUndefined();
  });

  it('refuses bad values at values.<name>', () => {
    const t = template();
    expect(issues(t, { name: 'x'.repeat(31) })).toEqual([expect.objectContaining({ path: 'values.name', variable: 'name' })]);
    expect(issues(t, { nme: 'Ada', name: 'Ada' })[0]).toMatchObject({ path: 'values.nme' });
    expect(issues(t, {})[0]).toMatchObject({ path: 'values.name', message: '"name" is required' });
    expect(issues(t, { name: 'A', accent: 'red' })[0]!.path).toBe('values.accent');
    expect(issues(t, { name: 'A', logo: '../etc/passwd' })[0]!.path).toBe('values.logo');
    expect(issues(t, { name: 'A', products: [{ title: 'x' }] })[0]!.path).toBe('values.products.0.price');
    expect(issues(t, { name: 'A', products: Array.from({ length: 6 }, () => ({ title: 'x', price: 1 })) })[0]!.path).toBe('values.products');
    expect(issues(t, { name: 'x'.repeat(MAX_VALUES_BYTES) })[0]!.path).toBe('values');
    expect(issues({ ...t, variables: undefined }, { name: 'A' })[0]!.path).toBe('values');
  });

  it('coerces text cells only when asked (CSV rows)', () => {
    const t = template();
    expect(issues(t, { name: 'A', seconds: '4' })[0]!.path).toBe('values.seconds');
    const r = parseProject(t, { values: { name: 'A', seconds: '4', showList: 'FALSE', products: '[{"title":"Cup","price":"3"}]' }, coerceValues: true });
    expect(r.ok && r.concrete.scenes.map((s) => s.durationSeconds)).toEqual([4, 3]);
  });

  it('reports a resolved value the schema refuses at the placeholder, naming the variable', () => {
    const t = template();
    t.variables.name.maxChars = 200;
    // html-title headline is at most 80 characters.
    const [i] = issues(t, { name: 'y'.repeat(90) });
    expect(i).toMatchObject({ path: 'scenes.0.props.headline', variable: 'name' });
    expect(i!.message).toContain('(from {{name}})');
    // Inside a repeated scene, after a scene left out: the template's index and the item.
    t.variables.products.items.title.maxChars = 100;
    const [j] = issues(t, { name: 'A', showList: false, products: [{ title: 'ok', price: 1 }, { title: 'z'.repeat(80), price: 1 }] });
    expect(j).toMatchObject({ path: 'scenes.2.props.headline' });
    expect(j!.message).toContain('item 2 of "products"');
  });

  it('a text value in a colour prop is still checked as a colour (no CSS from a value)', () => {
    const t = template();
    t.variables.tint = { type: 'text', default: '#000000' };
    t.scenes[0].props.background = '{{tint}}';
    expect(issues(t, { name: 'A', tint: 'red;background:url(https://example.com/x)' })[0]).toMatchObject({ path: 'scenes.0.props.background', variable: 'tint' });
  });

  it('finds template problems in every branch, whatever the values', () => {
    const t = template();
    t.scenes[1].props.items[2].text = '{{nmae}}';
    t.scenes[0].props.subline = 'Price {{item.price}}';
    t.scenes[0].props.kicker = 'broken {{ here';
    t.scenes[1].props.items[0].if = 'missing';
    t.scenes.push({ id: 'raw', engine: 'html', html: '<h1>{{name}}</h1>', durationSeconds: 3 });
    t.scenes[0].props.media = { asset: '{{logo}}' };
    t.audio = { sfx: [{ asset: 'x', atFrame: 0, repeat: 'products' }] };
    t.projectId = '{{name}}';
    const paths = issues(t).map((i) => i.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'scenes.1.props.items.2.text',
        'scenes.0.props.subline',
        'scenes.0.props.kicker',
        'scenes.1.props.items.0.if',
        'scenes.3.html',
        'scenes.0.props.media.asset',
        'audio.sfx.0.repeat',
        'projectId',
      ])
    );
  });

  it('needs a default for every variable and checks it', () => {
    const t = template();
    delete t.variables.plan.default;
    t.variables.accent.default = 'blue';
    t.variables.name.items = { a: { type: 'text' } };
    const paths = issues(t).map((i) => i.path);
    expect(paths).toEqual(expect.arrayContaining(['variables.plan.default', 'variables.accent.default', 'variables.name.items']));
  });

  it('keeps literal braces written as \\{{ and leaves unrelated braces in html alone', () => {
    const t = template();
    t.scenes[0].props.subline = 'Use \\{{name}} literally';
    t.scenes.push({ id: 'raw', engine: 'html', html: '<p>{{ not a variable }}</p>', durationSeconds: 3 });
    const c = ok(t).concrete;
    expect(c.scenes[0]!.props.subline).toBe('Use {{name}} literally');
    expect(c.scenes[3]!.html).toBe('<p>{{ not a variable }}</p>');
  });

  it('refuses if and repeat in a manifest without variables', () => {
    const t = template();
    delete t.variables;
    t.title = 'x';
    t.assets = [];
    t.scenes = [{ id: 'a', if: 'x', engine: 'html', template: 'html-title', durationSeconds: 3, props: { headline: 'h' } }];
    expect(issues(t)[0]).toMatchObject({ path: 'scenes.0.if' });
  });
});
