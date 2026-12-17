import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { isLanguageTag } from '@renderweld/project-schema';
import { weakKeyReason } from '../keyStrength';

/**
 * The configuration schema: every setting of RenderWeld in one typed Zod
 * object, with per-key metadata (environment variables, start-up only or
 * runtime-changeable, secret or not, default, description).
 *
 * Sources, lowest to highest precedence (docs/DECISIONS.md D-029):
 *   1. defaults (below)
 *   2. the config file (RENDERWELD_CONFIG: YAML or JSON, same nesting as here)
 *   3. environment variables (RENDERWELD_*, then aliases such as
 *      DATABASE_URL; every secret also as <NAME>_FILE)
 *   4. runtime settings set over REST/MCP (PATCH /v1/config, update_config),
 *      stored in the database; only keys with scope "runtime"
 *
 * docs/CONFIG.md is generated from this file (`pnpm docs:config`).
 */

export type SettingScope = 'startup' | 'runtime';
/** How an environment variable's text is turned into a value. */
export type SettingKind = 'string' | 'integer' | 'number' | 'boolean' | 'list' | 'enum' | 'path' | 'url';

export interface SettingMeta {
  kind: SettingKind;
  description: string;
  /** "startup": read once when the server starts; "runtime": PATCH /v1/config applies it immediately. */
  scope: SettingScope;
  /** Primary environment variable (RENDERWELD_*). */
  env: string;
  /** Other accepted names, lower precedence than `env` (existing names keep working). */
  aliases?: string[];
  /** Never returned, logged or put in errors; shown as "set" / "not set". Read from <NAME>_FILE too. */
  secret?: boolean;
  /** Static default, or computed from other effective values. */
  default?: unknown | ((get: (key: string) => unknown) => unknown);
  /** How docs show a computed default. */
  defaultText?: string;
  /** Providers/backends read this name from their environment object; runtime values are written there. */
  providerEnv?: string;
  /** Code outside the server reads this name from process.env; values from the file or RENDERWELD_* are exported to it. */
  processEnv?: string;
  /** Reserved for a feature that is not built yet (the issue that builds it). */
  placeholder?: string;
  example?: string;
}

type Getter = (key: string) => unknown;
const META = new Map<z.ZodType, SettingMeta>();

function setting<T extends z.ZodType>(schema: T, meta: SettingMeta): T {
  META.set(schema, meta);
  return schema;
}

// Factories, not shared instances: each setting needs its own schema object (metadata is keyed by it).
const port = () => z.number().int().min(0).max(65535);
const nonNegative = () => z.number().int().min(0);
const positive = () => z.number().int().min(1);
const hostName = () => z
  .string()
  .min(1)
  .max(253)
  .regex(/^(\[[0-9a-f:.]+\]|[a-z0-9.:-]+)$/i, 'a host name such as studio.example.com (no scheme, path or port)');
const httpUrl = () => z
  .string()
  .regex(/^https?:\/\/[^\s/]+(\/[^\s]*)?$/, 'must start with http:// or https://')
  .transform((s) => s.replace(/\/+$/, ''));
const nonEmpty = () => z.string().min(1);

export const ConfigSchema = z.object({
  server: z.object({
    host: setting(nonEmpty(), {
      kind: 'string',
      scope: 'startup',
      env: 'RENDERWELD_HOST',
      default: '127.0.0.1',
      description: 'Bind address. Keep loopback unless a TLS proxy is in front (`0.0.0.0` in the Docker image).',
    }),
    port: setting(port(), { kind: 'integer', scope: 'startup', env: 'RENDERWELD_PORT', default: 4321, description: 'TCP port (`0` picks a free one).' }),
    publicUrl: setting(httpUrl().optional(), {
      kind: 'url',
      scope: 'startup',
      env: 'RENDERWELD_PUBLIC_URL',
      example: 'https://studio.example.com',
      description:
        'Public base URL: used in output links and allowed as Host on `/mcp`. Without it, links in answers use the scheme and Host the request came in on when that Host is allowed (localhost or `server.allowedHosts`), and are relative otherwise.',
    }),
    allowedHosts: setting(z.array(hostName().transform((h) => h.toLowerCase())).max(100), {
      kind: 'list',
      scope: 'runtime',
      env: 'RENDERWELD_ALLOWED_HOSTS',
      default: [],
      example: 'renderweld,studio.internal',
      description: 'Extra host names accepted on `/mcp` (DNS-rebinding protection), besides localhost and the public URL host. Comma-separated in the environment.',
    }),
    trustProxy: setting(z.boolean(), {
      kind: 'boolean',
      scope: 'runtime',
      env: 'RENDERWELD_TRUST_PROXY',
      default: false,
      description:
        'Take the client address from the last entry of `X-Forwarded-For` (set by your reverse proxy) instead of the TCP peer, for the audit log and per-key IP allowlists, and, when `server.publicUrl` is unset, the scheme of links from the last `X-Forwarded-Proto`. Only turn it on behind a proxy that sets those headers.',
    }),
    role: setting(z.enum(['all', 'api', 'worker']), {
      kind: 'enum',
      scope: 'startup',
      env: 'RENDERWELD_ROLE',
      default: 'all',
      description:
        'What this instance does (D-076). `all`: serve REST/MCP and render (one instance). `api`: serve REST/MCP and enqueue jobs, never render. `worker`: claim and render jobs from the database queue; serves only `/healthz`, `/readyz` and `/metrics`. `api` and `worker` need PostgreSQL or MySQL and remote storage (or `storage.localShared`); see docs/providers/queue-and-scaling.md.',
    }),
    workerConcurrency: setting(z.number().int().min(1).max(64).optional(), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_WORKER_CONCURRENCY',
      defaultText: '`limits.renderConcurrency`',
      description:
        'Jobs one `worker` (or `all`) instance claims and renders at the same time. Unset: `limits.renderConcurrency` (which can then be changed at runtime). Scale out with more worker instances rather than a high value here.',
    }),
    workerOnce: setting(z.boolean(), {
      kind: 'boolean',
      scope: 'startup',
      env: 'RENDERWELD_WORKER_ONCE',
      default: false,
      description:
        'Run as `renderweld worker --once` (D-100): claim at most one job, render it and exit (0 succeeded, cancelled or nothing queued; 1 failed; 75 handed back, lease lost, or the `--job` still queued; see docs/providers/backends.md). For job platforms that start one container per unit (KEDA ScaledJob, Azure Container Apps event jobs, AWS Batch, Cloud Run Jobs, ECS RunTask). Implies `server.role` `worker` (same database and storage rules); serves no HTTP.',
    }),
  }),
  dashboard: z.object({
    enabled: setting(z.boolean(), {
      kind: 'boolean',
      scope: 'runtime',
      env: 'RENDERWELD_DASHBOARD_ENABLED',
      default: false,
      description:
        'Serve the web dashboard at `/dashboard` (D-115; docs/public/install/dashboard.md): live jobs with cancel and retry, and the library of projects and renders. Off: `/dashboard` answers 404. It is a client of the public REST API: people sign in with an API key, and every call is checked against that key\'s scopes. Same Host check as `/mcp` (`server.publicUrl`, `server.allowedHosts`), a strict Content-Security-Policy, no cookies and no external hosts. Not served by `worker` instances.',
    }),
  }),
  mcp: z.object({
    apps: setting(z.boolean(), {
      kind: 'boolean',
      scope: 'runtime',
      env: 'RENDERWELD_MCP_APPS',
      default: true,
      description:
        'MCP Apps (#354; docs/public/mcp/tools.md): show a render\'s progress, a player, the storyboard and the QA report inside MCP clients that support the `io.modelcontextprotocol/ui` extension. Only a client that declares it gets the `ui://` views and the links to them; every other client gets the same answers as with this off. The views are static pages built with the dashboard, run in the client\'s sandbox, call tools through the client with the caller\'s own key and scopes, and load pictures and video only from short-lived signed links to this server. Off: no client gets them.',
    }),
  }),
  queue: z.object({
    driver: setting(z.enum(['auto', 'inprocess', 'database']), {
      kind: 'enum',
      scope: 'startup',
      env: 'RENDERWELD_QUEUE_DRIVER',
      default: 'auto',
      description:
        'Job queue (D-075). `inprocess`: the instance runs the jobs it accepted (one instance; jobs interrupted by a restart are marked failed). `database`: jobs are claimed from the database with leases (`SELECT ... FOR UPDATE SKIP LOCKED` on PostgreSQL/MySQL, an atomic update on SQLite), so several workers share them and a crashed worker\'s job is retried. `auto`: `database` for the `api` and `worker` roles, else `inprocess`.',
    }),
    leaseSeconds: setting(z.number().int().min(2).max(3600), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_QUEUE_LEASE_SECONDS',
      default: 60,
      description:
        'Database queue: how long a claimed job belongs to its worker without a heartbeat. Workers renew the lease every quarter of this; a job whose lease ran out (the worker crashed or lost the database) is queued again, or failed after `queue.maxAttempts`.',
    }),
    maxAttempts: setting(z.number().int().min(1).max(20), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_QUEUE_MAX_ATTEMPTS',
      default: 3,
      description: 'Database queue: claims per job. A job whose lease expired this many times is failed with `lease_expired` instead of being queued again.',
    }),
    pollIntervalMs: setting(z.number().int().min(50).max(60_000), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_QUEUE_POLL_INTERVAL_MS',
      default: 1000,
      description:
        'Database queue: how often an idle worker looks for queued jobs, and how often `get_job waitSeconds` re-reads a job running on another instance. Empty polls back off up to `queue.pollMaxIntervalMs`; on database errors the interval backs off exponentially up to 30 s.',
    }),
    pollMaxIntervalMs: setting(z.number().int().min(50).max(300_000), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_QUEUE_POLL_MAX_INTERVAL_MS',
      default: 5000,
      description:
        'Database queue, `queue.dispatch` `poll` (D-105): after each poll that finds nothing, an idle worker waits twice as long as the last time, from `queue.pollIntervalMs` up to this; a poll that claims a job goes back to `queue.pollIntervalMs`, so a busy queue is polled as before. It bounds the extra queue wait after an idle period (a job enqueued then waits at most this long for a worker with a free slot) and cuts idle database load. Set it to `queue.pollIntervalMs` for no backoff. Also the poll while a `notify` listener is disconnected.',
    }),
    dispatch: setting(z.enum(['poll', 'notify', 'sqs', 'redis']), {
      kind: 'enum',
      scope: 'startup',
      env: 'RENDERWELD_QUEUE_DISPATCH',
      default: 'poll',
      description:
        'How workers of the database queue learn that a job is ready (D-105; the database stays the queue of record either way). `poll`: idle workers look every `queue.pollIntervalMs`, backing off to `queue.pollMaxIntervalMs`. `notify` (PostgreSQL only): the transaction that queues a job sends `NOTIFY` and workers `LISTEN` on one direct session connection each, so idle workers stop polling and are woken within milliseconds; a fallback poll every `queue.dispatchFallbackSeconds` claims anything a lost message did not announce. `LISTEN` does not work through PgBouncer in transaction or statement mode: set `database.directUrl` then (a worker checks delivery at start and refuses to start without it). Refused at start on MySQL and SQLite. `sqs` (Amazon SQS standard queue, `queue.sqs.*`) and `redis` (Redis Streams with a consumer group, `queue.redis.*`), on every database: the transaction that queues a job writes an outbox row, each instance\'s relay publishes the job id, one worker receives it, wakes its normal fair claim and acknowledges the message after that claim; idle workers wait on the broker instead of the database, and the broker\'s queue depth can drive an autoscaler. A broker that is down never blocks an enqueue (the outbox keeps the row and retries) and workers poll until it answers. Set the same value on every instance. NATS JetStream is planned (docs/providers/queue-and-scaling.md).',
    }),
    dispatchFallbackSeconds: setting(z.number().int().min(1).max(3600), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_QUEUE_DISPATCH_FALLBACK_SECONDS',
      default: 30,
      description:
        '`queue.dispatch` `notify`, `sqs`, `redis`: how often an idle worker still polls while its listener is connected, so a job whose message was lost (a dropped connection, a job queued by a process without the dispatch setting) waits at most this long. Lower values cost one claim transaction per idle worker per interval. With `sqs` and `redis` also how often each instance\'s outbox relay looks for rows it did not publish at once (another instance stopped before publishing).',
    }),
    sqs: z.object({
      queueUrl: setting(httpUrl().optional(), {
        kind: 'url',
        scope: 'startup',
        env: 'RENDERWELD_QUEUE_SQS_QUEUE_URL',
        example: 'https://sqs.eu-west-1.amazonaws.com/123456789012/renderweld-jobs',
        description: '`queue.dispatch` `sqs`: the URL of an SQS **standard** queue (not FIFO) that only this deployment uses. Required with `sqs`. The api and workers need `sqs:SendMessage`; workers also `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:ChangeMessageVisibility` and `sqs:GetQueueAttributes`.',
      }),
      region: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'startup',
        env: 'RENDERWELD_QUEUE_SQS_REGION',
        defaultText: 'the region in `queue.sqs.queueUrl`, else the AWS default (`AWS_REGION`)',
        example: 'eu-west-1',
        description: '`queue.dispatch` `sqs`: AWS region of the queue.',
      }),
      endpoint: setting(httpUrl().optional(), {
        kind: 'url',
        scope: 'startup',
        env: 'RENDERWELD_QUEUE_SQS_ENDPOINT',
        description: '`queue.dispatch` `sqs`: SQS API endpoint override (a VPC endpoint, or LocalStack in tests). Empty: the regional AWS endpoint.',
      }),
      accessKeyId: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_QUEUE_SQS_ACCESS_KEY_ID',
        secret: true,
        description: '`queue.dispatch` `sqs`: access key id. Leave unset to use the ambient AWS identity (IAM role, IRSA / web identity, `AWS_*` variables). A change at runtime applies to the next SQS call.',
      }),
      secretAccessKey: setting(nonEmpty().optional(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_QUEUE_SQS_SECRET_ACCESS_KEY', secret: true, description: '`queue.dispatch` `sqs`: secret access key (with `accessKeyId`).' }),
      sessionToken: setting(nonEmpty().optional(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_QUEUE_SQS_SESSION_TOKEN', secret: true, description: '`queue.dispatch` `sqs`: session token for temporary keys (optional).' }),
      visibilityTimeoutSeconds: setting(z.number().int().min(5).max(43_200), {
        kind: 'integer',
        scope: 'startup',
        env: 'RENDERWELD_QUEUE_SQS_VISIBILITY_TIMEOUT_SECONDS',
        default: 30,
        description:
          '`queue.dispatch` `sqs`: visibility timeout set on every receive. A message received by a worker that stops before deleting it (deleted after the claim it woke) becomes visible to the other workers after this long; its claim is then a no-op. Shorter: a lost message wakes another worker sooner; it must stay longer than a claim takes (milliseconds) plus network hiccups.',
      }),
    }),
    redis: z.object({
      url: setting(nonEmpty().regex(/^rediss?:\/\//, 'must start with redis:// or rediss://').optional(), {
        kind: 'string',
        scope: 'startup',
        env: 'RENDERWELD_QUEUE_REDIS_URL',
        secret: true,
        example: 'rediss://renderweld@redis.internal:6380/0',
        description: '`queue.dispatch` `redis`: the Redis server (6.2 or later; Streams, XAUTOCLAIM). `rediss://` connects with TLS. Required with `redis`. Secret because the URL may hold a password (prefer `queue.redis.password`).',
      }),
      password: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_QUEUE_REDIS_PASSWORD',
        secret: true,
        description: '`queue.dispatch` `redis`: password (Redis AUTH; the user name comes from the URL). Overrides a password in `queue.redis.url`. A change at runtime reconnects.',
      }),
      tlsCaFile: setting(nonEmpty().optional(), {
        kind: 'path',
        scope: 'startup',
        env: 'RENDERWELD_QUEUE_REDIS_TLS_CA_FILE',
        description: '`queue.dispatch` `redis` with `rediss://`: a PEM file with the CA that signed the server certificate (private CAs). Unset: the system CAs.',
      }),
      stream: setting(nonEmpty().max(200), {
        kind: 'string',
        scope: 'startup',
        env: 'RENDERWELD_QUEUE_REDIS_STREAM',
        default: 'reelforge:jobs',
        description: '`queue.dispatch` `redis`: stream key. Deployments sharing a Redis server need different keys.',
      }),
      group: setting(nonEmpty().max(200), {
        kind: 'string',
        scope: 'startup',
        env: 'RENDERWELD_QUEUE_REDIS_GROUP',
        default: 'reelforge-workers',
        description: '`queue.dispatch` `redis`: consumer group the workers read through (created with the stream if missing).',
      }),
      claimIdleSeconds: setting(z.number().int().min(5).max(86_400), {
        kind: 'integer',
        scope: 'startup',
        env: 'RENDERWELD_QUEUE_REDIS_CLAIM_IDLE_SECONDS',
        default: 30,
        description:
          '`queue.dispatch` `redis`: an entry delivered to a worker that stopped before acknowledging it (acknowledged after the claim it woke) is reclaimed by another worker with XAUTOCLAIM after it was pending this long; its claim is then a no-op.',
      }),
      maxLength: setting(z.number().int().min(1000).max(100_000_000), {
        kind: 'integer',
        scope: 'startup',
        env: 'RENDERWELD_QUEUE_REDIS_MAX_LENGTH',
        default: 100_000,
        description: '`queue.dispatch` `redis`: the stream is trimmed to about this many entries (XADD MAXLEN ~). Entries trimmed before a worker read them are covered by the fallback poll.',
      }),
    }),
    notifyJitterMs: setting(z.number().int().min(0).max(5000), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_QUEUE_NOTIFY_JITTER_MS',
      default: 50,
      description:
        '`queue.dispatch` `notify`: a message wakes every idle worker, so each waits a random delay of up to this long before it claims, and skips the claim when other workers already claimed the announced jobs meanwhile (each claim is announced too). Larger: fewer empty claims per job when many workers are idle; smaller: less added queue wait (on average this divided by the number of idle workers, plus one).',
    }),
    shutdownGraceSeconds: setting(z.number().int().min(0).max(3600), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_QUEUE_SHUTDOWN_GRACE_SECONDS',
      default: 30,
      description:
        'On SIGTERM a worker stops claiming and waits this long for its running jobs; jobs still running then are stopped and handed back to the queue (database queue), so another worker takes them at once. Keep the orchestrator\'s grace period (Kubernetes `terminationGracePeriodSeconds`) longer.',
    }),
    onceWaitMs: setting(z.number().int().min(0).max(600_000).optional(), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_QUEUE_ONCE_WAIT_MS',
      defaultText: '3 × `queue.pollIntervalMs`',
      description:
        '`worker --once`: how long to wait for a queued job before exiting 0 with nothing done, so a job platform does not pay for an idle container. `renderweld worker --once --wait-ms N` overrides it.',
    }),
    priorityAgingSeconds: setting(z.number().int().min(0).max(86_400), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_QUEUE_PRIORITY_AGING_SECONDS',
      default: 600,
      description:
        'Job priorities (D-103): jobs are claimed `interactive` (previews) first, then `standard` (renders), then `batch`. A `batch` job that has waited this long is claimed as `standard` (never as `interactive`), so a steady stream of renders cannot starve batch work. `0`: strict classes (batch waits while any higher job can be claimed).',
    }),
  }),
  limits: z.object({
    rateLimitPerMinute: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_RATE_LIMIT_PER_MINUTE',
      default: 300,
      description: 'Requests per minute per API key (`0` disables the limit).',
    }),
    rateLimitStore: setting(z.enum(['auto', 'memory', 'database']), {
      kind: 'enum',
      scope: 'startup',
      env: 'RENDERWELD_RATE_LIMIT_STORE',
      default: 'auto',
      description:
        'Where per-key request counts live (D-078). `memory`: a token bucket per instance (with several API instances each allows the full limit). `database`: a sliding 60-second window from one counter per key and minute in the database, shared by every instance. `auto`: `database` when the job queue is `database`, else `memory`.',
    }),
    preAuthPerMinute: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_PRE_AUTH_RATE_LIMIT_PER_MINUTE',
      default: 1200,
      description:
        'Requests per minute per client address (`server.trustProxy` decides which one; IPv6 per /64), checked before the API key is looked up, so a flood costs no database work. Per instance, in memory. Several keys behind one address share it, so keep it above `limits.rateLimitPerMinute`. `0` disables it.',
    }),
    authFailuresPerMinute: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_AUTH_FAILURES_PER_MINUTE',
      default: 20,
      description:
        'Failed authentications (missing, unknown, revoked or expired key) per minute per client address; the one that uses them up locks the address out (`limits.authLockoutSeconds`). While locked out, its requests get `429` without a key lookup. Per instance, in memory. `0` disables the lockout.',
    }),
    authLockoutSeconds: setting(positive(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_AUTH_LOCKOUT_SECONDS',
      default: 60,
      description: 'The first lockout after too many failed authentications; each further lockout of the same address doubles, up to `limits.authLockoutMaxSeconds`.',
    }),
    authLockoutMaxSeconds: setting(positive(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_AUTH_LOCKOUT_MAX_SECONDS',
      default: 3600,
      description: 'The longest lockout. An address with no failed authentication for this long starts over at `limits.authLockoutSeconds`.',
    }),
    maxUploadBytes: setting(positive(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_UPLOAD_BYTES',
      default: 200 * 1024 * 1024,
      description: 'Largest asset upload or URL import, in bytes. Uploads and imports are streamed to a temporary file and stopped as soon as they pass it (`413 too_large`); they are never held in memory whole.',
    }),
    maxJsonBytes: setting(z.number().int().min(1024), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_JSON_BYTES',
      default: 2 * 1024 * 1024,
      description: 'Largest JSON request body, in bytes.',
    }),
    renderConcurrency: setting(z.number().int().min(1).max(64), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_RENDER_CONCURRENCY',
      default: 1,
      description: 'Renders at the same time. Measured best: the number of vCPUs; memory about 0.3 GB plus 0.6 GB per render for 1080x1920 (docs/public/install/sizing.md, `pnpm bench:docker`). More than the vCPUs only slows each render: on 1 vCPU two at once finished fewer an hour than one. A lower value lets running renders finish.',
    }),
    maxInflightRequests: setting(z.number().int().min(0).max(100_000), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_INFLIGHT_REQUESTS',
      default: 64,
      description:
        'Requests one instance works on at the same time (0 = no limit). One more waits up to `limits.inflightWaitMs` for a slot, then is answered with `503 overloaded` and `Retry-After: 1`, instead of queueing behind the database pool until a timeout or a 500 (D-117, docs/SCALE.md). Not counted: `/healthz`, `/readyz`, `/metrics`, long-polls (`?wait=`) and event streams, which hold no database connection while they wait. Keep it a small multiple of the database pool (`connection_limit`, 10 for an api instance): more requests in progress than the pool serves only wait inside it.',
    }),
    inflightWaitMs: setting(z.number().int().min(0).max(60_000), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_INFLIGHT_WAIT_MS',
      default: 3000,
      description:
        'How long a request over `limits.maxInflightRequests` waits for a slot, first come first served, before `503 overloaded` (milliseconds; 0 = refuse at once). Absorbs short bursts; keep it below your clients\' timeouts.',
    }),
    // Resource limits (D-090, D-091; docs/security/HARDENING.md). `0` turns a job or provider cap off.
    maxQueuedJobsPerKey: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_QUEUED_JOBS_PER_KEY',
      default: 100,
      description:
        'Unfinished render and preview jobs (queued or running) one API key may have. Another start is refused with `429 too_many_jobs` and `Retry-After` until one finishes. Counted in the database, so it holds across instances. Raise it (or `0`) for one organisation key that feeds a large worker fleet. `0`: no limit.',
    }),
    maxQueuedJobs: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_QUEUED_JOBS',
      // Scale-aware (D-090): a single box keeps its queue bounded; the database queue scales with the database and the worker fleet.
      default: (get: Getter) => {
        const driver = get('queue.driver');
        const database = driver === 'database' || (driver === 'auto' && get('server.role') !== 'all');
        return database ? 0 : 1000;
      },
      defaultText: '`1000` with the in-process queue, `0` (no limit) with the database queue',
      description:
        'Render and preview jobs that may wait in the queue in total (every key, every instance). A start beyond it is refused with `429 queue_full` and `Retry-After`. The default follows the effective queue (`queue.driver`, `server.role`): a single instance keeps its queue bounded, the database queue is unbounded because the database and autoscaled workers absorb the load. `0`: no limit. With the database queue, a value here makes every start in the deployment wait for one shared row lock (held for two database round trips per start), which caps the total start rate; prefer `maxQueuedJobsPerKey` there unless the queue itself must be bounded.',
    }),
    maxRunningJobsPerKey: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_RUNNING_JOBS_PER_KEY',
      default: 0,
      description:
        "Jobs of one API key that run at the same time; that key's other jobs wait while other keys' jobs run. Off by default: jobs are always claimed fairly across keys (the key with the fewest running jobs first), so one key cannot starve others, and a single organisation key can still use every worker. Set it to reserve capacity. With several workers claiming at the same moment a key may briefly get one more. `0`: no limit.",
    }),
    maxEstimatedWaitSeconds: setting(z.number().int().min(0).max(86_400), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_ESTIMATED_WAIT_SECONDS',
      default: 0,
      description:
        'Admission control (D-103): refuse a new render or preview with `429 queue_full`, `Retry-After` and `details` (queued jobs ahead, estimated wait) when its estimated queue wait is longer than this. The estimate is measured, not configured: the smaller of how long the oldest queued job of the same or a higher priority has waited and the jobs ahead divided by the claim throughput of the last minutes (shared by every instance through the database). Checked in the same statement as the job caps. `0`: off.',
    }),
    maxRenderSeconds: setting(z.number().int().min(1).max(14_400), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_RENDER_SECONDS',
      default: 180,
      description:
        'Longest render or preview, in seconds. Longer projects are refused with `422 render_limit_exceeded`. Up to 14400 (4 hours, the most a manifest describes); long renders need disk for every clip and time per frame, so raise `maxRenderFrames` with it and consider `render.fanOut` (docs/CONFIG.md, #302).',
    }),
    maxRenderFrames: setting(z.number().int().min(1).max(864_000), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_RENDER_FRAMES',
      default: 5400,
      description: 'Most frames in one render or preview (duration × fps; 5400 is 180 s at 30 fps or 90 s at 60 fps; at most 864000, 4 hours at 60 fps). Refused with `422 render_limit_exceeded`.',
    }),
    maxScenes: setting(z.number().int().min(1).max(2000), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_SCENES',
      default: 50,
      description: 'Most scenes in one render (up to 2000, the most a manifest holds). Refused with `422 render_limit_exceeded`.',
    }),
    maxRenderDimension: setting(z.number().int().min(16).max(4096), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_RENDER_DIMENSION',
      default: 3840,
      description: 'Largest output width or height in pixels (3840 allows 4K in either orientation; the schema allows 4096). Refused with `422 render_limit_exceeded`.',
    }),
    maxRenderFps: setting(z.number().int().min(24).max(60), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_MAX_RENDER_FPS',
      default: 60,
      description: 'Highest output frame rate (supported: 23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60). Refused with `422 render_limit_exceeded`.',
    }),
    providerRunsPerKeyPerDay: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_PROVIDER_RUNS_PER_KEY_PER_DAY',
      default: 500,
      description:
        'Provider calls (`run_provider`, `generate_voice`) one API key may make per UTC day; cached results do not count, failed calls do. Refused with `429 provider_limit_exceeded` until midnight UTC. Counted in the database across instances. `0`: no limit.',
    }),
    providerRunsPerDay: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_PROVIDER_RUNS_PER_DAY',
      default: 0,
      description:
        "Provider calls per UTC day for the whole server (every key and instance): a budget for the operator's own paid provider accounts. Off by default; set it from your provider plan (docs/security/HARDENING.md recommends one). Refused with `429 provider_budget_exhausted` until midnight UTC. `0`: no limit.",
    }),
  }),
  assets: z.object({
    builtins: setting(z.boolean(), {
      kind: 'boolean',
      scope: 'runtime',
      env: 'RENDERWELD_ASSETS_BUILTINS',
      default: true,
      description:
        'Offer the read-only built-in assets that ship in the image (#441): the Lucide icon set (ISC; `list_assets` with `kind: "icon"`, templates\' `icon` prop). Off: `list_assets kind=icon` lists none and a manifest that names an icon is refused, so agents use only your own uploads. Applies at once; projects that already name icons fail validation until they drop them.',
    }),
    documentMaxBytes: setting(positive(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_ASSETS_DOCUMENT_MAX_BYTES',
      default: 25 * 1024 * 1024,
      description:
        'Largest source document (#434: PDF, Markdown, plain text, HTML kept as text), in bytes, refused with `413 too_large` before it is read; `limits.maxUploadBytes` still caps every upload. Documents are stored and returned as they are, never rendered or run.',
    }),
    dataMaxBytes: setting(positive(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_ASSETS_DATA_MAX_BYTES',
      default: 5 * 1024 * 1024,
      description:
        'Largest data file (#434: CSV, TSV, JSON), in bytes, refused with `413 too_large` before it is parsed. Data files are parsed on upload (64 columns, 1,000 characters a cell, JSON nested 8 levels at most) and refused with `422 invalid_data_file` when malformed.',
    }),
    dataMaxRows: setting(z.number().int().min(1).max(1_000_000), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_ASSETS_DATA_MAX_ROWS',
      default: 10_000,
      description: 'Most rows in a data file (#434), the header not counted; parsing stops at the first row past it (`422 invalid_data_file`). A chart reads at most 24 of them (`dataAsset.rows`).',
    }),
  }),
  storage: z.object({
    dataDir: setting(nonEmpty(), {
      kind: 'path',
      scope: 'startup',
      env: 'RENDERWELD_DATA_DIR',
      default: 'data',
      defaultText: '`./data` (`/data` in Docker)',
      description: 'Asset and render files, caches, the URL signing key, and the SQLite database by default.',
    }),
    cacheDir: setting(nonEmpty(), {
      kind: 'path',
      scope: 'startup',
      env: 'RENDERWELD_CACHE_DIR',
      default: (get: Getter) => join(absolute(String(get('storage.dataDir'))), 'cache'),
      defaultText: '`<dataDir>/cache`',
      description: 'Engine bundle and provider result cache.',
    }),
    driver: setting(z.enum(['local', 's3', 'azure', 'gcs']), {
      kind: 'enum',
      scope: 'startup',
      env: 'RENDERWELD_STORAGE_DRIVER',
      default: 'local',
      description:
        'Where asset and render files are kept (D-065): `local` (the data directory), `s3` (any S3-compatible API: AWS S3, Cloudflare R2, Backblaze B2, Wasabi, DigitalOcean Spaces, MinIO, GCS with HMAC keys), `azure` (Azure Blob Storage) or `gcs` (Google Cloud Storage, native). Move existing files with `renderweld storage migrate --to <driver>`.',
    }),
    localShared: setting(z.boolean(), {
      kind: 'boolean',
      scope: 'startup',
      env: 'RENDERWELD_STORAGE_LOCAL_SHARED',
      default: false,
      description:
        'Declare that the local data directory is ONE shared volume mounted by every instance (NFS, Amazon EFS, Azure Files, a ReadWriteMany PVC). Only then may the `api` and `worker` roles start with `storage.driver: local`; without it they refuse, because each instance would see only its own files.',
    }),
    downloads: setting(z.enum(['auto', 'presigned', 'proxy']), {
      kind: 'enum',
      scope: 'runtime',
      env: 'RENDERWELD_STORAGE_DOWNLOADS',
      default: 'auto',
      description:
        'How `downloadUrl` links are made. `auto`/`presigned`: a time-limited URL signed by the bucket when the driver can sign (falls back to the server otherwise); `proxy`: always a signed link to this server, which streams the file (with Range support).',
    }),
    signedUrlTtlSeconds: setting(z.number().int().min(60).max(604_800), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_STORAGE_SIGNED_URL_TTL_SECONDS',
      default: 3600,
      description:
        'How long a `downloadUrl` works (#312): render outputs, posters, contact sheets, captions and batch outputs, signed by this server or by the bucket (60 seconds to 7 days, the longest a bucket signature allows). Links already issued keep their own expiry; a link signed with temporary credentials (an IAM role) stops when they expire, whichever comes first.',
    }),
    requestTimeoutSeconds: setting(z.number().int().min(1).max(3600), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_STORAGE_REQUEST_TIMEOUT_SECONDS',
      default: 120,
      description: 'Remote storage: a request whose connection stays silent this long (a stalled transfer) is aborted and retried. Not a limit on the total transfer time.',
    }),
    connectTimeoutSeconds: setting(z.number().int().min(1).max(300), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_STORAGE_CONNECT_TIMEOUT_SECONDS',
      default: 10,
      description: 'Remote storage: connection timeout in seconds.',
    }),
    maxAttempts: setting(z.number().int().min(1).max(10), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_STORAGE_MAX_ATTEMPTS',
      default: 4,
      description: 'Remote storage: attempts per request (the first plus retries with exponential backoff and jitter) on throttling, 5xx and network errors.',
    }),
    s3: z.object({
      bucket: setting(nonEmpty().optional(), { kind: 'string', scope: 'startup', env: 'RENDERWELD_S3_BUCKET', description: 'Bucket (required for `s3`).' }),
      region: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'startup',
        env: 'RENDERWELD_S3_REGION',
        defaultText: '`us-east-1`',
        description: 'Region (`auto` for Cloudflare R2; any value for MinIO).',
      }),
      endpoint: setting(httpUrl().optional(), {
        kind: 'url',
        scope: 'startup',
        env: 'RENDERWELD_S3_ENDPOINT',
        example: 'https://<account>.r2.cloudflarestorage.com',
        description: 'S3-compatible endpoint (R2, B2, Wasabi, Spaces, MinIO, `https://storage.googleapis.com` for GCS interop). Empty for AWS.',
      }),
      publicEndpoint: setting(httpUrl().optional(), {
        kind: 'url',
        scope: 'startup',
        env: 'RENDERWELD_S3_PUBLIC_ENDPOINT',
        description: 'Endpoint used only in signed download URLs, when clients reach the bucket under another name than the server does. Default: `endpoint`.',
      }),
      forcePathStyle: setting(z.boolean(), {
        kind: 'boolean',
        scope: 'startup',
        env: 'RENDERWELD_S3_FORCE_PATH_STYLE',
        default: false,
        description: 'Path-style URLs (`https://host/bucket/key`); needed for MinIO and most self-hosted endpoints.',
      }),
      serverSideEncryption: setting(z.enum(['AES256', 'aws:kms', 'aws:kms:dsse']).optional(), {
        kind: 'enum',
        scope: 'startup',
        env: 'RENDERWELD_S3_SSE',
        description: 'Server-side encryption sent with every write: `AES256` (SSE-S3), `aws:kms` (SSE-KMS) or `aws:kms:dsse`. Unset: the bucket default. Not every S3-compatible service supports KMS.',
      }),
      kmsKeyId: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'startup',
        env: 'RENDERWELD_S3_KMS_KEY_ID',
        description: 'KMS key id or ARN for `aws:kms` / `aws:kms:dsse` (optional: the account\'s AWS managed key otherwise).',
      }),
      prefix: setting(nonEmpty().optional(), { kind: 'string', scope: 'startup', env: 'RENDERWELD_S3_PREFIX', example: 'studio', description: 'Key prefix inside the bucket (share a bucket).' }),
      accessKeyId: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_S3_ACCESS_KEY_ID',
        secret: true,
        description: 'Access key id. Leave unset to use the ambient identity (IAM role, IRSA / web identity, `AWS_*` variables).',
      }),
      secretAccessKey: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_S3_SECRET_ACCESS_KEY',
        secret: true,
        description: 'Secret access key (with `accessKeyId`).',
      }),
      sessionToken: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_S3_SESSION_TOKEN',
        secret: true,
        description: 'Session token for temporary keys (optional).',
      }),
    }),
    azure: z.object({
      container: setting(nonEmpty().optional(), { kind: 'string', scope: 'startup', env: 'RENDERWELD_AZURE_STORAGE_CONTAINER', description: 'Blob container (required for `azure`).' }),
      connectionString: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_AZURE_STORAGE_CONNECTION_STRING',
        aliases: ['AZURE_STORAGE_CONNECTION_STRING'],
        secret: true,
        description: 'Connection string (with an account key for signed URLs). Leave unset to use managed identity with `accountUrl`.',
      }),
      accountUrl: setting(httpUrl().optional(), {
        kind: 'url',
        scope: 'startup',
        env: 'RENDERWELD_AZURE_STORAGE_ACCOUNT_URL',
        example: 'https://<account>.blob.core.windows.net',
        description: 'Account URL, used with the ambient identity (managed identity, workload identity) when there is no connection string.',
      }),
      managedIdentityClientId: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'startup',
        env: 'RENDERWELD_AZURE_MANAGED_IDENTITY_CLIENT_ID',
        description: 'Client id of a user-assigned managed identity (optional).',
      }),
      prefix: setting(nonEmpty().optional(), { kind: 'string', scope: 'startup', env: 'RENDERWELD_AZURE_STORAGE_PREFIX', description: 'Blob name prefix inside the container.' }),
      encryptionScope: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'startup',
        env: 'RENDERWELD_AZURE_STORAGE_ENCRYPTION_SCOPE',
        description: 'Encryption scope for every write (customer-managed keys). Unset: the container default.',
      }),
    }),
    gcs: z.object({
      bucket: setting(nonEmpty().optional(), { kind: 'string', scope: 'startup', env: 'RENDERWELD_GCS_BUCKET', description: 'Bucket (required for `gcs`).' }),
      projectId: setting(nonEmpty().optional(), { kind: 'string', scope: 'startup', env: 'RENDERWELD_GCS_PROJECT_ID', description: 'Google Cloud project (optional; detected from the credentials).' }),
      prefix: setting(nonEmpty().optional(), { kind: 'string', scope: 'startup', env: 'RENDERWELD_GCS_PREFIX', description: 'Object name prefix inside the bucket.' }),
      kmsKeyName: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'startup',
        env: 'RENDERWELD_GCS_KMS_KEY_NAME',
        example: 'projects/<p>/locations/<l>/keyRings/<r>/cryptoKeys/<k>',
        description: 'Cloud KMS key for every write (CMEK). Unset: the bucket default.',
      }),
      credentialsJson: setting(nonEmpty().optional(), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_GCS_CREDENTIALS_JSON',
        secret: true,
        description: 'Service-account key (the JSON file\'s contents; `_FILE` takes the file). Leave unset to use workload identity / Application Default Credentials.',
      }),
      apiEndpoint: setting(httpUrl().optional(), { kind: 'url', scope: 'startup', env: 'RENDERWELD_GCS_API_ENDPOINT', description: 'Another API endpoint (an emulator); empty for Google Cloud.' }),
    }),
    retention: z.object({
      renderDays: setting(z.number().int().min(0).max(36500), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_STORAGE_RETENTION_RENDER_DAYS',
        default: 0,
        description: 'Delete renders and previews older than this many days (`0`: keep). The newest `keepLastRendersPerProject` of each project are always kept (D-068).',
      }),
      keepLastRendersPerProject: setting(z.number().int().min(0).max(10000), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_STORAGE_RETENTION_KEEP_LAST',
        default: 0,
        description: 'Always keep the newest N renders of each project (`0`: no minimum). Without `renderDays`, everything older than the newest N is deleted.',
      }),
      previewDays: setting(z.number().int().min(0).max(36500), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_STORAGE_RETENTION_PREVIEW_DAYS',
        default: 0,
        description:
          'Delete previews (`preview_scene`, run ids `prv_...`) older than this many days (#312), so previews can go sooner than renders. `0`: previews follow `renderDays`. The keep-last minimum and legal holds apply as for renders.',
      }),
      sourceAssetDays: setting(z.number().int().min(0).max(36500), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_STORAGE_RETENTION_SOURCE_ASSET_DAYS',
        default: 0,
        description:
          'Delete source documents and data files (#434: PDF, Markdown, text, CSV, TSV, JSON) older than this many days that no project\'s current manifest, template variable default or render batch names (#312). `0` (default): keep. Assets under a legal hold are kept. Renders already made keep their output; an older project version that names a deleted asset no longer renders (as with `delete_asset`).',
      }),
      mediaAssetDays: setting(z.number().int().min(0).max(36500), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_STORAGE_RETENTION_MEDIA_ASSET_DAYS',
        default: 0,
        description:
          'Delete images, video, audio and fonts older than this many days that no project\'s current manifest, template variable default or render batch names (#312). `0` (default): keep. Assets under a legal hold are kept.',
      }),
      orphanGraceHours: setting(z.number().int().min(1).max(8760), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_STORAGE_RETENTION_ORPHAN_GRACE_HOURS',
        default: 24,
        description:
          'The orphan sweep (`run_orphan_sweep`, #312) removes asset and project files with no database row only when every file of that asset or project is older than this many hours, so an upload or a render being written is never taken for an orphan.',
      }),
      tempHours: setting(z.number().int().min(1).max(8760), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_STORAGE_RETENTION_TEMP_HOURS',
        default: 24,
        description: 'Remove unfinished render uploads and staging directories (crashed or killed renders) older than this many hours.',
      }),
      cacheDays: setting(z.number().int().min(0).max(3650), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_STORAGE_RETENTION_CACHE_DAYS',
        default: 30,
        description: 'Remove local copies of remote assets and renders (`<cacheDir>/storage`) unused for this many days (`0`: keep).',
      }),
      sweepIntervalMinutes: setting(z.number().int().min(0).max(10080), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_STORAGE_SWEEP_INTERVAL_MINUTES',
        default: 60,
        description: 'Run the storage cleanup on this schedule (`0`: only on demand with `run_storage_cleanup` / `POST /v1/storage/cleanup`).',
      }),
    }),
  }),
  database: z.object({
    url: setting(nonEmpty(), {
      kind: 'string',
      scope: 'startup',
      env: 'RENDERWELD_DATABASE_URL',
      aliases: ['DATABASE_URL'],
      secret: true,
      default: (get: Getter) => `file:${join(absolute(String(get('storage.dataDir'))), 'reelforge.db')}`,
      defaultText: '`file:<dataDir>/reelforge.db` (SQLite)',
      example: 'postgresql://renderweld:<password>@db:5432/renderweld',
      description: 'Database: `file:` (SQLite), `postgresql://...`, `mysql://...` or `mariadb://...`. Secret because the URL usually holds a password.',
    }),
    readUrl: setting(nonEmpty().optional(), {
      kind: 'string',
      scope: 'startup',
      env: 'RENDERWELD_DATABASE_READ_URL',
      aliases: ['DATABASE_READ_URL'],
      secret: true,
      example: 'postgresql://renderweld:<password>@db-replica:5432/renderweld',
      description:
        'A read replica of `database.url` (PostgreSQL or MySQL; refused with SQLite) for the list reads that tolerate lag: list_projects, list_project_versions, list_jobs, list_assets, list_themes, list_audit_events and audit exports. Job state, claims, quotas, rate limits, keys, licence, idempotency and every read-then-write stay on `database.url`. Unset: everything uses `database.url`. Never migrated. See docs/providers/queue-and-scaling.md#read-replica.',
    }),
    workerConnectionLimit: setting(nonNegative(), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_DB_WORKER_CONNECTION_LIMIT',
      default: 3,
      description:
        'Pool size of a `worker` role process when its database URL has no `?connection_limit=` (claims, heartbeats and progress need few connections; hundreds of workers at the drivers\' default of 10 each would exhaust the database). `0`: the driver default (10). Other roles keep the driver default. Sizing: docs/providers/queue-and-scaling.md#connection-pooling.',
    }),
    directUrl: setting(nonEmpty().optional(), {
      kind: 'string',
      scope: 'startup',
      env: 'RENDERWELD_DATABASE_DIRECT_URL',
      aliases: ['DATABASE_DIRECT_URL'],
      secret: true,
      defaultText: '`database.url`',
      example: 'postgresql://renderweld:<password>@db:5432/renderweld',
      description:
        'A direct session connection to the PostgreSQL server, for what a transaction-mode pooler cannot carry. Today: the `LISTEN` connection of `queue.dispatch` `notify` (one per worker). Required when `database.url` goes through PgBouncer in transaction or statement mode (or a similar pooler); the queries keep using `database.url`. Unset: `database.url`. Secret because the URL usually holds a password.',
    }),
    migrateOnStart: setting(z.boolean(), {
      kind: 'boolean',
      scope: 'startup',
      env: 'RENDERWELD_MIGRATE_ON_START',
      default: true,
      description: 'Apply pending migrations on start. Off: refuse to start while migrations are pending (run `renderweld migrate`).',
    }),
    connectTimeoutSeconds: setting(nonNegative(), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_DB_CONNECT_TIMEOUT_SECONDS',
      default: 30,
      description: 'Keep retrying the first database connection this long (a database container may still be starting).',
    }),
  }),
  security: z.object({
    secretKey: setting(z.string().min(32, 'must be at least 32 characters (e.g. `openssl rand -base64 32`)').optional(), {
      kind: 'string',
      scope: 'startup',
      env: 'RENDERWELD_SECRET_KEY',
      secret: true,
      description:
        'Encrypts secrets stored in the database (provider keys, licence key) with AES-256-GCM and keys the integrity seal of the stored licence state. At least 32 characters: `openssl rand -base64 32`. **Required by the release edition**: it does not start without it (#305). A dev build without it refuses to store secrets and seals the licence state with a random key in `<dataDir>/licence-seal.key` (instances sharing a database then need the same secret key). Keep it safe: losing it makes stored secrets unreadable.',
    }),
    bootstrapKey: setting(
      z
        .string()
        .max(200)
        .superRefine((v, ctx) => {
          const why = weakKeyReason(v);
          if (why) ctx.addIssue({ code: 'custom', message: why });
        })
        .optional(),
      {
        kind: 'string',
        scope: 'startup',
        env: 'RENDERWELD_BOOTSTRAP_KEY',
        secret: true,
        description:
          'First admin API key: `rf_` + at least 32 random URL-safe characters (`rf_$(openssl rand -hex 24)`); low-entropy values are refused. Stored hashed as key "bootstrap" on start if no key exists.',
      }
    ),
    // MCP authorization (#305, D-112): OAuth 2.1 access tokens on /mcp next to API keys.
    oauth: z.object({
      issuer: setting(z.string().regex(/^https?:\/\/[^\s/]+(\/[^\s]*)?$/, 'must start with https:// (http:// only for a local test issuer)').optional(), {
        kind: 'url',
        scope: 'startup',
        env: 'RENDERWELD_MCP_OAUTH_ISSUER',
        example: 'https://auth.example.com/realms/studio',
        description:
          'Turns on OAuth for `/mcp`: the issuer identifier of your authorization server, exactly as in its tokens\' `iss` (trailing slash included). `/mcp` then also accepts its JWT access tokens (asymmetric signatures, keys from its JWKS) with `renderweld:read`, `renderweld:write`, `renderweld:render`, `renderweld:admin` or `renderweld:owner` (instance settings, workspaces) in `scope`/`scp`, and serves `/.well-known/oauth-protected-resource`. API keys keep working. Unset: API keys only.',
      }),
      audience: setting(httpUrl().optional(), {
        kind: 'url',
        scope: 'startup',
        env: 'RENDERWELD_MCP_OAUTH_AUDIENCE',
        example: 'https://studio.example.com/mcp',
        description: 'What a token\'s `aud` must contain: this server\'s MCP URL (RFC 8707 resource indicator). Default: `server.publicUrl` + `/mcp` (one of them is required with an issuer).',
      }),
      jwksUrl: setting(httpUrl().optional(), {
        kind: 'url',
        scope: 'startup',
        env: 'RENDERWELD_MCP_OAUTH_JWKS_URL',
        description: 'The issuer\'s JWKS. Default: `jwks_uri` from its metadata (`/.well-known/oauth-authorization-server`, then OpenID discovery).',
      }),
      workspaceClaim: setting(z.string().regex(/^[A-Za-z0-9_:./-]{1,100}$/, 'a claim name such as renderweld_workspace').optional(), {
        kind: 'string',
        scope: 'startup',
        env: 'RENDERWELD_MCP_OAUTH_WORKSPACE_CLAIM',
        example: 'renderweld_workspace',
        description:
          'The access-token claim that names the workspace a token acts in (#479), e.g. a custom claim your authorization server adds per client or organisation. Set: every token must carry it as a string naming an existing workspace (`401 invalid_token` otherwise; a suspended workspace gives `403 workspace_suspended`, as for its keys), and everything the token reads or writes stays in that workspace. Unset: tokens act in the default workspace.',
      }),
      blockedSubjects: setting(z.array(z.string().min(1).max(255).regex(/^[^\s,]+$/, 'a token subject (sub), without spaces or commas')).max(1000), {
        kind: 'list',
        scope: 'runtime',
        env: 'RENDERWELD_MCP_OAUTH_BLOCKED_SUBJECTS',
        default: [],
        example: 'auth0|65f0c2,user-42',
        description:
          'Access-token subjects (`sub`) refused on `/mcp` at once, before their tokens expire (#479): for a lost device or a person who left, while your authorization server stops issuing them tokens. A blocked token gets `401 invalid_token`. Runtime: `update_config` (owner) applies it on the next request and audits the change. At most 1000.',
      }),
    }),
  }),
  audit: z.object({
    retentionDays: setting(z.number().int().min(0).max(36500), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_AUDIT_RETENTION_DAYS',
      default: 365,
      description: 'Days audit entries are kept in the database; older ones are deleted by the hourly sweep. `0` keeps them forever.',
    }),
    sinks: setting(z.array(z.string().regex(/^[a-z][a-z0-9-]{0,40}$/, 'a sink id such as stdout or otlp')).max(10), {
      kind: 'list',
      scope: 'runtime',
      env: 'RENDERWELD_AUDIT_SINKS',
      default: [],
      example: 'stdout,otlp',
      description:
        'Where audit entries go besides the database (always on): `stdout` (one JSON line per entry, `{"type":"audit",...}`), `otlp` (OTLP/HTTP logs to `audit.otlpEndpoint`), `webhooks` (an `audit.entry` event to your webhook subscriptions), or the id of a sink plugin. Several at once; comma-separated in the environment.',
    }),
    otlpEndpoint: setting(httpUrl().optional(), {
      kind: 'url',
      scope: 'runtime',
      env: 'RENDERWELD_AUDIT_OTLP_ENDPOINT',
      example: 'http://otel-collector:4318/v1/logs',
      description: 'OTLP/HTTP logs endpoint for the `otlp` audit sink (JSON encoding). Sends audit entries to that host only when `otlp` is in `audit.sinks` (docs/PRIVACY.md).',
    }),
  }),
  keys: z.object({
    rotationGraceHours: setting(z.number().int().min(0).max(720), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_KEY_ROTATION_GRACE_HOURS',
      default: 24,
      description: 'After `rotate_key`, the old secret keeps working this many hours so clients can switch. `0` ends it at once; a rotation may pass its own `graceHours`.',
    }),
  }),
  workspaces: z.object({
    deleteGraceDays: setting(z.number().int().min(0).max(365), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WORKSPACE_DELETE_GRACE_DAYS',
      default: 30,
      description: 'A deleted workspace (`delete_workspace`) can be restored this many days; then the hourly sweep purges its rows and files for good. `0` purges at the next sweep.',
    }),
    rendersPerDay: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WORKSPACE_RENDERS_PER_DAY',
      default: 0,
      description: 'Default render and preview jobs per UTC day for each workspace, across all its keys; a workspace\'s own `limits.rendersPerDay` wins. `0`: unlimited (the default: users are limited only by the licence).',
    }),
    rendersPerMonth: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WORKSPACE_RENDERS_PER_MONTH',
      default: 0,
      description: 'Default render and preview jobs per calendar month (UTC) for each workspace; a workspace\'s own `limits.rendersPerMonth` wins. `0`: unlimited.',
    }),
    rateLimitPerMinute: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WORKSPACE_RATE_LIMIT_PER_MINUTE',
      default: 0,
      description: 'Default requests per minute for each workspace, across all its keys (each key\'s own limit applies too); a workspace\'s own `limits.rateLimitPerMinute` wins. `0`: unlimited.',
    }),
    storageBytes: setting(nonNegative(), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WORKSPACE_STORAGE_BYTES',
      default: 0,
      description: 'Default bytes of assets and renders each workspace may store; uploads and renders are refused (507) once it is reached. Usage is measured at most a minute earlier. `0`: unlimited.',
    }),
  }),
  idempotency: z.object({
    ttlHours: setting(z.number().int().min(1).max(168), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_IDEMPOTENCY_TTL_HOURS',
      default: 24,
      description: 'How long an `Idempotency-Key` (REST) / `idempotencyKey` (MCP) and its stored result are kept; expired ones are swept hourly.',
    }),
  }),
  webhooks: z.object({
    allowPrivateNetworks: setting(z.boolean(), {
      kind: 'boolean',
      scope: 'startup',
      env: 'RENDERWELD_WEBHOOKS_ALLOW_PRIVATE_NETWORKS',
      default: false,
      description:
        'Let webhook and chat endpoints reach loopback, private (RFC 1918), link-local, CGNAT and other non-public addresses. Off by default (SSRF guard, checked when connecting). Start-up only: it can never be turned on over the API.',
    }),
    allowHttp: setting(z.boolean(), {
      kind: 'boolean',
      scope: 'startup',
      env: 'RENDERWELD_WEBHOOKS_ALLOW_HTTP',
      default: false,
      description: 'Allow `http://` endpoint URLs (payloads and signatures then travel unencrypted). Off by default; start-up only.',
    }),
    timeoutSeconds: setting(z.number().int().min(1).max(60), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WEBHOOKS_TIMEOUT_SECONDS',
      default: 10,
      description: 'Longest time one delivery attempt may take (connect, send, answer); then it counts as failed and is retried.',
    }),
    maxAttempts: setting(z.number().int().min(1).max(30), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WEBHOOKS_MAX_ATTEMPTS',
      default: 20,
      description:
        'Attempts per delivery before it becomes dead (failed for good; the dead letter queue, sent again with `resend_webhook`). With the default backoff the retry window ends first (about 15 attempts in 24 hours).',
    }),
    retryWindowHours: setting(z.number().int().min(1).max(168), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WEBHOOKS_RETRY_WINDOW_HOURS',
      default: 24,
      description:
        'How long a delivery is retried after it was queued; the last attempt lands on the end of the window, then the delivery is dead (failed for good). A resend starts a new window.',
    }),
    retryBaseSeconds: setting(z.number().int().min(1).max(3600), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WEBHOOKS_RETRY_BASE_SECONDS',
      default: 30,
      description: "Delay after the first failed attempt; it doubles after each further one (±20 % jitter, at least the receiver's `Retry-After`).",
    }),
    retryMaxDelaySeconds: setting(z.number().int().min(1).max(86400), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WEBHOOKS_RETRY_MAX_DELAY_SECONDS',
      default: 14400,
      description: 'Longest delay between two attempts (default 4 hours).',
    }),
    secretRotationGraceHours: setting(z.number().int().min(0).max(720), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WEBHOOKS_SECRET_ROTATION_GRACE_HOURS',
      default: 24,
      description: 'After `update_webhook { rotateSecret: true }`, messages carry signatures with the new and the old secret for this many hours so receivers can switch.',
    }),
    deliveryRetentionDays: setting(z.number().int().min(0).max(3650), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_WEBHOOKS_DELIVERY_RETENTION_DAYS',
      default: 30,
      description: 'Days finished deliveries (succeeded or dead) and their attempt log are kept; the hourly sweep deletes older ones. `0` keeps them forever.',
    }),
  }),
  notifications: z.object({
    email: z.object({
      from: setting(z.string().min(3).max(320).optional(), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_EMAIL_FROM',
        example: 'RenderWeld <studio@example.com>',
        description: 'Sender of notification emails (every email provider needs it; Resend, Postmark, SES and SendGrid only send from verified senders).',
      }),
      smtp: z.object({
        host: setting(nonEmpty().optional(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_SMTP_HOST', example: 'smtp.example.com', description: 'SMTP server for email channels with provider `smtp`.' }),
        port: setting(port(), { kind: 'integer', scope: 'runtime', env: 'RENDERWELD_SMTP_PORT', default: 587, description: 'SMTP port (587 submission with STARTTLS, 465 implicit TLS, 25 or 1025 for a local relay or Mailpit).' }),
        security: setting(z.enum(['starttls', 'tls', 'none']), {
          kind: 'enum',
          scope: 'runtime',
          env: 'RENDERWELD_SMTP_SECURITY',
          default: 'starttls',
          description: '`starttls` (upgrade required), `tls` (implicit TLS, port 465) or `none` (plain text; local relays and Mailpit only).',
        }),
        user: setting(nonEmpty().optional(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_SMTP_USER', description: 'SMTP user name (optional).' }),
        password: setting(nonEmpty().optional(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_SMTP_PASSWORD', secret: true, description: 'SMTP password.' }),
      }),
      resend: z.object({
        apiKey: setting(nonEmpty().optional(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_RESEND_API_KEY', secret: true, description: 'Resend API key (sending access) for email channels with provider `resend`.' }),
        baseUrl: setting(httpUrl(), { kind: 'url', scope: 'startup', env: 'RENDERWELD_RESEND_BASE_URL', default: 'https://api.resend.com', description: 'Resend API base URL (change only for a test stub).' }),
      }),
      postmark: z.object({
        serverToken: setting(nonEmpty().optional(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_POSTMARK_SERVER_TOKEN', secret: true, description: 'Postmark server API token for email channels with provider `postmark`.' }),
        messageStream: setting(nonEmpty(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_POSTMARK_MESSAGE_STREAM', default: 'outbound', description: 'Postmark message stream (transactional).' }),
        baseUrl: setting(httpUrl(), { kind: 'url', scope: 'startup', env: 'RENDERWELD_POSTMARK_BASE_URL', default: 'https://api.postmarkapp.com', description: 'Postmark API base URL (change only for a test stub).' }),
      }),
      sendgrid: z.object({
        apiKey: setting(nonEmpty().optional(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_SENDGRID_API_KEY', secret: true, description: 'SendGrid API key (Mail Send permission) for email channels with provider `sendgrid`.' }),
        baseUrl: setting(httpUrl(), { kind: 'url', scope: 'startup', env: 'RENDERWELD_SENDGRID_BASE_URL', default: 'https://api.sendgrid.com', description: 'SendGrid API base URL (`https://api.eu.sendgrid.com` for EU data residency, or a test stub).' }),
      }),
      ses: z.object({
        region: setting(nonEmpty().optional(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_SES_REGION', example: 'eu-west-1', description: 'Amazon SES region for email channels with provider `ses`.' }),
        accessKeyId: setting(nonEmpty().optional(), {
          kind: 'string',
          scope: 'runtime',
          env: 'RENDERWELD_SES_ACCESS_KEY_ID',
          secret: true,
          description: 'Access key id with `ses:SendEmail`. Leave unset to use the ambient AWS identity (IAM role, IRSA, `AWS_*` variables).',
        }),
        secretAccessKey: setting(nonEmpty().optional(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_SES_SECRET_ACCESS_KEY', secret: true, description: 'Secret access key (with `accessKeyId`).' }),
        sessionToken: setting(nonEmpty().optional(), { kind: 'string', scope: 'runtime', env: 'RENDERWELD_SES_SESSION_TOKEN', secret: true, description: 'Session token for temporary keys (optional).' }),
        endpoint: setting(httpUrl().optional(), { kind: 'url', scope: 'startup', env: 'RENDERWELD_SES_ENDPOINT', description: 'SES API endpoint override (VPC endpoint, or a test stub). Empty: the regional AWS endpoint.' }),
      }),
    }),
  }),
  render: z.object({
    approval: z.object({
      mode: setting(z.enum(['off', 'above', 'always']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_APPROVAL_MODE',
        default: 'off',
        description:
          'Whether render_project needs a human approval token (#485, plan_render then approve_render_plan): `off` (the default), `above` when the plan\'s estimated render time is over `render.approval.aboveSeconds` or cannot be estimated yet, or `always`. Without the token, render_project answers 409 approval_required with the plan.',
      }),
      aboveSeconds: setting(z.number().int().min(1).max(1_000_000), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_APPROVAL_ABOVE_SECONDS',
        default: 600,
        description: 'With `render.approval.mode` `above`: renders whose plan estimates more seconds of rendering than this (all outputs together) need an approval token.',
      }),
      tokenMinutes: setting(z.number().int().min(1).max(10_080), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_APPROVAL_TOKEN_MINUTES',
        default: 60,
        description: 'How long an approval token from approve_render_plan is valid. Each token starts one render and only for the plan it was made from.',
      }),
    }),
    chromiumPath: setting(nonEmpty().optional(), {
      kind: 'path',
      scope: 'startup',
      env: 'RENDERWELD_CHROMIUM_PATH',
      processEnv: 'RENDERWELD_CHROMIUM_PATH',
      defaultText: '(none; set in Docker)',
      description: 'Chrome Headless Shell binary used by every engine.',
    }),
    chromiumNoSandbox: setting(z.boolean(), {
      kind: 'boolean',
      scope: 'startup',
      env: 'RENDERWELD_CHROMIUM_NO_SANDBOX',
      processEnv: 'RENDERWELD_CHROMIUM_NO_SANDBOX',
      default: false,
      description:
        "`true` turns Chromium's own sandbox off. The sandbox is on by default everywhere, the release image included (run it with `deployment/seccomp/chrome.json`, docs/security/HARDENING.md). `true` is an explicit opt-out: it is logged at start and reported in `get_capabilities` and `/readyz`.",
    }),
    sceneTimeoutSeconds: setting(z.number().int().min(30).max(3600), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_RENDER_SCENE_TIMEOUT_SECONDS',
      processEnv: 'RENDERWELD_RENDER_SCENE_TIMEOUT_SECONDS',
      default: 900,
      description:
        'Hard limit for rendering one html or hyperframes scene, whatever its length (engines use their per-frame estimate when it is shorter). 30 to 3600 seconds.',
    }),
    timeoutSeconds: setting(z.number().int().min(0).max(86400), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_RENDER_TIMEOUT_SECONDS',
      default: 3600,
      description:
        'Longest time one render or preview job (or one unit or join of a fanned-out render) may run on a worker; then it is stopped and fails with `render_timeout` (the `render.timeout` event). `0`: no limit. Read when the job starts.',
    }),
    encoderThreads: setting(z.number().int().min(0).max(64), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_RENDER_ENCODER_THREADS',
      default: 2,
      description:
        "Threads of each H.264 encode (x264), and of the decoders and filters in the same FFmpeg process (0 to 64). `0`: x264's own choice, 1.5 per CPU core, so memory per render grows with the machine (607 MB for a 1080x1920 encode on 4 vCPU, more on bigger nodes). The default 2 keeps a 1080x1920 encode near 350 MB with the same output (the thread count does not change the encoded video) and still encodes faster than a browser renders frames; a node gets its parallelism from running several renders (`server.workerConcurrency`). Clips of workers with other values still join by stream copy. Measurements: docs/SCALE.md.",
    }),
    encoderLookahead: setting(z.number().int().min(0).max(250), {
      kind: 'integer',
      scope: 'runtime',
      env: 'RENDERWELD_RENDER_ENCODER_LOOKAHEAD',
      default: 20,
      description:
        "Frames x264's rate control looks ahead (`rc-lookahead`, 0 to 250); each one is held in memory at full size. `0`: the preset's own (40 for `medium`). The default 20 halves that buffer for a small, measured quality cost (1080x1920: SSIM 0.99965 instead of 0.99972 against the source frames, files 7 % smaller); docs/SCALE.md.",
    }),
    encode: z.object({
      h264Crf: setting(z.number().int().min(1).max(51), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_H264_CRF',
        default: 18,
        description:
          'Quality of H.264 MP4 renders and previews (#312): the x264 constant rate factor, 1 to 51, lower is better and larger (0, lossless, needs a 4:4:4 profile no player decodes, so it is refused); 23 is x264\'s own default, 18 looks the same as the frames to most viewers. Applies to the delivered file (assembly, the fan-out\'s scene clips, the captions burn); the clip each engine writes before assembly keeps 18, or this value when it is lower. Read when an encode starts; a fanned-out render whose units were encoded with other values is encoded again at the join. With every `render.encode.*` at its default the file is the same, byte for byte, as before these settings existed.',
      }),
      h264Preset: setting(z.enum(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_H264_PRESET',
        default: 'medium',
        description:
          'x264 speed preset of H.264 MP4 renders: slower presets give smaller files at the same `h264Crf` and take longer to encode; the fastest also drop B-frames or CABAC, and x264 then writes the lowest profile the stream fits (`ultrafast` gives Constrained Baseline whatever `h264Profile` says). The engines\' own clips keep `medium`.',
      }),
      h264Profile: setting(z.enum(['baseline', 'main', 'high']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_H264_PROFILE',
        default: 'high',
        description:
          'H.264 profile of MP4 renders: `high` (every current phone, browser and platform), `main` or `baseline` for old or constrained players (no B-frames, larger files). The pixel format stays `yuv420p` (8-bit 4:2:0, the one every player decodes); for 10-bit, 4:4:4 or alpha use another `output.format` (MOV ProRes, WebM).',
      }),
      h264Level: setting(z.enum(['auto', '3.0', '3.1', '3.2', '4.0', '4.1', '4.2', '5.0', '5.1', '5.2', '6.0', '6.1', '6.2']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_H264_LEVEL',
        default: 'auto',
        description:
          'H.264 level written in MP4 renders: `auto` lets x264 pick the lowest that fits the size, frame rate and bitrate (no `-level`). A fixed level is written as asked; one too low for the render (4.1 holds 1920x1080 at 30 fps; 4K needs 5.1) is refused by some players, so set it only for a device that asks for it.',
      }),
      h264MaxBitrateKbps: setting(z.number().int().min(0).max(200_000).refine((n) => n === 0 || n >= 100, 'must be 0 (no cap) or at least 100 kbit/s'), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_H264_MAX_BITRATE_KBPS',
        default: 0,
        description:
          'Peak video bitrate of H.264 MP4 renders in kbit/s (`-maxrate`, with a buffer of twice it): CRF quality, capped where the picture is busy, for platforms and players with a bitrate limit. `0` (default): no cap. 100 to 200000.',
      }),
      audioKbps: setting(z.number().int().min(32).max(512), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_AUDIO_KBPS',
        default: 192,
        description: 'AAC bitrate of the audio track of MP4 renders and previews (kbit/s, 32 to 512). Audio-only m4a output has its own, `render.formats.aacKbps`.',
      }),
    }),
    fanOut: setting(z.enum(['off', 'scenes', 'scenes+chunks']), {
      kind: 'enum',
      scope: 'runtime',
      env: 'RENDERWELD_RENDER_FAN_OUT',
      default: 'off',
      description:
        'Split one render across workers (D-097, docs/providers/queue-and-scaling.md#render-fan-out). `off`: one worker renders every scene and assembles the video (the default; unchanged behaviour). `scenes`: with the database queue, a `render` of the `local` backend with two or more scenes becomes one `render_unit` job per scene, claimed by any worker, and one `render_join` job that assembles and commits the video; previews and the in-process queue always use one worker. `scenes+chunks`: as `scenes`, and a scene of at least `render.chunkMinSceneSeconds` whose engine renders frame ranges (Remotion; not html, Motion Canvas or HyperFrames) is split into chunks of `render.chunkSeconds`, one unit each, so one long scene no longer bounds the render\'s latency.',
    }),
    chunkSeconds: setting(z.number().min(1).max(600), {
      kind: 'number',
      scope: 'runtime',
      env: 'RENDERWELD_RENDER_CHUNK_SECONDS',
      default: 4,
      description:
        'With `render.fanOut: scenes+chunks`: length of one chunk of a split scene, in seconds of video (1 to 600). The last chunk takes the rest: it is shorter, or up to half a chunk longer when the rest would be under half a chunk. Shorter chunks spread a scene over more workers; each chunk pays a browser start and an encode of its own.',
    }),
    chunkMinSceneSeconds: setting(z.number().min(2).max(3600), {
      kind: 'number',
      scope: 'runtime',
      env: 'RENDERWELD_RENDER_CHUNK_MIN_SCENE_SECONDS',
      default: 8,
      description:
        'With `render.fanOut: scenes+chunks`: scenes shorter than this (seconds, 2 to 3600) are never split and render as one unit.',
    }),
    batch: z.object({
      maxRows: setting(z.number().int().min(1).max(1000), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_BATCH_MAX_ROWS',
        default: 100,
        description:
          'Most rows in one `render_batch` (#308, 1 to 1000): one render job per row, all queued by the call. More rows are refused with `422 render_limit_exceeded` before anything is queued. Each row is also a render under the key\'s limits (`limits.maxQueuedJobsPerKey`, `limits.maxQueuedJobs`, render quotas): a batch that does not fit is refused whole and the rows already queued are cancelled.',
      }),
    }),
    audio: z.object({
      loudness: setting(z.enum(['social', 'broadcast-ebu', 'broadcast-atsc', 'podcast', 'off']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_AUDIO_LOUDNESS',
        default: 'social',
        description:
          'Loudness preset of renders whose manifest sets no `audio.loudness` and whose `render_project` call passes none (#301, docs/public/manifest/audio.md). `social`: -14 LUFS, true peak -2 dBTP; `broadcast-ebu`: EBU R 128, -23 LUFS, -1 dBTP; `broadcast-atsc`: ATSC A/85, -24 LKFS, -2 dBTP; `podcast`: -16 LUFS, -1 dBTP; `off`: the mix as it is. Two-pass FFmpeg loudnorm, measured again after the AAC encode.',
      }),
      loudnessQa: setting(z.enum(['warn', 'fail']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_AUDIO_LOUDNESS_QA',
        default: 'warn',
        description:
          'What a render does when the finished file misses its loudness target (integrated loudness more than 1 LU off, or the true peak over the ceiling): `warn` records it in the render manifest (`audio.qa`) and `get_render_output`; `fail` fails the render: a render that fails is kept for inspection (`get_render_output` with the run id of the job; `qaFailure` in the manifest) and its job fails with `qa_failed` (webhook `render.qa_failed`). One render can override it with the `qa` option of `render_project`. (`qa.loudness`).',
      }),
      mutedTrack: setting(z.enum(['silent', 'none']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_AUDIO_MUTED_TRACK',
        default: 'silent',
        description:
          'What a muted render (`audio.mute`) carries: `silent`, a valid silent AAC track (safest: some players and upload pipelines expect an audio stream); `none`, no audio stream at all.',
      }),
      sfxMaskingDb: setting(z.number().min(-20).max(30), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_AUDIO_SFX_MASKING_DB',
        default: 3,
        description:
          'Warn when a sound effect is less than this many dB louder than the music and voice under it (RMS over its first half second, or all of it when shorter; -20 to 30, #459): the render records an `sfx.masked` warning in `audio.qa` with the cue, its time and a volume that would clear it, and `checks.sfx` is `warn`. Lower it to warn less, raise it to ask for more headroom. A warning, unless `render.audio.sfxMaskingQa` is `fail`.',
      }),
      sfxMaskingQa: setting(z.enum(['warn', 'fail']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_AUDIO_SFX_MASKING_QA',
        default: 'warn',
        description:
          'What a render does when a sound effect is masked by the music and voice under it (`render.audio.sfxMaskingDb`): `warn` records an `sfx.masked` warning in `audio.qa` and `get_render_output` and delivers the video; `fail` fails the render with the same message, so nothing ships with a sound effect nobody can hear: a render that fails is kept for inspection (`get_render_output` with the run id of the job; `qaFailure` in the manifest) and its job fails with `qa_failed` (webhook `render.qa_failed`). One render can override it with the `qa` option of `render_project`. (`qa.sfxMasking`).',
      }),
      sfxDuckingDb: setting(z.number().min(0).max(24), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_AUDIO_SFX_DUCKING_DB',
        default: 0,
        description:
          'How far the music is ducked under each sound effect (dB, 0 to 24) when the manifest leaves `audio.music.sfxDucking` unset; 0 (default) leaves the music alone. The ramp down (40 ms) ends where the cue starts and the music comes back over 300 ms after the cue ends. A project turns it on or off and tunes it with `audio.music.sfxDucking` (docs/public/manifest/audio.md).',
      }),
    }),
    qa: z.object({
      video: setting(z.enum(['off', 'warn', 'fail']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_QA_VIDEO',
        default: 'warn',
        description:
          'Picture checks on every finished render and preview (#294): frozen pictures (`render.qa.freezeSeconds`), black pictures (`render.qa.blackSeconds`), photosensitive flashes (more than three general or red flashes a second over a quarter of the picture, WCAG 2.2 SC 2.3.1, and two to three a second sustained for 5 s, EA IRIS), pictures that barely move (`render.qa.lowMotionSeconds`) and, for a project with `output.loop`, a jump where the video repeats, measured on every frame in one FFmpeg decode pass; and on renders, a few frames rendered again on their own (`render.qa.seekFrames`); and text that runs off the frame or out of its box (`render.qa.textSeconds`), sampled while DOM engines render, with characters no font can draw (`text.missing_glyph`, #303) in those scenes and in burned captions. `warn` records them in the render manifest (`videoQa`, `checks.freeze`, `checks.black`, `checks.flash`, `checks.motion`, `checks.loop`, `checks.seek`, `checks.text`, `checks.glyphs`) and `get_render_output`; `fail` fails the render: a render that fails is kept for inspection (`get_render_output` with the run id of the job; `qaFailure` in the manifest) and its job fails with `qa_failed` (webhook `render.qa_failed`). One render can override it with the `qa` option of `render_project`. (`qa.video`); `off` skips the pass.',
      }),
      freezeSeconds: setting(z.number().min(0.5).max(3600), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_QA_FREEZE_SECONDS',
        default: 3,
        description:
          'A picture that does not change for this long (seconds, 0.5 to 3600) is reported as frozen: viewers read a still that long as a stuck video. A scene marked `qa: { hold: true }` in the manifest is a deliberate still (a slide, a held end card) and is not reported; raise this for every scene at once.',
      }),
      blackSeconds: setting(z.number().min(0.1).max(3600), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_QA_BLACK_SECONDS',
        default: 0.5,
        description:
          'Black pictures lasting this long (seconds, 0.1 to 3600) are reported; a fade through black is shorter. Not checked on transparent output.',
      }),
      lowMotionSeconds: setting(z.number().min(0).max(3600), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_QA_LOW_MOTION_SECONDS',
        default: 3,
        description:
          'Pictures that barely move for this long (seconds, 0 to 3600; 0: not reported) are reported as `video.motion`: no frame differs from the picture a second before by `render.qa.motionFloor` or more, so the video reads as stuck though it is not a perfect still (grain, a blinking cursor, a crawl too slow to see). Stretches already reported as frozen, and scenes marked `qa: { hold: true }` in the manifest, are left out. Motion energy per second is recorded in `videoQa.motion` either way.',
      }),
      motionFloor: setting(z.number().min(0.05).max(20), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_QA_MOTION_FLOOR',
        default: 0.4,
        description:
          'A frame that differs from the picture a second before by less than this counts as still for `render.qa.lowMotionSeconds`: the mean change of a 32x32 luma grid, in 8-bit levels (0.05 to 20). Measured on 1080x1920: heavy grain on a still 0.31, a blinking cursor 0.14, text drifting at 20 px/s 0.63, text sliding at 300 px/s 3.7. Smaller frames read grainier (0.57 at 540x960), so a grainy still there is not reported.',
      }),
      seekFrames: setting(z.number().int().min(0).max(20), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_QA_SEEK_FRAMES',
        default: 2,
        description:
          'Seek check (#294): this many frames of each render (0 to 20; 0: off), spread over the scenes whose engine renders frame ranges (Remotion), are rendered again on their own and compared with the same frames of the finished video. A frame that differs is reported as `video.seek`: the scene depends on the frames before it, so split renders (`render.fanOut: scenes+chunks`) can show a different picture. Each frame costs one more engine start (about 1 s with Remotion at 1080x1920). Not run for previews or transparent output.',
      }),
      textSeconds: setting(z.number().min(0).max(3600), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_QA_TEXT_SECONDS',
        default: 1,
        description:
          'Text overflow check (#294, #386): text cut by the edge of the frame, cut by a box that hides what overflows it, or running out of its own box for this long (seconds, 0 to 3600; 0: off) is reported as `video.text`, with the scene, the times, the text and its box. Text must be wholly in the frame or wholly out of it, so text sliding across an edge on its way in or out (well under a second) is not reported. The html engine samples the page at least 4 times a second while it renders (tolerance: 1 px across, a quarter of the font size down); HyperFrames scenes are checked at the same times after their render by the layout audit of HyperFrames (`hyperframes check`, 1 px tolerance), which adds about 7 % to their render time (a 5 s 1080x1920 title on 4 cores); Remotion and Motion Canvas scenes draw text without a DOM page, are listed in `videoQa.text.notSampledScenes` and are not checked. Elements inside `data-rf-decoration`, `data-layout-ignore` or `data-layout-allow-overflow` are left out. The missing-glyph check (`text.missing_glyph`, #303) runs with it in the same scenes (above 0 only), about one more browser start for a HyperFrames scene.',
      }),
    }),
    contactSheet: z.object({
      select: setting(z.enum(['auto', 'every', 'off']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_CONTACT_SHEET',
        default: 'auto',
        description:
          'A labelled contact sheet stored with every render and preview (#379), as `contact-sheet.jpg` next to `poster.png`, so an agent or a reviewer sees every scene without asking: `auto` picks the frames as `get_frames` does (the first frame, each scene\'s middle, both frames of every cut, the last frame; at most 24), `every` one frame every `render.contactSheet.everySeconds`, `off` stores none. `get_render_output` returns it (`contactSheet`, with a signed link; `includeContactSheet` attaches it) and the render manifest lists its frames. It is made from the finished picture with FFmpeg (no re-render); one that cannot be made is logged and left out, and never fails the render.',
      }),
      everySeconds: setting(z.number().min(0.25).max(600), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_CONTACT_SHEET_EVERY_SECONDS',
        default: 2.5,
        description:
          'With `render.contactSheet.select: every`: one frame every this many seconds from 0 (0.25 to 600). A video long enough to need more than 24 frames gets the smallest interval that fits, recorded in the manifest as `contactSheet.everySeconds`.',
      }),
      width: setting(z.number().int().min(120).max(720), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_CONTACT_SHEET_WIDTH',
        default: 360,
        description: 'Width of each tile of the stored contact sheet in pixels (120 to 720, never above the video\'s). Tiles shrink until the sheet is under 1 MB.',
      }),
      overlay: setting(z.enum(['none', 'safe']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_CONTACT_SHEET_OVERLAY',
        default: 'none',
        description:
          '`safe` tints what lies outside the content safe area of the render\'s size and platform on every tile of the stored contact sheet, and outlines it, as `get_frames` does with `overlay: "safe"`. Only the sheet is tinted, never the video.',
      }),
    }),
    poster: z.object({
      select: setting(z.enum(['auto', 'first', 'middle', 'at']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_POSTER',
        default: 'auto',
        description:
          'Which frame becomes the poster stored with every render and preview (#312; `poster` in `get_render_output`, with a signed link): `auto` the first frame after the first scene\'s entrance (where its template reports its hold starts, D-162), else the middle of the first scene, so the poster is not the empty or half-drawn first frame; `first` frame 0; `middle` the middle of the video; `at` the frame at `render.poster.atSeconds`. It is cut from the finished picture with FFmpeg (no re-render). Audio-only output has none.',
      }),
      atSeconds: setting(z.number().min(0).max(86_400), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_POSTER_AT_SECONDS',
        default: 1,
        description: 'With `render.poster.select: at`: the poster\'s time in seconds (0 to 86400); past the end of the video, its last frame.',
      }),
      width: setting(z.number().int().min(64).max(3840), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_POSTER_WIDTH',
        default: 540,
        description: 'Width of the poster in pixels (64 to 3840, never wider than the video); the height keeps the aspect ratio (rounded to an even number).',
      }),
      format: setting(z.enum(['png', 'jpg']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_POSTER_FORMAT',
        default: 'png',
        description: '`png` (`poster.png`; keeps transparency of renders with alpha) or `jpg` (`poster.jpg`, smaller; quality 2 of FFmpeg\'s 2 to 31 scale, transparent areas become black).',
      }),
    }),
    clipCache: z.object({
      enabled: setting(z.boolean(), {
        kind: 'boolean',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_CLIP_CACHE_ENABLED',
        default: true,
        description:
          'Scene clip cache (#351, docs/HOW_IT_WORKS.md#scene-clip-cache): each scene clip an engine renders is kept in the configured storage, per workspace, under a hash of everything that decides its pixels (the scene after defaults, the resolved theme, output, platform, the bytes of the assets it uses, the engine and its browser, the studio build, FFmpeg and the encoder settings). A later render or preview whose scene has the same hash copies the clip instead of rendering it, so editing one scene re-renders only that scene; the join, audio mix, captions and every check still run for the whole video. Only engines that declare their output repeatable are cached. `false`: every scene renders every time and nothing is stored. One render can skip the cache with `cache: false` on `render_project`.',
      }),
      maxBytes: setting(z.number().int().min(0).max(1_099_511_627_776), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_CLIP_CACHE_MAX_BYTES',
        default: 2_147_483_648,
        description:
          'Most bytes the scene clip cache keeps per workspace (default 2 GiB; 0: no size limit). After each new clip, and in every storage sweep, the clips used least recently are deleted until the workspace\'s cache fits. A clip larger than the limit is not kept.',
      }),
      maxAgeDays: setting(z.number().int().min(0).max(3650), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_CLIP_CACHE_MAX_AGE_DAYS',
        default: 7,
        description:
          'Scene clips not used for this many days are deleted by the storage sweep and `run_storage_cleanup` (0: never for their age). Every reuse counts as a use.',
      }),
    }),
    ffmpegPath: setting(nonEmpty(), {
      kind: 'path',
      scope: 'startup',
      env: 'RENDERWELD_FFMPEG_PATH',
      aliases: ['FFMPEG_PATH'],
      processEnv: 'FFMPEG_PATH',
      default: 'ffmpeg',
      defaultText: '`ffmpeg` on PATH',
      description: 'FFmpeg binary (system build; 6.1 and 5.1.9 tested).',
    }),
    ffprobePath: setting(nonEmpty(), {
      kind: 'path',
      scope: 'startup',
      env: 'RENDERWELD_FFPROBE_PATH',
      aliases: ['FFPROBE_PATH'],
      processEnv: 'FFPROBE_PATH',
      default: 'ffprobe',
      defaultText: '`ffprobe` on PATH',
      description: 'ffprobe binary.',
    }),
    formats: z.object({
      vp9Crf: setting(z.number().int().min(0).max(63), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_VP9_CRF',
        default: 31,
        description: 'WebM VP9 quality (`output.format: webm`, codec `vp9`; libvpx constant quality, 0 to 63, lower is better and larger). 31 is Google\'s suggested value for 1080p video on demand (developers.google.com/media/vp9). Read when the encode starts.',
      }),
      vp9CpuUsed: setting(z.number().int().min(0).max(8), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_VP9_CPU_USED',
        default: 4,
        description: 'WebM VP9 speed (`-deadline good -cpu-used`, 0 to 8): higher encodes faster at a small quality cost.',
      }),
      av1Crf: setting(z.number().int().min(0).max(63), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_AV1_CRF',
        default: 35,
        description: 'WebM AV1 quality (codec `av1`; SVT-AV1 or libaom constant quality, 0 to 63, lower is better).',
      }),
      av1Preset: setting(z.number().int().min(0).max(13), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_AV1_PRESET',
        default: 8,
        description: 'WebM AV1 speed: the SVT-AV1 preset (0 to 13, higher is faster); with libaom, `-cpu-used` of at most 8.',
      }),
      gifFps: setting(z.number().int().min(1).max(50), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_GIF_FPS',
        default: 15,
        description: 'GIF frame rate (`output.format: gif`), at most the project\'s. GIF delays are whole hundredths of a second, so rates that divide 100 (10, 20, 25, 50) play exactly; 15 keeps files small.',
      }),
      gifMaxSide: setting(z.number().int().min(16).max(4096), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_GIF_MAX_SIDE',
        default: 480,
        description: 'Longest side of a GIF in pixels: larger outputs are scaled down (never up), keeping the aspect ratio.',
      }),
      gifDither: setting(z.enum(['sierra2_4a', 'floyd_steinberg', 'bayer', 'none']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_GIF_DITHER',
        default: 'sierra2_4a',
        description: 'GIF dithering (FFmpeg `paletteuse`): error diffusion (`sierra2_4a`, `floyd_steinberg`) looks smoother, `bayer` and `none` give smaller files.',
      }),
      gifMaxSeconds: setting(z.number().min(1).max(600), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_GIF_MAX_SECONDS',
        default: 30,
        description: 'Longest video rendered as a GIF (seconds). A longer one is refused before it is queued (`422 unsupported_output`): GIF is large and has no audio; use webm or mp4.',
      }),
      gifMaxBytes: setting(z.number().int().min(0).max(1_073_741_824), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_GIF_MAX_BYTES',
        default: 52_428_800,
        description: 'Largest GIF file (bytes; default 50 MiB, 0 = no limit). A larger GIF fails its check with a message naming the settings that shrink it.',
      }),
      aacKbps: setting(z.number().int().min(32).max(512), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_AAC_KBPS',
        default: 192,
        description: 'AAC bitrate of audio-only m4a output (kbit/s). The audio track of MP4 renders stays at 192.',
      }),
      opusKbps: setting(z.number().int().min(16).max(512), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_RENDER_OPUS_KBPS',
        default: 128,
        description: 'Opus bitrate of the audio track of WebM renders (kbit/s).',
      }),
    }),
    backends: z.object({
      remotionLambda: z.object({
        region: setting(nonEmpty().optional(), {
          kind: 'string',
          scope: 'runtime',
          env: 'RENDERWELD_REMOTION_LAMBDA_REGION',
          aliases: ['REMOTION_LAMBDA_REGION'],
          providerEnv: 'REMOTION_LAMBDA_REGION',
          description: 'AWS region of your Remotion Lambda deployment (backend `remotion-lambda`, not implemented yet: configuration check only).',
        }),
        functionName: setting(nonEmpty().optional(), {
          kind: 'string',
          scope: 'runtime',
          env: 'RENDERWELD_REMOTION_LAMBDA_FUNCTION_NAME',
          aliases: ['REMOTION_LAMBDA_FUNCTION_NAME'],
          providerEnv: 'REMOTION_LAMBDA_FUNCTION_NAME',
          description: 'Remotion Lambda function name.',
        }),
        serveUrl: setting(httpUrl().optional(), {
          kind: 'url',
          scope: 'runtime',
          env: 'RENDERWELD_REMOTION_LAMBDA_SERVE_URL',
          aliases: ['REMOTION_LAMBDA_SERVE_URL'],
          providerEnv: 'REMOTION_LAMBDA_SERVE_URL',
          description: 'Remotion Lambda serve URL (the deployed site).',
        }),
      }),
    }),
  }),
  engines: z.object({
    remotion: z.object({
      enabled: setting(z.boolean(), {
        kind: 'boolean',
        scope: 'runtime',
        env: 'RENDERWELD_REMOTION_ENABLED',
        default: false,
        description:
          'Turns on the Remotion engine (templates `kinetic-title` and `remotion-layout`). The release image ships no Remotion: you install it yourself with your own Remotion licence (docs/public/install/remotion.md). In the release edition Remotion renders are refused until this is `true`, `engines.remotion.licenceAccepted` is `remotion`, `engines.remotion.licenseKey` is set and Remotion is installed at `engines.remotion.home`. Development builds (personal testing and CI) use the workspace copy and need none of these.',
      }),
      licenceAccepted: setting(z.enum(['none', 'remotion']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_REMOTION_LICENCE_ACCEPTED',
        default: 'none',
        description:
          'Set to `remotion` to confirm that you hold a Remotion licence that covers this use and accept Remotion\'s licence terms (https://www.remotion.dev/license). RenderWeld does not sell or include a Remotion licence.',
      }),
      licenseKey: setting(z.string().min(1).max(500).regex(/^[^\r\n]*$/, 'must be a single line').optional(), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_REMOTION_LICENSE_KEY',
        secret: true,
        description:
          'Your private Remotion licence key (starts with `rm_sec_`), or `free-license` if you qualify for Remotion\'s free licence. Passed to Remotion with every render; Remotion then reports a usage event to www.remotion.pro after each render, so allow that host if your network restricts outbound traffic. Required in the release edition; there is no default. Stored encrypted when set at runtime.',
      }),
      home: setting(z.string().min(1), {
        kind: 'path',
        scope: 'startup',
        env: 'RENDERWELD_REMOTION_HOME',
        default: '/opt/remotion',
        description:
          'Where you installed Remotion (a folder with `node_modules/remotion` and `node_modules/@remotion/renderer`, version 4.0.545). Development builds fall back to the workspace copy when nothing is installed here.',
      }),
    }),
  }),
  providers: z.object({
    elevenlabs: z.object({
      apiKey: setting(z.string().min(1).max(1000).regex(/^[^\r\n]*$/, 'must be a single line').optional(), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_ELEVENLABS_API_KEY',
        aliases: ['ELEVENLABS_API_KEY'],
        secret: true,
        providerEnv: 'ELEVENLABS_API_KEY',
        description: 'Enables the ElevenLabs TTS provider. Same setting as `configure_provider` / `PUT /v1/providers/elevenlabs/config`; stored encrypted when set at runtime.',
      }),
    }),
    shareWithWorkspaces: setting(z.array(z.string().regex(/^(\*|[a-z0-9][a-z0-9-]{0,63})$/, 'a provider id such as elevenlabs, or *')).max(100), {
      kind: 'list',
      scope: 'runtime',
      env: 'RENDERWELD_PROVIDERS_SHARE_WITH_WORKSPACES',
      default: [],
      example: '*',
      description:
        'Providers whose instance-level settings (the owner\'s keys, `configure_provider`) workspaces other than the default may use when they have none of their own (#480, docs/WORKSPACES.md): empty by default, so each workspace brings its own with `configure_workspace_provider` and gets `409 provider_not_configured` until it does; a list of provider ids shares those; `*` shares every provider. A workspace\'s own settings always win, and are never used by another workspace; the default workspace always uses the instance\'s. **Upgrading** an install whose workspaces used the instance\'s keys before #480: set this to `*` (`update_config`, or `RENDERWELD_PROVIDERS_SHARE_WITH_WORKSPACES=*`) to keep that behaviour.',
    }),
  }),
  captions: z.object({
    defaultMode: setting(z.enum(['off', 'burned', 'sidecar', 'both']), {
      kind: 'enum',
      scope: 'runtime',
      env: 'RENDERWELD_CAPTIONS_DEFAULT_MODE',
      default: 'off',
      description:
        'Captions for projects that do not set `captions.mode` (docs/CAPTIONS.md): `off` (the default; projects render as before), `burned` into the video, `sidecar` files (SRT, WebVTT, ASS) next to final.mp4, or `both`. A project\'s `captions.mode` and render_project\'s `captions` override it.',
    }),
    stt: z.object({
      provider: setting(z.string().min(1).max(64).regex(/^[a-z0-9-]+$/, 'a provider id such as faster-whisper'), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_STT_PROVIDER',
        default: 'faster-whisper',
        description: 'Speech-to-text provider used by `transcribe_captions` (get_capabilities `captions.stt` lists the installed ones and whether each can run here).',
      }),
      command: setting(
        z
          .string()
          .min(1)
          .max(1024)
          .refine((v) => /^[A-Za-z0-9._+-]+$/.test(v) || (v.startsWith('/') && !v.includes('\0') && !/[\r\n]/.test(v)), 'a command name on PATH (letters, digits, . _ + -) or an absolute path'),
        {
          kind: 'path',
          scope: 'runtime',
          env: 'RENDERWELD_STT_COMMAND',
          default: 'reelforge-whisper',
          description:
            'The local speech-to-text program: a name looked up on PATH or an absolute path. It is started directly (never through a shell) with a fixed argument list and no network access is needed (deployment/stt/README.md). The default `reelforge-whisper` is installed by the optional speech-to-text image layer; without it speech-to-text is off and get_capabilities says so. Admin-only like every setting, and audit-logged.',
        }
      ),
      model: setting(z.string().min(1).max(200).regex(/^[A-Za-z0-9._/-]+$/, 'a model name such as small or a directory path'), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_STT_MODEL',
        default: 'small',
        description:
          'Whisper model: a name (tiny, base, small, medium, large-v3, distil-large-v3, ... and the .en variants) that must already be downloaded into `captions.stt.modelDir`, or the path of a converted model directory. Models are never downloaded at run time.',
      }),
      modelDir: setting(nonEmpty().max(1024).optional(), {
        kind: 'path',
        scope: 'runtime',
        env: 'RENDERWELD_STT_MODEL_DIR',
        defaultText: '(the Hugging Face cache of the server user)',
        description: 'Directory the models were pre-downloaded into (the image layer uses `/opt/reelforge/whisper-models`).',
      }),
      language: setting(
        z
          .string()
          .min(2)
          .max(35)
          .refine((v) => v === 'auto' || isLanguageTag(v), '"auto" or a BCP 47 language tag such as en or pt-BR'),
        {
          kind: 'string',
          scope: 'runtime',
          env: 'RENDERWELD_STT_LANGUAGE',
          default: 'auto',
          description: 'Spoken language of voice-overs: `auto` detects it, or a BCP 47 tag (its primary subtag is passed to Whisper, e.g. `pt` for `pt-BR`). `transcribe_captions` can pass one per call.',
        }
      ),
      computeType: setting(z.enum(['default', 'auto', 'int8', 'int8_float32', 'int8_float16', 'int8_bfloat16', 'int16', 'float16', 'bfloat16', 'float32']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_STT_COMPUTE_TYPE',
        default: 'int8',
        description: 'CTranslate2 compute type: `int8` is fast on a CPU; `float16` needs a GPU.',
      }),
      device: setting(z.enum(['cpu', 'cuda', 'auto']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_STT_DEVICE',
        default: 'cpu',
        description: '`cpu`, `cuda` (an NVIDIA GPU with CUDA libraries in the image) or `auto`.',
      }),
      timeoutSeconds: setting(z.number().int().min(10).max(3600), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_STT_TIMEOUT_SECONDS',
        default: 600,
        description: 'Longest one transcription may run (10 to 3600 seconds); the process is killed after it.',
      }),
    }),
  }),
  validation: z.object({
    styleWords: setting(z.enum(['warn', 'fail']), {
      kind: 'enum',
      scope: 'runtime',
      env: 'RENDERWELD_VALIDATION_STYLE_WORDS',
      default: 'warn',
      description:
        'Style words in a project\'s `brief.style` that no number backs (#311, D-158; the list is `STYLE_WORDS` in `packages/project-schema/src/direction.ts`: warm, cool, cold, golden, cinematic, epic, intimate, snappy, smooth, bouncy, punchy, fast, slow, energetic, dynamic, calm, upbeat). A word is backed when the project sets a number that stands for it: `brief.colorTemperatureK`, `brief.lensMm`, `brief.pace.bpm` or `brief.pace.shotSeconds`, or the theme\'s `motion` tokens or a `motionSpeed` other than 1. `warn` (the default) lists each such word in `validate_project`\'s warnings, at `brief.style`, with the field to set; `fail` (strict mode) makes them errors, so `validate_project` is not ok and `render_project` and `preview_scene` refuse the project until it is fixed. Projects are still stored either way. A project can turn strict mode on for itself with `brief.strictStyle: true`. Titles, captions, narration and other copy are never checked.',
    }),
    brandRules: setting(z.enum(['warn', 'fail']), {
      kind: 'enum',
      scope: 'runtime',
      env: 'RENDERWELD_VALIDATION_BRAND_RULES',
      default: 'warn',
      description:
        'The rules of the brand kit a project names (#296, D-169): allowed colours, smallest logo, an end card as the last scene, banned words in on-screen text, most font families, and the contrast of the theme\'s text colours (4.5:1 unless the kit sets `rules.minContrast`). `warn` (the default) lists each problem in `validate_project`\'s warnings at its path; `fail` makes them errors, so `validate_project` is not ok and `render_project` and `preview_scene` refuse the project until it is fixed. A kit can make its own rules errors with `rules.strict: true`. Projects are still stored either way.',
    }),
    briefStrict: setting(z.enum(['off', 'warn', 'fail']), {
      kind: 'enum',
      scope: 'runtime',
      env: 'RENDERWELD_VALIDATION_BRIEF_STRICT',
      default: 'warn',
      description:
        'Open required questions of a project\'s brief (#297, `brief_check`): no goal, audience, platform or length, a size no platform explains, a size the platform does not use, a length the scenes or the voice-over do not fit, or captions or a voice with no language; an answered question (`brief.answered`) is closed. `warn` (the default) adds one `validate_project` warning at `brief` naming them, and renders as before; `fail` makes each an error at its field, so `validate_project` is not ok and `render_project` and `render_batch` refuse with `brief_incomplete` and the questions (previews still run, to look at drafts); `off` checks nothing. Projects are stored either way. A project can turn strict mode on for itself with `brief.strict: true`.',
    }),
  }),
  skills: z.object({
    dir: setting(nonEmpty().max(1024).optional(), {
      kind: 'path',
      scope: 'startup',
      env: 'RENDERWELD_SKILLS_DIR',
      defaultText: '(none: the built-in skills only)',
      description:
        "A folder of extra skills for agents: your house rules, or a skills pack. Each is `<name>.md` or `<name>/SKILL.md` with `name` and `description` front matter (`title` optional), at most 256 KiB, up to 200 skills. Served by `get_skill`, `GET /v1/skills` and the `renderweld://skills` resources beside the built-in ones; one with a built-in's name replaces it. Read at start-up: a file that cannot be used stops the start with its name.",
    }),
  }),
  logging: z.object({
    level: setting(z.enum(['debug', 'info', 'warn', 'error']), {
      kind: 'enum',
      scope: 'runtime',
      env: 'RENDERWELD_LOG_LEVEL',
      default: 'info',
      description: 'Server log level.',
    }),
    format: setting(z.enum(['text', 'json']), {
      kind: 'enum',
      scope: 'startup',
      env: 'RENDERWELD_LOG_FORMAT',
      default: 'json',
      description:
        'Older name for the stdout log format, kept for existing deployments: `text` selects `observability.logs.exporter: pretty` when that is not set. Prefer `observability.logs.exporter`.',
    }),
  }),
  observability: z.object({
    serviceName: setting(z.string().min(1).max(100).regex(/^[\w.-]+$/, 'letters, digits, ".", "_" and "-" only'), {
      kind: 'string',
      scope: 'startup',
      env: 'RENDERWELD_OTEL_SERVICE_NAME',
      aliases: ['OTEL_SERVICE_NAME'],
      default: 'renderweld',
      description: 'OpenTelemetry `service.name` of traces, metrics and logs (also `service.version` and `renderweld.edition` are sent).',
    }),
    logs: z.object({
      exporter: setting(z.enum(['stdout', 'pretty', 'otlp']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_LOGS_EXPORTER',
        default: (get: Getter) => (get('logging.format') === 'text' ? 'pretty' : 'stdout'),
        defaultText: '`stdout` (`pretty` when `logging.format` is `text`)',
        description:
          '`stdout`: one JSON object per line (request id, key id, route, status, duration; secrets redacted). `pretty`: readable `[renderweld] ...` lines for development. `otlp`: JSON lines on stdout and OpenTelemetry log records to `observability.otlp.endpoint` (Grafana Loki, Datadog, Honeycomb, Elastic, ...).',
      }),
    }),
    metrics: z.object({
      exporter: setting(z.enum(['prometheus', 'otlp', 'off']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_METRICS_EXPORTER',
        default: 'prometheus',
        description: '`prometheus`: text format on `GET /metrics` for scraping. `otlp`: pushed to `observability.otlp.endpoint` every `observability.metrics.exportIntervalSeconds`. `off`: neither (`/metrics` answers 404).',
      }),
      bearerToken: setting(z.string().min(16, 'at least 16 characters (e.g. `openssl rand -hex 24`)').max(500).regex(/^[\x21-\x7e]+$/, 'printable characters without spaces').optional(), {
        kind: 'string',
        scope: 'runtime',
        env: 'RENDERWELD_METRICS_TOKEN',
        secret: true,
        description:
          '`GET /metrics` needs `Authorization: Bearer <token>` (Prometheus `authorization.credentials`). Unset: `/metrics` answers 401 unless `observability.metrics.allowAnonymous` is on.',
      }),
      allowAnonymous: setting(z.boolean(), {
        kind: 'boolean',
        scope: 'runtime',
        env: 'RENDERWELD_METRICS_ALLOW_ANONYMOUS',
        default: false,
        description:
          'Serve `GET /metrics` without a token when no `observability.metrics.bearerToken` is set (for a scraper on a private network). Off by default: an open `/metrics` shows request and job counts to anyone who can reach the port.',
      }),
      exportIntervalSeconds: setting(z.number().int().min(5).max(3600), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_METRICS_EXPORT_INTERVAL_SECONDS',
        default: 60,
        description: 'How often metrics are pushed with the `otlp` exporter.',
      }),
    }),
    tracing: z.object({
      exporter: setting(z.enum(['otlp', 'off']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_TRACING_EXPORTER',
        default: (get: Getter) => (get('observability.otlp.endpoint') ? 'otlp' : 'off'),
        defaultText: '`off` (`otlp` when `observability.otlp.endpoint` is set)',
        description: '`otlp`: spans for HTTP requests, jobs, engine renders and FFmpeg steps to `observability.otlp.endpoint` (Jaeger, Grafana Tempo, Honeycomb, Datadog, ...). `off`: no spans.',
      }),
      sampleRatio: setting(z.number().min(0).max(1), {
        kind: 'number',
        scope: 'runtime',
        env: 'RENDERWELD_TRACING_SAMPLE_RATIO',
        default: 1,
        description: 'Share of new traces kept (0 to 1). A request that arrives with a W3C `traceparent` follows the caller\'s sampling decision.',
      }),
    }),
    otlp: z.object({
      endpoint: setting(httpUrl().optional(), {
        kind: 'url',
        scope: 'runtime',
        env: 'RENDERWELD_OTLP_ENDPOINT',
        aliases: ['OTEL_EXPORTER_OTLP_ENDPOINT'],
        example: 'http://otel-collector:4318',
        description: 'OTLP/HTTP base URL; `/v1/traces`, `/v1/metrics` and `/v1/logs` are appended. Nothing is sent anywhere unless this is set (docs/PRIVACY.md).',
      }),
      headers: setting(
        z
          .string()
          .max(4000)
          .regex(/^\s*[^\s=,]+\s*=[^,\r\n]*(,\s*[^\s=,]+\s*=[^,\r\n]*)*$/, 'comma-separated name=value pairs, e.g. "x-honeycomb-team=<key>"')
          .optional(),
        {
          kind: 'string',
          scope: 'runtime',
          env: 'RENDERWELD_OTLP_HEADERS',
          aliases: ['OTEL_EXPORTER_OTLP_HEADERS'],
          secret: true,
          example: 'authorization=Basic <base64 instance:token>',
          description: 'Headers sent with every OTLP request, as `name=value,name2=value2` (values may be URL-encoded). Usually holds the vendor API key, so it is a secret.',
        }
      ),
      protocol: setting(z.enum(['http/protobuf', 'http/json']), {
        kind: 'enum',
        scope: 'runtime',
        env: 'RENDERWELD_OTLP_PROTOCOL',
        aliases: ['OTEL_EXPORTER_OTLP_PROTOCOL'],
        default: 'http/protobuf',
        description: 'OTLP encoding over HTTP. gRPC is not shipped (it would add a large dependency); point this at an OpenTelemetry Collector to reach a gRPC-only backend.',
      }),
      timeoutSeconds: setting(z.number().int().min(1).max(60), {
        kind: 'integer',
        scope: 'runtime',
        env: 'RENDERWELD_OTLP_TIMEOUT_SECONDS',
        default: 10,
        description: 'Longest time one OTLP export may take, retries included (429/502/503/504 are retried with exponential backoff inside this time). Then the batch is dropped and the server carries on.',
      }),
    }),
  }),
  licence: z.object({
    mode: setting(z.enum(['required', 'off', 'trial']), {
      kind: 'enum',
      scope: 'startup',
      env: 'RENDERWELD_LICENCE_MODE',
      default: 'required',
      description:
        'What happens without a valid licence (D-028). `required`: renders and previews are refused until a key is activated (everything else works). `off`: development and CI only; nothing is refused, a configured key is still checked and reported. `trial` is reserved and not built yet (behaves as `required`).',
    }),
    key: setting(z.string().trim().min(1).max(4000).regex(/^[^\r\n]*$/, 'must be a single line').optional(), {
      kind: 'string',
      scope: 'runtime',
      env: 'RENDERWELD_LICENCE_KEY',
      secret: true,
      description:
        'Licence key from your RenderWeld purchase (D-028). Activated on start and when set; validated daily. Setting it with `activate_licence` / `POST /v1/licence` stores it encrypted (needs `RENDERWELD_SECRET_KEY`). Only the key and a random instance id are sent to the licence server (docs/PRIVACY.md). An offline licence (one line starting `RWL1.`) goes here too: it is checked on this machine against `licence.publicKeys` and never sent anywhere, so no network is needed.',
    }),
    offlineGraceDays: setting(z.number().int().min(0).max(14), {
      kind: 'integer',
      scope: 'startup',
      env: 'RENDERWELD_LICENCE_OFFLINE_GRACE_DAYS',
      default: 14,
      description: 'Days the server keeps rendering past the last successful licence check while the licence server cannot be reached (D-028). At most 14; a lower value only shortens it.',
    }),
    serverUrl: setting(httpUrl(), {
      kind: 'url',
      scope: 'startup',
      env: 'RENDERWELD_LICENCE_SERVER_URL',
      default: 'https://api.console.buildbase.app',
      description: 'Licence server (BuildBase). Change only for a mock server in tests.',
    }),
    orgId: setting(z.string().regex(/^[a-z0-9]{8,64}(-[a-z]{8})?$/, 'a BuildBase organisation id, optionally followed by -<environment key>'), {
      kind: 'string',
      scope: 'startup',
      env: 'RENDERWELD_LICENCE_ORG_ID',
      default: '6b01478bb42d2c444e99fcd8',
      description: 'BuildBase organisation that issued the key (RenderWeld production). A test environment is `<orgId>-<environment key>`.',
    }),
    itemIds: setting(z.array(z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, 'a BuildBase item id')).max(50), {
      kind: 'list',
      scope: 'startup',
      env: 'RENDERWELD_LICENCE_ITEM_IDS',
      default: [],
      example: 'itm_renderweld1_personal,itm_renderweld1_commercial',
      description:
        'The BuildBase items whose keys this image accepts: the items sold for its major version (a key covers one major version, D-142). A key bought for another item is refused (`wrong_version`) and its activation is given back. Empty: any item of `licence.orgId`. A release build of version 1.0.0 or later fixes a non-empty list (build arg `LICENCE_ITEM_IDS`).',
    }),
    publicKeys: setting(z.array(z.string().regex(/^[A-Za-z0-9_-]{1,32}:[A-Za-z0-9_-]{43}$/, '<kid>:<base64url Ed25519 public key>')).max(20), {
      kind: 'list',
      scope: 'startup',
      env: 'RENDERWELD_LICENCE_PUBLIC_KEYS',
      default: [],
      example: 'rw1:<43-character base64url public key>',
      description:
        'Public keys that offline licences (`RWL1.` licences in `licence.key`) may be signed with, as `<kid>:<base64url of the raw 32-byte Ed25519 key>`. Empty: offline licences are refused. A release build fixes this list (build arg `LICENCE_PUBLIC_KEYS`) and ignores any other value, so an operator cannot trust a key of their own.',
    }),
  }),
});

export type Config = z.output<typeof ConfigSchema>;

function absolute(p: string): string {
  return isAbsolute(p) ? p : resolve(p);
}

/** One setting, flattened. */
export interface SettingDef extends SettingMeta {
  /** Dotted path, e.g. "limits.rateLimitPerMinute"; also the config file nesting. */
  key: string;
  schema: z.ZodType;
}

function collect(obj: z.ZodObject, prefix: string, out: SettingDef[]): SettingDef[] {
  for (const [name, child] of Object.entries(obj.shape)) {
    const key = prefix ? `${prefix}.${name}` : name;
    const meta = META.get(child as z.ZodType);
    if (meta) out.push({ key, schema: child as z.ZodType, ...meta });
    else if (child instanceof z.ZodObject) collect(child, key, out);
    else throw new Error(`config schema: ${key} has no setting metadata`);
  }
  return out;
}

/** Every setting, in schema order. */
export const SETTINGS: readonly SettingDef[] = Object.freeze(collect(ConfigSchema, '', []));
export const SETTINGS_BY_KEY: ReadonlyMap<string, SettingDef> = new Map(SETTINGS.map((s) => [s.key, s]));

/** Every setting's environment variables start with this (RenderWeld, D-140). */
export const ENV_PREFIX = 'RENDERWELD_';

/** The env variable names a setting is read from, in precedence order (secrets: each also as _FILE): its own `RENDERWELD_*` name, then aliases such as DATABASE_URL. */
export function envNames(def: SettingDef): string[] {
  return [def.env, ...(def.aliases ?? [])];
}

/** The config file schema: the same nesting, every key optional, unknown keys refused (typos). */
function fileSchemaOf(obj: z.ZodObject): z.ZodType {
  const shape: Record<string, z.ZodType> = {};
  for (const [name, child] of Object.entries(obj.shape)) {
    shape[name] = META.has(child as z.ZodType) ? (child as z.ZodType).optional() : fileSchemaOf(child as z.ZodObject).optional();
  }
  return z.strictObject(shape);
}
export const FileConfigSchema = fileSchemaOf(ConfigSchema);

/** Read a dotted key from a nested object. */
export function getPath(obj: unknown, key: string): unknown {
  let cur = obj;
  for (const part of key.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/**
 * Write a dotted key into a nested object (creating parents). A key with a `__proto__`, `constructor` or
 * `prototype` part is refused, so no key can write through to Object.prototype.
 */
export function setPath(obj: Record<string, unknown>, key: string, value: unknown): void {
  const parts = key.split('.');
  let cur = obj;
  for (const part of parts.slice(0, -1)) {
    if (part === '__proto__' || part === 'constructor' || part === 'prototype') throw new Error(`setPath: refused key "${key}"`);
    if (typeof cur[part] !== 'object' || cur[part] === null) cur[part] = {};
    cur = cur[part] as Record<string, unknown>;
  }
  const last = parts.at(-1)!;
  if (last === '__proto__' || last === 'constructor' || last === 'prototype') throw new Error(`setPath: refused key "${key}"`);
  cur[last] = value;
}
