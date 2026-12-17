import { z } from 'zod';

/**
 * Templates (#308): a manifest with `variables` is a template. Its string fields may hold `{{name}}` placeholders,
 * any object in it may carry `if`, and a scene may carry `repeat` (one scene per item of a list variable).
 * `resolveTemplate` turns a template and a set of values into a plain manifest, which is then validated like any
 * other. Nothing is evaluated: a placeholder is a name, a condition is a name with an optional equality test, and
 * values are inserted as data, never read again for placeholders (docs/public/manifest/variables.md, D-165).
 */

export const VARIABLE_TYPES = ['text', 'number', 'boolean', 'colour', 'url', 'asset', 'list'] as const;
/** Fields of one item of a list variable. */
export const ITEM_FIELD_TYPES = ['text', 'number', 'boolean', 'colour', 'url'] as const;
export const MAX_VARIABLES = 50;
export const MAX_LIST_ITEMS = 50;
export const MAX_TEXT_CHARS = 5000;
/** The JSON of one set of values (a render_project call, a batch row). */
export const MAX_VALUES_BYTES = 64 * 1024;

const NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
/** Names that only exist inside a repeated scene. */
const RESERVED = new Set(['item', 'index']);
const COLOUR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const STORE_ASSET = /^(?:asset:\/\/)?(ast-[0-9a-f]{16})$/;
/** `\{{` (a literal `{{`), a placeholder, or a `{{` that opens nothing valid. */
const TOKEN = /\\\{\{|\{\{\s*([a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)?)\s*\}\}|\{\{/g;
const WHOLE = /^\{\{\s*([a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)?)\s*\}\}$/;
const CONDITION = /^(!?)([a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)?)$/;

const variableName = z
  .string()
  .regex(NAME, 'a name starts with a letter and has up to 40 letters, digits and underscores')
  .refine((n) => !RESERVED.has(n), '"item" and "index" are reserved for repeated scenes');

const itemField = z
  .object({
    type: z.enum(ITEM_FIELD_TYPES),
    description: z.string().max(300).optional(),
    maxChars: z.number().int().min(1).max(MAX_TEXT_CHARS).optional(),
    /** Used when an item leaves the field out; without one, every item must give it. */
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  })
  .strict();

export const variableDefinition = z
  .object({
    type: z.enum(VARIABLE_TYPES),
    description: z.string().max(300).optional(),
    /** The value when none is given: the template as stored renders with its defaults (its preview). */
    default: z.unknown(),
    /** A call that passes values (render_project, resolve_project, a batch row) must give this one. */
    required: z.boolean().optional(),
    /** text: the longest value, in characters (default and cap 5000). */
    maxChars: z.number().int().min(1).max(MAX_TEXT_CHARS).optional(),
    /** list: the fields of each item, for `{{item.<field>}}` in a repeated scene. */
    items: z.record(variableName, itemField).optional(),
    /** list: the most items (default and cap 50). */
    maxItems: z.number().int().min(1).max(MAX_LIST_ITEMS).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const only = (key: 'maxChars' | 'items' | 'maxItems', type: string) => {
      if (v[key] !== undefined && v.type !== type) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is only for type "${type}"` });
    };
    only('maxChars', 'text');
    only('items', 'list');
    only('maxItems', 'list');
    if (v.type === 'list' && (!v.items || !Object.keys(v.items).length)) ctx.addIssue({ code: 'custom', path: ['items'], message: 'a list variable names the fields of its items, e.g. { "name": { "type": "text" } }' });
    if (v.default === undefined) {
      ctx.addIssue({ code: 'custom', path: ['default'], message: 'every variable has a default: the template renders with its defaults when no value is given (resolve_project, previews)' });
      return;
    }
    const r = checkValue(v as VariableDefinition, v.default, false);
    if ('error' in r) ctx.addIssue({ code: 'custom', path: ['default', ...(r.path ?? [])], message: r.error });
  });

export const projectVariables = z
  .record(variableName, variableDefinition)
  .refine((r) => Object.keys(r).length >= 1 && Object.keys(r).length <= MAX_VARIABLES, `declare 1 to ${MAX_VARIABLES} variables`)
  .describe(
    'Makes the manifest a template (#308): `{{name}}` in string fields, `if` on objects, `repeat` on scenes. Each variable: { type: text|number|boolean|colour|url|asset|list, default, required?, description?, maxChars? (text), items and maxItems (list) }.'
  );

export type VariableDefinition = z.infer<typeof variableDefinition>;
export type ProjectVariables = z.infer<typeof projectVariables>;
type Scalar = string | number | boolean;
export type VariableValue = Scalar | Array<Record<string, Scalar>>;
export type VariableValues = Record<string, VariableValue>;

/** `if` on an object: a name (true when the value is set and not false, 0 or ""), `!name`, or one equality test. */
export const condition = z.union([
  z.string().regex(CONDITION, 'a condition is a variable name, "!name", or { "var": "name", "equals": value }'),
  z.object({ var: z.string().min(1).max(81), equals: z.union([z.string(), z.number(), z.boolean()]) }).strict(),
  z.object({ var: z.string().min(1).max(81), notEquals: z.union([z.string(), z.number(), z.boolean()]) }).strict(),
]);
export type Condition = z.infer<typeof condition>;

type FieldDef = { type: string; maxChars?: number | undefined; items?: Record<string, FieldDef> | undefined; maxItems?: number | undefined; default?: unknown };

/** One value checked against its type. `coerce` reads text cells (a CSV row): numbers, true/false and JSON lists. */
export function checkValue(def: FieldDef, raw: unknown, coerce: boolean): { value: VariableValue } | { error: string; path?: Array<string | number> } {
  switch (def.type) {
    case 'text': {
      const s = coerce && (typeof raw === 'number' || typeof raw === 'boolean') ? String(raw) : raw;
      if (typeof s !== 'string') return { error: 'expected text' };
      const max = def.maxChars ?? MAX_TEXT_CHARS;
      if ([...s].length > max) return { error: `at most ${max} characters (this is ${[...s].length})` };
      return { value: s };
    }
    case 'number': {
      const n = coerce && typeof raw === 'string' && /^-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?$/.test(raw.trim()) ? Number(raw.trim()) : raw;
      if (typeof n !== 'number' || !Number.isFinite(n)) return { error: 'expected a number' };
      return { value: n };
    }
    case 'boolean': {
      const b = coerce && typeof raw === 'string' && /^(true|false)$/i.test(raw.trim()) ? raw.trim().toLowerCase() === 'true' : raw;
      if (typeof b !== 'boolean') return { error: 'expected true or false' };
      return { value: b };
    }
    case 'colour':
      if (typeof raw !== 'string' || !COLOUR.test(raw)) return { error: 'expected a colour as #rgb, #rrggbb or #rrggbbaa' };
      return { value: raw };
    case 'url': {
      if (typeof raw !== 'string' || raw.length > 2048) return { error: 'expected an https URL (at most 2048 characters)' };
      try {
        if (new URL(raw).protocol !== 'https:') return { error: 'expected an https URL' };
      } catch {
        return { error: 'expected an https URL' };
      }
      return { value: raw };
    }
    case 'asset': {
      const m = typeof raw === 'string' ? STORE_ASSET.exec(raw) : null;
      if (!m) return { error: 'expected a stored asset id, ast-<16 hex digits> (upload_asset returns it)' };
      return { value: `asset://${m[1]}` };
    }
    case 'list': {
      let list = raw;
      if (coerce && typeof raw === 'string' && raw.trim().startsWith('[')) {
        try {
          list = JSON.parse(raw);
        } catch {
          return { error: 'expected a list: a JSON array of items' };
        }
      }
      if (!Array.isArray(list)) return { error: 'expected a list of items' };
      const max = def.maxItems ?? MAX_LIST_ITEMS;
      if (list.length > max) return { error: `at most ${max} items (this has ${list.length})` };
      const out: Array<Record<string, Scalar>> = [];
      for (const [i, item] of list.entries()) {
        if (!isPlainObject(item)) return { error: 'expected an object', path: [i] };
        const fields = def.items ?? {};
        for (const k of Object.keys(item)) if (!fields[k]) return { error: `unknown field; the fields are ${Object.keys(fields).join(', ')}`, path: [i, k] };
        const o: Record<string, Scalar> = {};
        for (const [k, f] of Object.entries(fields)) {
          if (item[k] === undefined) {
            if (f.default === undefined) return { error: 'missing (the field has no default)', path: [i, k] };
            o[k] = f.default as Scalar;
            continue;
          }
          const r = checkValue(f, item[k], coerce);
          if ('error' in r) return { error: r.error, path: [i, k] };
          o[k] = r.value as Scalar;
        }
        out.push(o);
      }
      return { value: out };
    }
  }
  return { error: `unknown type "${def.type}"` };
}

export interface TemplateIssue {
  path: string;
  message: string;
  /** The variable the problem comes from, when there is one. */
  variable?: string;
}

/**
 * The values a resolution uses: each given value checked against its variable, the default for the rest. A value for
 * an undeclared variable and a missing `required` one are problems (paths `values.<name>`).
 */
export function resolveValues(variables: ProjectVariables, input: unknown, opts: { coerce?: boolean } = {}): { values: VariableValues; issues: TemplateIssue[] } {
  const issues: TemplateIssue[] = [];
  const values: VariableValues = {};
  if (input !== undefined && input !== null && !isPlainObject(input)) return { values, issues: [{ path: 'values', message: 'values must be an object of variable names to values' }] };
  const given = (input ?? {}) as Record<string, unknown>;
  if (input !== undefined && input !== null && JSON.stringify(input).length > MAX_VALUES_BYTES) {
    return { values, issues: [{ path: 'values', message: `values are larger than ${MAX_VALUES_BYTES} bytes of JSON` }] };
  }
  for (const k of Object.keys(given)) {
    if (!variables[k]) issues.push({ path: `values.${k}`, variable: k, message: `"${k}" is not a variable of this template; its variables are ${Object.keys(variables).join(', ')}` });
  }
  for (const [name, def] of Object.entries(variables)) {
    const raw = given[name];
    if (raw === undefined || raw === null) {
      if (def.required && input !== undefined && input !== null) issues.push({ path: `values.${name}`, variable: name, message: `"${name}" is required` });
      const d = checkValue(def, def.default, false);
      if ('value' in d) values[name] = d.value;
      continue;
    }
    const r = checkValue(def, raw, opts.coerce === true);
    if ('error' in r) issues.push({ path: ['values', name, ...(r.path ?? [])].join('.'), variable: name, message: `${name}: ${r.error}` });
    else values[name] = r.value;
  }
  return { values, issues };
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const truthy = (v: unknown) => v !== undefined && v !== null && v !== false && v !== 0 && v !== '' && !(Array.isArray(v) && v.length === 0);
/** Paths whose strings are never substituted. */
const VERBATIM = new Set(['schemaVersion', 'projectId']);
const isMarkup = (path: Array<string | number>) => path.length === 3 && path[0] === 'scenes' && (path[2] === 'html' || path[2] === 'css');
const isAssetUri = (path: Array<string | number>) => path.length === 3 && path[0] === 'assets' && path[2] === 'uri';

interface Scope {
  /** The list a repeated scene is repeated for, and its item fields. */
  list?: { name: string; fields: Record<string, FieldDef> };
  item?: Record<string, Scalar>;
  index?: number;
}

/**
 * Template problems that do not depend on the values: unknown names, `{{` that opens nothing, placeholders where they
 * are not substituted (html, css, schemaVersion, projectId), an asset variable outside an asset's uri, a list
 * variable in text, `item.*` and `index` outside a repeated scene, `repeat` outside `scenes`, malformed `if`. Every
 * branch is checked, also those the defaults leave out.
 */
export function templateIssues(manifest: Record<string, unknown>, variables: ProjectVariables): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  const at = (path: Array<string | number>) => path.join('.') || '(root)';
  const known = (name: string, scope: Scope): FieldDef | 'index' | null => {
    if (name === 'index') return scope.list ? 'index' : null;
    if (name.startsWith('item.')) return scope.list?.fields[name.slice(5)] ?? null;
    return name.includes('.') ? null : (variables[name] ?? null);
  };
  const unknownMessage = (name: string, scope: Scope) =>
    name === 'index' || name.startsWith('item.')
      ? scope.list
        ? `"${name}": the items of "${scope.list.name}" have the fields ${Object.keys(scope.list.fields).join(', ')}`
        : `"${name}" only exists inside a scene with repeat`
      : `"${name}" is not a declared variable; declare it in variables (declared: ${Object.keys(variables).join(', ')})`;
  const checkString = (s: string, path: Array<string | number>, scope: Scope) => {
    if (!s.includes('{{')) return;
    const markup = isMarkup(path);
    for (const m of s.matchAll(TOKEN)) {
      if (m[0] === '\\{{') continue;
      const name = m[1];
      if (!name) {
        if (!markup) issues.push({ path: at(path), message: '"{{" starts a placeholder: write {{name}} with a declared variable, or \\{{ for two literal braces' });
        continue;
      }
      const def = known(name, scope);
      if (markup) {
        if (def) issues.push({ path: at(path), variable: name, message: `{{${name}}} is not substituted in html or css (a value could become markup): put the text in a template's props instead` });
        continue;
      }
      if (!def) {
        issues.push({ path: at(path), variable: name, message: unknownMessage(name, scope) });
        continue;
      }
      if (VERBATIM.has(String(path[0])) && path.length === 1) issues.push({ path: at(path), variable: name, message: `${path[0]} cannot hold a placeholder` });
      const type = def === 'index' ? 'number' : def.type;
      if (type === 'list') issues.push({ path: at(path), variable: name, message: `"${name}" is a list: use it with repeat on a scene, and {{item.<field>}} inside that scene` });
      if (type === 'asset' && !(isAssetUri(path) && WHOLE.test(s))) issues.push({ path: at(path), variable: name, message: `"${name}" is an asset: it goes alone in the uri of an entry of assets ("uri": "{{${name}}}"), and scenes name that entry's id` });
      if (type !== 'asset' && isAssetUri(path)) issues.push({ path: at(path), variable: name, message: `an asset's uri takes an asset variable; "${name}" is ${type}` });
    }
  };
  const checkCondition = (c: unknown, path: Array<string | number>, scope: Scope) => {
    const r = condition.safeParse(c);
    if (!r.success) {
      issues.push({ path: at(path), message: r.error.issues[0]?.message ?? 'invalid condition' });
      return;
    }
    const name = typeof r.data === 'string' ? CONDITION.exec(r.data)![2]! : r.data.var;
    const def = known(name, scope);
    if (!def) issues.push({ path: at(path), variable: name, message: unknownMessage(name, scope) });
    else if (def !== 'index' && def.type === 'list' && typeof r.data !== 'string') issues.push({ path: at(path), variable: name, message: `"${name}" is a list: test it by name (true when it has items)` });
  };
  const walk = (node: unknown, path: Array<string | number>, scope: Scope) => {
    if (typeof node === 'string') return checkString(node, path, scope);
    if (Array.isArray(node)) return node.forEach((x, i) => walk(x, [...path, i], scope));
    if (!isPlainObject(node)) return;
    let inner = scope;
    if (node.repeat !== undefined) {
      const isScene = path.length === 2 && path[0] === 'scenes';
      const def = typeof node.repeat === 'string' ? variables[node.repeat] : undefined;
      if (!isScene) issues.push({ path: at([...path, 'repeat']), message: 'repeat is for scenes: one scene per item of a list variable' });
      else if (!def || def.type !== 'list') issues.push({ path: at([...path, 'repeat']), message: 'repeat names a list variable of this template' });
      else inner = { list: { name: node.repeat as string, fields: (def.items ?? {}) as Record<string, FieldDef> } };
    }
    if (node.if !== undefined) {
      if (path.length === 0) issues.push({ path: 'if', message: 'the manifest itself cannot have if' });
      else checkCondition(node.if, [...path, 'if'], inner);
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'if' || k === 'repeat' || (path.length === 0 && k === 'variables')) continue;
      walk(v, [...path, k], inner);
    }
  };
  walk(manifest, [], {});
  return issues;
}

export interface ResolvedTemplate {
  /** The manifest without variables, if and repeat; not validated yet. */
  manifest: Record<string, unknown>;
  /** Maps a path of the resolved manifest to the template's (scenes repeated or left out shift indexes). */
  mapPath(path: string): { path: string; variable?: string; note?: string };
}

/**
 * Resolve a template with checked values (resolveValues): placeholders substituted, objects whose `if` is false
 * left out, repeated scenes expanded (id `<id>-<n>` unless the id has a placeholder; `{{index}}` counts from 1).
 * A string that is exactly one placeholder takes the value with its type (a number stays a number); inside longer
 * text the value is written as text. An asset entry whose uri comes from a variable loses its sha256, bytes and
 * contentType (they described the default's file). Call templateIssues first.
 */
export function resolveTemplate(manifest: Record<string, unknown>, values: VariableValues): ResolvedTemplate {
  const map = new Map<string, { tpl: string; variable?: string }>();
  const notes = new Map<string, string>();
  const lookup = (name: string, scope: Scope): unknown => (name === 'index' ? scope.index : name.startsWith('item.') ? scope.item?.[name.slice(5)] : values[name]);
  const test = (c: Condition, scope: Scope): boolean => {
    if (typeof c === 'string') {
      const [, not, name] = CONDITION.exec(c)!;
      return not ? !truthy(lookup(name!, scope)) : truthy(lookup(name!, scope));
    }
    const v = lookup(c.var, scope);
    return 'equals' in c ? v === c.equals : v !== c.notEquals;
  };
  const substitute = (s: string, tpl: Array<string | number>, res: Array<string | number>, scope: Scope): unknown => {
    if (!s.includes('{{') || isMarkup(tpl) || (tpl.length === 1 && VERBATIM.has(String(tpl[0])))) return s;
    const whole = WHOLE.exec(s);
    const used: string[] = [];
    let out: unknown;
    if (whole) {
      used.push(whole[1]!);
      out = lookup(whole[1]!, scope);
    } else {
      out = s.replace(TOKEN, (m, name: string | undefined) => {
        if (m === '\\{{') return '{{';
        used.push(name!);
        return String(lookup(name!, scope));
      });
    }
    map.set(res.join('.'), { tpl: tpl.join('.'), variable: [...new Set(used)].join(', ') });
    return out;
  };
  const DROP = Symbol('drop');
  const walk = (node: unknown, tpl: Array<string | number>, res: Array<string | number>, scope: Scope): unknown => {
    if (typeof node === 'string') return substitute(node, tpl, res, scope);
    if (Array.isArray(node)) {
      const out: unknown[] = [];
      node.forEach((x, i) => {
        // Repeated scenes become one scene per item.
        if (tpl.length === 1 && tpl[0] === 'scenes' && isPlainObject(x) && typeof x.repeat === 'string') {
          const items = (values[x.repeat] ?? []) as Array<Record<string, Scalar>>;
          items.forEach((item, n) => {
            const s: Scope = { item, index: n + 1 };
            if (x.if !== undefined && !test(x.if as Condition, s)) return;
            const at = [...res, out.length];
            map.set(at.join('.'), { tpl: [...tpl, i].join('.') });
            notes.set(at.join('.'), `scene repeated for item ${n + 1} of "${x.repeat}"`);
            const { repeat: _r, if: _c, ...rest } = x;
            const scene = walk(rest, [...tpl, i], at, s) as Record<string, unknown>;
            if (typeof rest.id === 'string' && !rest.id.includes('{{')) scene.id = `${rest.id}-${n + 1}`;
            out.push(scene);
          });
          return;
        }
        const v = walk(x, [...tpl, i], [...res, out.length], scope);
        if (v === DROP) return;
        const key = [...res, out.length].join('.');
        if (out.length !== i && !map.has(key)) map.set(key, { tpl: [...tpl, i].join('.') });
        out.push(v);
      });
      return out;
    }
    if (!isPlainObject(node)) return node;
    if (tpl.length > 0 && node.if !== undefined && !test(node.if as Condition, scope)) return DROP;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === 'if' || (tpl.length === 0 && k === 'variables')) continue;
      const r = walk(v, [...tpl, k], [...res, k], scope);
      if (r !== DROP) out[k] = r;
    }
    if (tpl.length === 2 && tpl[0] === 'assets' && typeof node.uri === 'string' && WHOLE.test(node.uri)) {
      delete out.sha256;
      delete out.bytes;
      delete out.contentType;
    }
    return out;
  };
  const resolved = walk(manifest, [], [], {}) as Record<string, unknown>;
  return {
    manifest: resolved,
    mapPath(path: string) {
      const segs = path === '(root)' ? [] : path.split('.');
      let note: string | undefined;
      for (let i = segs.length; i > 0; i--) {
        const n = notes.get(segs.slice(0, i).join('.'));
        if (n && !note) note = n;
      }
      for (let i = segs.length; i > 0; i--) {
        const e = map.get(segs.slice(0, i).join('.'));
        if (!e) continue;
        const rest = segs.slice(i).join('.');
        return { path: rest ? `${e.tpl}.${rest}` : e.tpl, ...(i === segs.length && e.variable ? { variable: e.variable } : {}), ...(note ? { note } : {}) };
      }
      return { path, ...(note ? { note } : {}) };
    },
  };
}
