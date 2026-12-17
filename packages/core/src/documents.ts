import { DataFileError, describeDataFile, parseDataFile, type DataFileFormat } from '@renderweld/project-schema';
import { ApiError } from './errors';

/**
 * Source documents and data files (#434): what a reel was made from, kept next to it. A `document` is a PDF,
 * Markdown, plain text or an HTML page saved as a file; a `data` file is CSV, TSV or JSON. They are stored and
 * returned exactly as uploaded and never drawn, played or run: no engine loads them (resolveAssets leaves them out),
 * HTML is kept as text, and the file route serves them as attachments (apps/server/src/app.ts).
 *
 * The type is decided from the bytes as well as from what the client says: a PDF starts with `%PDF-`; the text
 * formats must be UTF-8 without control characters, a JSON file must parse, a CSV or TSV must be a regular table,
 * and a file sent as one type whose bytes are another is refused (`415 unsupported_media_type`).
 */

export type SourceKind = 'pdf' | 'markdown' | 'text' | 'html' | DataFileFormat;

export interface SourceType {
  kind: SourceKind;
  contentType: string;
  mediaType: 'document' | 'data';
  ext: string;
}

export const SOURCE_TYPES: Record<SourceKind, SourceType> = {
  pdf: { kind: 'pdf', contentType: 'application/pdf', mediaType: 'document', ext: 'pdf' },
  markdown: { kind: 'markdown', contentType: 'text/markdown', mediaType: 'document', ext: 'md' },
  text: { kind: 'text', contentType: 'text/plain', mediaType: 'document', ext: 'txt' },
  html: { kind: 'html', contentType: 'text/html', mediaType: 'document', ext: 'html' },
  csv: { kind: 'csv', contentType: 'text/csv', mediaType: 'data', ext: 'csv' },
  tsv: { kind: 'tsv', contentType: 'text/tab-separated-values', mediaType: 'data', ext: 'tsv' },
  json: { kind: 'json', contentType: 'application/json', mediaType: 'data', ext: 'json' },
};

const BY_CONTENT_TYPE: Record<string, SourceKind> = {
  'application/pdf': 'pdf',
  'text/markdown': 'markdown',
  'text/x-markdown': 'markdown',
  'text/plain': 'text',
  'text/html': 'html',
  'application/xhtml+xml': 'html',
  'text/csv': 'csv',
  'application/csv': 'csv',
  'text/tab-separated-values': 'tsv',
  'application/json': 'json',
  'text/json': 'json',
};

const BY_EXTENSION: Record<string, SourceKind> = {
  pdf: 'pdf',
  md: 'markdown',
  markdown: 'markdown',
  txt: 'text',
  text: 'text',
  html: 'html',
  htm: 'html',
  csv: 'csv',
  tsv: 'tsv',
  tab: 'tsv',
  json: 'json',
};

/** Content types that say nothing about the file. */
const GENERIC = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'application/unknown']);

/**
 * What the client says the file is: a source kind, `other` for a specific type that is not one (image/png, a .mp3
 * name), or null when it says nothing useful. A file name's extension wins over a generic or plain-text content type
 * (browsers send text/plain or application/octet-stream for .csv and .md).
 */
export function declaredSourceKind(contentType: string | undefined, filename: string | undefined): SourceKind | 'other' | null {
  const type = (contentType ?? '').split(';')[0]!.trim().toLowerCase();
  const dot = filename ? filename.lastIndexOf('.') : -1;
  const ext = dot > 0 ? filename!.slice(dot + 1).toLowerCase() : '';
  const fromExt = ext ? (BY_EXTENSION[ext] ?? null) : null;
  const fromType = GENERIC.has(type) ? null : (BY_CONTENT_TYPE[type] ?? 'other');
  if (fromExt && (fromType === null || fromType === 'text' || fromType === fromExt)) return fromExt;
  if (fromType !== null) return fromType;
  // An extension of some other known file (logo.png) with no useful content type.
  return ext && /^(png|jpe?g|gif|webp|svg|mp3|wav|aac|m4a|ogg|flac|mp4|mov|webm|ttf|otf|woff2?)$/.test(ext) ? 'other' : null;
}

export const isPdf = (head: Buffer) => head.subarray(0, 5).toString('latin1') === '%PDF-';

/** Starts like an HTML page (after a byte order mark and white space): a doctype or one of the page-level elements. */
export function looksLikeHtml(text: string): boolean {
  const s = text.replace(/^\uFEFF/, '').trimStart().slice(0, 64).toLowerCase();
  return /^<(!doctype\s+html|html|head|body|script|iframe|meta|title)[\s>/]/.test(s);
}

/** UTF-8 text with no NUL or other control characters than tab, line feed, form feed and carriage return; else null. */
export function decodeText(b: Buffer): string | null {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return null;
  }
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c < 32 && c !== 9 && c !== 10 && c !== 12 && c !== 13) || c === 127) return null;
  }
  return text;
}

/** The head of a file is text (a cut multi-byte character at its end is allowed). */
export function headIsText(head: Buffer): boolean {
  for (let cut = 0; cut <= 3 && cut < head.length; cut++) if (decodeText(head.subarray(0, head.length - cut)) !== null) return true;
  return head.length === 0;
}

export interface SourceLimits {
  documentMaxBytes: number;
  dataMaxBytes: number;
  dataMaxRows: number;
}

/** The defaults of assets.documentMaxBytes, assets.dataMaxBytes and assets.dataMaxRows. */
export const DEFAULT_SOURCE_LIMITS: SourceLimits = { documentMaxBytes: 25 * 1024 * 1024, dataMaxBytes: 5 * 1024 * 1024, dataMaxRows: 10_000 };

export const sourceMismatch = (declared: string, found: string) =>
  new ApiError('unsupported_media_type', 415, `the file was sent as ${declared} but its bytes are ${found}; send it with its real type or file name`, { declared, found });

export const kindLabel: Record<SourceKind, string> = { pdf: 'a PDF', markdown: 'Markdown', text: 'plain text', html: 'HTML', csv: 'CSV', tsv: 'TSV', json: 'JSON' };

/**
 * The source type of a file the binary sniffers did not recognise, or null when it is not a source (binary or
 * unknown: the caller refuses it as before). Size limits are checked before the whole file is read; `readAll` is
 * called only for text within them. Data files are parsed with their limits, and the summary goes to metadata.
 */
export async function classifySource(
  file: { bytes: number; head: Buffer },
  declared: SourceKind | 'other' | null,
  readAll: () => Promise<Buffer>,
  limits: SourceLimits
): Promise<{ type: SourceType; metadata?: Record<string, unknown> } | null> {
  let kind: SourceKind;
  const head = file.head.subarray(0, 4096);
  if (isPdf(head)) {
    if (declared !== null && declared !== 'pdf') throw sourceMismatch(declared === 'other' ? 'another type' : kindLabel[declared], 'a PDF');
    kind = 'pdf';
  } else {
    if (!headIsText(head)) {
      if (declared !== null && declared !== 'other') throw sourceMismatch(kindLabel[declared], 'not text (binary or not UTF-8)');
      return null;
    }
    if (declared === 'pdf') throw sourceMismatch('a PDF', 'text (a PDF starts with %PDF-)');
    if (declared === 'other') throw sourceMismatch('another type', 'text');
    const start = head.toString('utf8').replace(/^\uFEFF/, '').trimStart();
    kind = declared ?? (looksLikeHtml(start) ? 'html' : start.startsWith('{') || start.startsWith('[') ? 'json' : 'text');
  }
  const type = SOURCE_TYPES[kind];
  const max = type.mediaType === 'data' ? limits.dataMaxBytes : limits.documentMaxBytes;
  if (file.bytes > max) {
    const setting = type.mediaType === 'data' ? 'assets.dataMaxBytes' : 'assets.documentMaxBytes';
    throw new ApiError('too_large', 413, `${type.mediaType === 'data' ? 'data files' : 'documents'} may be at most ${max} bytes (${setting}); this one is ${file.bytes}`, { limit: setting, max });
  }
  if (kind === 'pdf') return { type };
  const text = decodeText(await readAll());
  if (text === null) throw sourceMismatch(kindLabel[kind], 'not UTF-8 text throughout (binary bytes or control characters further in)');
  if (kind !== 'html' && looksLikeHtml(text)) throw sourceMismatch(kindLabel[kind], 'an HTML page (send it as text/html or name it .html: it is stored as a document and never displayed)');
  if (type.mediaType !== 'data') return { type };
  if (kind !== 'json' && /^[\s\uFEFF]*[[{]/.test(text.slice(0, 64))) {
    try {
      JSON.parse(text);
      throw sourceMismatch(kindLabel[kind], 'JSON (send it as application/json or name it .json)');
    } catch (e) {
      if (e instanceof ApiError) throw e;
    }
  }
  try {
    const table = parseDataFile(text, kind as DataFileFormat, { maxRows: limits.dataMaxRows });
    return { type, metadata: { data: describeDataFile(table, kind as DataFileFormat) } };
  } catch (e) {
    if (e instanceof DataFileError) throw new ApiError('invalid_data_file', 422, `the ${kindLabel[kind]} file was refused: ${e.message}`, { format: kind, ...(e.line !== undefined ? { line: e.line } : {}) });
    throw e;
  }
}
