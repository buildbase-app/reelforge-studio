/**
 * render_batch (#308): one render of a template per row of values. The pure parts: rows from a data file, the
 * batch as the API shows it, and the cursor of its rows. The service queues the jobs (service.ts renderBatch).
 */
import type { DataFileTable, ProjectVariables, ValidationIssue } from '@renderweld/project-schema';
import { badRequest } from './errors';
import type { BatchRecord, JobStatus } from './repositories';

/** Rows of a get_batch / export_batch page: default and most. */
export const BATCH_ROWS_PAGE = 50;
export const BATCH_ROWS_MAX_PAGE = 200;

/**
 * The rows of a data file (CSV, TSV, JSON; already parsed within the data file limits) as variable values: each
 * column names a variable, an empty cell leaves that variable at its default. A column that names no variable is
 * refused (a typo would otherwise render every row with the default). Values are checked later, as text from a
 * file (numbers and booleans from their text).
 */
export function rowsFromTable(table: DataFileTable, variables: ProjectVariables, where: string): { rows: Array<Record<string, unknown>>; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  const names = Object.keys(variables);
  for (const [i, c] of table.columns.entries()) {
    if (!Object.hasOwn(variables, c)) issues.push({ path: `${where}.columns.${i}`, message: `column "${c}" names no variable of the template (its variables: ${names.join(', ')})` });
  }
  if (issues.length) return { rows: [], issues };
  const rows = table.rows.map((r) => {
    const values: Record<string, unknown> = {};
    for (const [i, c] of table.columns.entries()) if (r[i] !== null && r[i] !== undefined) values[c] = r[i];
    return values;
  });
  return { rows, issues };
}

export type BatchCounts = Record<'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled', number>;

export function batchCounts(c: Partial<Record<JobStatus, number>>): BatchCounts {
  return { queued: c.queued ?? 0, running: c.running ?? 0, succeeded: c.succeeded ?? 0, failed: c.failed ?? 0, cancelled: c.cancelled ?? 0 };
}

/** The batch as get_batch, list_batches and batch.completed show it (no job ids: get_batch pages its rows). */
export function batchView(b: BatchRecord, counts: BatchCounts) {
  const done = counts.succeeded + counts.failed + counts.cancelled;
  return {
    id: b.id,
    projectId: b.projectId,
    projectVersion: b.projectVersion,
    status: b.status,
    rows: b.rows,
    counts,
    progress: b.rows ? Math.round((Math.min(done, b.rows) / b.rows) * 1000) / 1000 : 1,
    source: b.source,
    options: b.options,
    createdAt: b.createdAt,
    ...(b.cancelRequestedAt ? { cancelRequestedAt: b.cancelRequestedAt } : {}),
    ...(b.finishedAt ? { finishedAt: b.finishedAt } : {}),
  };
}

/** A page of a batch's rows: { start, limit }. The cursor is the next row's index, as nextCursor gave it. */
export function batchRowsPage(rows: number, q: { limit?: unknown; cursor?: unknown }): { start: number; limit: number } {
  let limit = BATCH_ROWS_PAGE;
  if (q.limit !== undefined && q.limit !== null && q.limit !== '') {
    const n = typeof q.limit === 'number' ? q.limit : typeof q.limit === 'string' && /^\d{1,4}$/.test(q.limit) ? Number(q.limit) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > BATCH_ROWS_MAX_PAGE) throw badRequest(`limit must be an integer from 1 to ${BATCH_ROWS_MAX_PAGE} (default ${BATCH_ROWS_PAGE})`);
    limit = n;
  }
  let start = 0;
  if (q.cursor !== undefined && q.cursor !== null && q.cursor !== '') {
    if (typeof q.cursor !== 'string' || !/^\d{1,5}$/.test(q.cursor) || Number(q.cursor) >= rows) throw badRequest('cursor is invalid: pass nextCursor from the previous page of the same batch, unchanged');
    start = Number(q.cursor);
  }
  return { start, limit };
}
