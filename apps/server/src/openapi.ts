/**
 * The OpenAPI 3.1 document of the REST API (#124), built from the route table
 * (routes.ts) and the Zod input shapes of the MCP tools (mcp.ts), the same
 * sources the parity test checks. Nothing here is written by hand per route
 * except where REST takes its input differently from the tool (OVERRIDES).
 *
 *   GET /v1/openapi.json            served by app.ts (public, like /.well-known/mcp.json)
 *   docs/public/api/openapi.json    written by `pnpm docs:reference`; `--check` fails on drift
 *
 * The rules (docs/API_VERSIONING.md):
 * - `:id` path parameters keep their route name; the description comes from the tool field it stands for.
 * - `idempotencyKey` is the `Idempotency-Key` header; `expectedVersion` is `If-Match` or `?expectedVersion=`.
 * - GET and DELETE take the other tool fields as query parameters, POST, PUT and PATCH as a JSON body.
 * - Every operation needs the bearer API key with the route's scope, named in its security requirement
 *   and in `x-renderweld-scope`, and answers errors with the one envelope `{ error: { code, message, details } }`.
 */
import { z } from 'zod';
import { REST_ROUTES, type RouteEntry } from './routes';
import { TOOLS } from './mcp';
import { rateLimitBuckets, sideEffects } from './matrix';

type Json = Record<string, unknown>;
type Shape = Record<string, z.ZodType>;
type Content = Record<string, { schema: Json }>;

/** How a route takes its input or answers when that differs from the default rules. */
interface Override {
  operationId?: string;
  /** Tool fields that are query parameters (GET/DELETE); replaces the default (every remaining field). */
  query?: string[];
  /** Query parameters REST names differently from the tool, or that the tool does not have. */
  extraQuery?: Array<{ name: string; schema: Json; description: string }>;
  /** The request body: a JSON schema for application/json, or full content; `false`: none. */
  body?: Json | { content: Content; required?: boolean } | false;
  /** Success content; the default is a JSON object. */
  success?: Content;
  /** The route also accepts a signed download link instead of the key. */
  signedLink?: boolean;
  /** If-Match carries something other than the project version (the captions etag). */
  ifMatch?: string;
  /** Tool fields this route does not take (the tool serves another route with them). */
  omit?: string[];
}

const object: Json = { type: 'object', additionalProperties: true };
const binary: Json = { type: 'string', contentMediaType: 'application/octet-stream' };
const csv = (d: string): Json => ({ type: 'string', description: `${d} Comma-separated.` });

const OVERRIDES: Record<string, Override> = {
  'GET /v1/templates': {
    query: ['engine', 'job'],
    extraQuery: [{ name: 'template', schema: csv('Template ids, e.g. big-number,checklist.'), description: 'Only these templates.' }],
  },
  'GET /v1/skills': { operationId: 'list_skills', query: [] },
  'GET /v1/skills/:name': { success: { 'text/markdown': { schema: { type: 'string' } } } },
  'POST /v1/projects': {
    body: {
      anyOf: [
        { type: 'object', required: ['manifest'], properties: { manifest: object }, additionalProperties: false },
        { ...object, description: 'The manifest itself.' },
      ],
    },
  },
  'PATCH /v1/projects/:id': { body: { ...object, description: 'A full manifest (schemaVersion set) or a JSON merge patch (RFC 7396) of the stored one.' } },
  'PATCH /v1/projects/:id/scenes/:sceneId': { body: { ...object, description: 'Fields to change in the scene (merged), e.g. { "durationSeconds": 4 }.' } },
  'PATCH /v1/projects/:id/audio': { body: { ...object, description: 'The audio block: { music?, voice?, sfx? } (merged).' } },
  'POST /v1/projects/:id/brief-check': { body: { type: 'object', properties: { answers: object }, additionalProperties: false, description: 'Empty: the open questions. { answers: { questionId: answer } } records them first (also needs the write scope).' } },
  'POST /v1/brief-check': {
    operationId: 'brief_check_draft',
    omit: ['projectId', 'expectedVersion', 'ask'],
    body: { type: 'object', required: ['manifest'], properties: { manifest: object, answers: object }, additionalProperties: false, description: 'A draft not saved yet ({ brief, output, ... }) or a full manifest, and optional answers merged into it; nothing is stored.' },
  },
  'GET /v1/projects/:id/captions': { query: ['language'] },
  'PATCH /v1/projects/:id/captions': { ifMatch: 'The captions etag from get_captions (instead of etag in the body).' },
  'GET /v1/jobs/:id': {
    query: [],
    extraQuery: [{ name: 'wait', schema: { type: 'integer', minimum: 0, maximum: 50 }, description: 'Long-poll: wait up to this many seconds for the job to finish.' }],
  },
  'GET /v1/jobs/:id/events': { operationId: 'get_job_events', query: [], success: { 'text/event-stream': { schema: { type: 'string' } } } },
  'GET /v1/jobs/:id/logs': { success: { 'application/json': { schema: object }, 'text/plain': { schema: { type: 'string' } } } },
  'GET /v1/renders/:id': { query: [] },
  'GET /v1/renders/:id/captions': { operationId: 'get_render_captions', query: ['language'] },
  'GET /v1/renders/:id/frames': {
    query: ['width', 'layout', 'overlay'],
    extraQuery: [
      { name: 'at', schema: csv('Seconds, e.g. 1.5,3.'), description: 'Frames at these times.' },
      { name: 'frames', schema: csv('Frame numbers, e.g. 0,45.'), description: 'These frames.' },
      { name: 'scenes', schema: csv('scene:start|mid|end, e.g. hook:mid,steps:end.'), description: 'A point in these scenes.' },
      { name: 'every', schema: { type: 'number', exclusiveMinimum: 0 }, description: 'One frame every this many seconds.' },
      { name: 'format', schema: { type: 'string', enum: ['json', 'jpeg'] }, description: 'jpeg returns the contact sheet itself.' },
    ],
    success: { 'application/json': { schema: object }, 'image/jpeg': { schema: binary } },
  },
  'GET /v1/renders/:id/output': {
    operationId: 'download_render_output',
    query: [],
    extraQuery: [
      { name: 'file', schema: { type: 'string' }, description: 'A file of the render (default: its output), e.g. poster.jpg.' },
      { name: 'expires', schema: { type: 'integer' }, description: 'Signed link: expiry, Unix seconds.' },
      { name: 'sig', schema: { type: 'string' }, description: 'Signed link: signature (no API key needed).' },
      { name: 'ws', schema: { type: 'string' }, description: 'Signed link: workspace id.' },
    ],
    success: { 'application/octet-stream': { schema: binary } },
    signedLink: true,
  },
  'GET /v1/assets/:id': { query: [] },
  'GET /v1/assets/:id/file': { operationId: 'get_asset_file', query: [], success: { 'application/octet-stream': { schema: binary } } },
  'POST /v1/assets': {
    body: {
      required: true,
      content: {
        'multipart/form-data': {
          schema: {
            type: 'object',
            required: ['file'],
            properties: {
              file: binary,
              projectId: { type: 'string' },
              assetId: { type: 'string' },
              license: { type: 'string', description: 'Licence metadata as a JSON string.' },
            },
          },
        },
        'application/json': {
          schema: {
            type: 'object',
            required: ['url'],
            description: 'Fetch the file from a public https URL (add_asset_from_url).',
            properties: { url: { type: 'string', format: 'uri' }, projectId: { type: 'string' }, assetId: { type: 'string' }, license: object },
          },
        },
      },
    },
  },
  'POST /v1/config/import': { extraQuery: [{ name: 'dryRun', schema: { type: 'boolean' }, description: 'false applies the import (all or none) when the body is the exported document itself; a dryRun in a { config, dryRun } body wins.' }] },
  'POST /v1/webhooks/:id/test': { extraQuery: [{ name: 'wait', schema: { type: 'number', minimum: 0 }, description: 'Same as waitSeconds in the body.' }] },
  'GET /v1/audit': {
    success: {
      'application/json': { schema: object },
      'application/x-ndjson': { schema: { type: 'string' } },
      'text/csv': { schema: { type: 'string' } },
    },
  },
};

/** Success status of a route, from what its handler answers (checked by test/openapi.test.ts against the app). */
const STATUS: Record<string, number> = {
  'POST /v1/themes': 201,
  'POST /v1/projects': 201,
  'POST /v1/projects/:id/scenes': 201,
  'POST /v1/keys': 201,
  'POST /v1/providers/:id/run': 201,
  'POST /v1/webhooks': 201,
  'POST /v1/workspaces': 201,
  'POST /v1/assets': 201,
  'POST /v1/brand-kits': 201,
  'POST /v1/jobs/:id/retry': 202,
  'POST /v1/projects/:id/batches': 202,
  'POST /v1/projects/:id/preview': 202,
  'POST /v1/projects/:id/renders': 202,
  'POST /v1/webhooks/:id/test': 202,
  'POST /v1/webhooks/:id/resend': 202,
  'POST /v1/webhooks/:id/deliveries/:deliveryId/replay': 202,
  'DELETE /v1/keys/:id': 204,
  'DELETE /v1/projects/:id': 204,
  'DELETE /v1/renders/:id': 204,
  'DELETE /v1/themes/:id': 204,
};

export const routeKey = (r: Pick<RouteEntry, 'method' | 'path'>) => `${r.method} ${r.path}`;
export const successStatus = (r: Pick<RouteEntry, 'method' | 'path'>) => STATUS[routeKey(r)] ?? 200;

/** `/v1/projects/:id/scenes/:sceneId` -> `/v1/projects/{id}/scenes/{sceneId}`. */
export function openApiPath(r: Pick<RouteEntry, 'path' | 'display'>): string {
  return (r.display ?? r.path).replace(/\/:([A-Za-z]+)/g, '/{$1}');
}

/** The tool field `:id` stands for, by the collection before it: `/v1/themes/:id` is themeId. */
const ID_FIELD: Record<string, string> = {
  themes: 'themeId', projects: 'projectId', batches: 'batchId', jobs: 'jobId', renders: 'renderId', assets: 'assetId',
  providers: 'providerId', keys: 'keyId', workspaces: 'workspaceId', webhooks: 'webhookId', 'brand-kits': 'brandKitId',
};
/** Path parameters whose tool field is not `<collection>Id` or the parameter's own name. */
const PATH_FIELD: Record<string, Record<string, string>> = {
  '/v1/legal-holds/:type/:id': { type: 'targetType', id: 'targetId' },
};
function toolField(path: string, param: string): string {
  const mapped = PATH_FIELD[path]?.[param];
  if (mapped) return mapped;
  if (param !== 'id') return param;
  const parts = path.split('/');
  const field = ID_FIELD[parts[parts.indexOf(':id') - 1]!];
  if (!field) throw new Error(`no tool field for :id in ${path}: add its collection to ID_FIELD`);
  return field;
}

/** A Zod schema as an embeddable JSON Schema (draft 2020-12, which OpenAPI 3.1 uses). */
function schemaOf(s: z.ZodType): Json {
  const { $schema: _, ...out } = z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }) as Json;
  if (JSON.stringify(out).includes('"$ref"')) throw new Error('a tool input schema with $ref cannot be embedded');
  return out;
}
const optional = (s: z.ZodType) => s.safeParse(undefined).success;
/** A parameter's schema: its description goes on the parameter, not twice. */
function paramSchema(s: z.ZodType): Json {
  const { description: _, ...schema } = schemaOf(s);
  return schema;
}

const ERROR: Json = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string', description: 'Stable machine-readable code, e.g. not_found, version_conflict (REST API: error codes).' },
        message: { type: 'string', description: 'What went wrong and what to do, for people and agents.' },
        details: { description: 'Extra facts for the code, e.g. the limit that was hit.' },
      },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
};
const header = (description: string, type = 'string') => ({ description, schema: { type } });
const errorResponse = (description: string, headers?: Json) => ({
  description,
  ...(headers ? { headers } : {}),
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
});
const RESPONSES: Record<string, Json> = {
  BadRequest: errorResponse('Malformed input (bad_request, url_not_allowed, unknown_engine, ...).'),
  Unauthorized: errorResponse('No key, or an unknown, expired or revoked key (unauthorized, key_expired, key_revoked).'),
  Forbidden: errorResponse('The key lacks the scope, or is not allowed here (forbidden, ip_not_allowed, licence_required, workspace_suspended, ...).'),
  NotFound: errorResponse('No such resource in this workspace (not_found, unknown_provider, ...).'),
  Conflict: errorResponse('The resource changed or is in another state (conflict, version_conflict, idempotency_in_progress, job_not_finished, ...).'),
  TooLarge: errorResponse('The body is larger than the configured limit (too_large).'),
  UnsupportedMediaType: errorResponse('The body is not of a type this route takes (unsupported_media_type).'),
  Unprocessable: errorResponse('Well-formed input that cannot be used (invalid_manifest, validation_failed, invalid_params, idempotency_conflict, ...).'),
  TooManyRequests: errorResponse('A rate limit, quota or the queue refused the call (rate_limited, quota_exceeded, queue_full, ...).', {
    'Retry-After': header('Seconds to wait before retrying.', 'integer'),
    'RateLimit-Limit': header('Requests per 60 s for this key.', 'integer'),
    'RateLimit-Remaining': header('Requests left in the window.', 'integer'),
    'RateLimit-Reset': header('Seconds until the window resets.', 'integer'),
  }),
  Unavailable: errorResponse('The server is busy or stopping (overloaded, shutting_down, ...); retry after Retry-After.', { 'Retry-After': header('Seconds to wait.', 'integer') }),
  ServerError: errorResponse('Unexpected failure (internal); the X-Request-Id header identifies it in the logs.'),
  Error: errorResponse('Any other error status, in the same envelope (402 cost_acknowledgement_required, 501, 502 provider_failed, 507 storage_limit_exceeded, ...); REST API: errors lists every code.'),
};
const DEPRECATION_HEADERS: Json = {
  Deprecation: header('RFC 9745: when the route was deprecated, "@" and Unix seconds.'),
  Sunset: header('RFC 8594: when the route stops working, an HTTP-date.'),
  Link: header('rel="deprecation" (the notice) and rel="sunset" links.'),
};

function operation(r: RouteEntry, tool: (typeof TOOLS)[number], ids: Set<string>): Json {
  const key = routeKey(r);
  const o = OVERRIDES[key] ?? {};
  const shape: Shape = { ...tool.input };
  for (const f of o.omit ?? []) delete shape[f];
  const parameters: Json[] = [];
  const describe = (s: z.ZodType | undefined) => (s?.description ? { description: s.description } : {});

  for (const [, param] of (r.display ?? r.path).matchAll(/\/:([A-Za-z]+)/g)) {
    const field = toolField(r.path, param!);
    parameters.push({ name: param, in: 'path', required: true, schema: { type: 'string' }, ...describe(shape[field]) });
    delete shape[field];
  }
  if (shape.idempotencyKey) {
    parameters.push({ name: 'Idempotency-Key', in: 'header', required: false, schema: paramSchema(shape.idempotencyKey), ...describe(shape.idempotencyKey) });
    delete shape.idempotencyKey;
  }
  if (shape.expectedVersion) {
    const ev = shape.expectedVersion;
    parameters.push({ name: 'expectedVersion', in: 'query', required: false, schema: paramSchema(ev), ...describe(ev) });
    if (o.ifMatch) parameters.push({ name: 'If-Match', in: 'header', required: false, schema: { type: 'string' }, description: o.ifMatch });
    else {
      parameters.push({ name: 'If-Match', in: 'header', required: false, schema: { type: 'string' }, description: 'The project version you last read (same as expectedVersion).' });
      delete shape.expectedVersion;
    }
  }

  const readOnly = r.method === 'GET' || r.method === 'DELETE';
  let requestBody: Json | undefined;
  if (readOnly) {
    for (const name of o.query ?? Object.keys(shape)) {
      const s = shape[name]!;
      const schema = paramSchema(s);
      parameters.push({ name, in: 'query', required: !optional(s), schema, ...describe(s), ...(schema.type === 'array' ? { style: 'form', explode: false } : {}) });
    }
  } else if (o.body !== false) {
    if (o.body && 'content' in o.body) requestBody = o.body as Json;
    else {
      const fields = Object.keys(shape);
      const schema = o.body ?? (fields.length ? schemaOf(z.object(shape)) : undefined);
      if (schema) requestBody = { required: !!o.body || fields.some((f) => !optional(shape[f]!)), content: { 'application/json': { schema } } };
    }
  }
  for (const q of o.extraQuery ?? []) parameters.push({ name: q.name, in: 'query', required: false, schema: q.schema, description: q.description });

  const operationId = o.operationId ?? tool.name;
  if (ids.has(operationId)) throw new Error(`duplicate operationId ${operationId} (${key}): give it one in OVERRIDES`);
  ids.add(operationId);

  const status = successStatus(r);
  const deprecated = r.deprecated;
  const success: Json = {
    description: status === 204 ? 'Done; no body.' : status === 202 ? 'Accepted: the work runs as a job.' : status === 201 ? 'Created.' : 'OK.',
    ...(deprecated ? { headers: DEPRECATION_HEADERS } : {}),
    ...(status === 204 ? {} : { content: o.success ?? { 'application/json': { schema: object } } }),
  };
  const ref = (name: string) => ({ $ref: `#/components/responses/${name}` });
  const responses: Json = {
    [String(status)]: success,
    400: ref('BadRequest'),
    401: ref('Unauthorized'),
    403: ref('Forbidden'),
    404: ref('NotFound'),
    ...(r.method !== 'GET' ? { 409: ref('Conflict') } : {}),
    ...(requestBody ? { 413: ref('TooLarge'), 415: ref('UnsupportedMediaType') } : {}),
    ...(r.method !== 'GET' || parameters.some((p) => p.in === 'query') ? { 422: ref('Unprocessable') } : {}),
    429: ref('TooManyRequests'),
    500: ref('ServerError'),
    503: ref('Unavailable'),
    default: ref('Error'),
  };
  const security: Json[] = [{ apiKey: [r.scope] }];
  if (o.signedLink) security.push({ signedLink: [] });

  return {
    operationId,
    summary: tool.title,
    description: [tool.description, r.note ? `REST: ${r.note}` : '', `Scope: \`${r.scope}\`. MCP tool: \`${tool.name}\`.`].filter(Boolean).join('\n\n'),
    tags: [(r.display ?? r.path).split('/')[2]!],
    ...(parameters.length ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses,
    security,
    ...(deprecated ? { deprecated: true, 'x-renderweld-sunset': deprecated.sunset ?? null } : {}),
    'x-renderweld-scope': r.scope,
    'x-renderweld-mcp-tool': tool.name,
    // The scope matrix (#289, matrix.ts): what the call changes and the rate-limit buckets and quotas it counts against.
    'x-renderweld-side-effects': sideEffects(r, successStatus),
    'x-renderweld-rate-limit': rateLimitBuckets(r),
  };
}

/** The OpenAPI 3.1 document. `version` is the server's; the committed copy uses the package default. */
export function buildOpenApi(opts: { version: string; serverUrl?: string; routes?: RouteEntry[] }): Json {
  const tools = new Map(TOOLS.map((t) => [t.name, t]));
  const paths: Record<string, Json> = {};
  const ids = new Set<string>();
  for (const r of opts.routes ?? REST_ROUTES) {
    const tool = tools.get(r.tool);
    if (!tool) throw new Error(`route ${routeKey(r)} names unknown tool ${r.tool}`);
    (paths[openApiPath(r)] ??= {})[r.method.toLowerCase()] = operation(r, tool, ids);
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'RenderWeld REST API',
      version: opts.version,
      summary: 'Self-hosted video rendering for AI agents.',
      description:
        'Generated from the server\'s route table and tool schemas (apps/server/src/openapi.ts); every route has an MCP tool with the same capability. ' +
        'Versioning and deprecation: docs/API_VERSIONING.md. Errors always use the envelope { error: { code, message, details } }.',
      license: { name: 'PolyForm Noncommercial 1.0.0, or a RenderWeld Commercial License', url: 'https://renderweld.com/licence' },
    },
    jsonSchemaDialect: 'https://json-schema.org/draft/2020-12/schema',
    servers: [{ url: opts.serverUrl ?? '/', description: opts.serverUrl ? 'This server' : 'The server that serves this document' }],
    security: [{ apiKey: [] }],
    paths,
    components: {
      securitySchemes: {
        apiKey: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'rf_<key>',
          description:
            'An API key (`pnpm keys:create` or POST /v1/keys). The role list of each operation is the scope its key needs: `owner` implies every scope, `admin` every scope but `owner`, `write` and `render` include `read`.',
        },
        signedLink: { type: 'apiKey', in: 'query', name: 'sig', description: 'A signed download link from get_render_output (sig, expires, file, ws), valid until it expires.' },
      },
      schemas: { Error: ERROR },
      responses: RESPONSES,
    },
  };
}
