import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssetStore, PluginRegistry, RenderWeldService, createMemoryRepositories, declaredSourceKind, type StoredAsset } from '../src/index';
import { fakeEngine, tempDir } from './helpers';

/**
 * #434: source documents (PDF, Markdown, text, HTML) and data files (CSV, TSV, JSON) in the asset store. The type
 * comes from the bytes and must agree with what the client says; data files are parsed with strict limits; nothing
 * of them reaches an engine; they can be read back and deleted.
 */
const { dir, cleanup } = tempDir('renderweld-sources-');
afterAll(cleanup);

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const CSV = 'Region,Revenue\nNorth,1200\nSouth,950\n=SUM(B2:B3),0\n';
const limits = { maxBytes: 1024 * 1024, timeoutMs: 1000, maxRedirects: 0 };
const put = (store: AssetStore, data: string | Buffer, declaredContentType?: string, originalName?: string) =>
  store.put({ data: Buffer.isBuffer(data) ? data : Buffer.from(data), source: 'upload', ...(declaredContentType ? { declaredContentType } : {}), ...(originalName ? { originalName } : {}) });

describe('SOURCES-STORE documents and data files in the asset store (#434)', () => {
  const store = new AssetStore(createMemoryRepositories().assets, join(dir, 'store'), { ...limits, sources: { documentMaxBytes: 4096, dataMaxBytes: 2048, dataMaxRows: 50 } });

  it('reads what the client says from the content type and the file name (the extension wins over a generic type)', () => {
    expect(declaredSourceKind('text/csv', undefined)).toBe('csv');
    expect(declaredSourceKind('application/octet-stream', 'sales.CSV')).toBe('csv');
    expect(declaredSourceKind('text/plain', 'notes.md')).toBe('markdown');
    expect(declaredSourceKind('image/png', 'x.csv')).toBe('other');
    expect(declaredSourceKind('image/png', undefined)).toBe('other');
    expect(declaredSourceKind(undefined, 'logo.png')).toBe('other');
    expect(declaredSourceKind(undefined, undefined)).toBeNull();
  });

  it('stores each type with its content type, extension and, for data, a summary of the columns', async () => {
    expect(await put(store, PDF, 'application/pdf', 'report.pdf')).toMatchObject({ mediaType: 'document', contentType: 'application/pdf' });
    expect(await put(store, '# Notes\n\n- one\n', undefined, 'notes.md')).toMatchObject({ mediaType: 'document', contentType: 'text/markdown' });
    expect(await put(store, 'plain words\n')).toMatchObject({ mediaType: 'document', contentType: 'text/plain' });
    expect(await put(store, '<!doctype html><p>post</p><script>alert(1)</script>')).toMatchObject({ mediaType: 'document', contentType: 'text/html' });
    const csv = await put(store, CSV, 'text/csv', 'sales.csv');
    expect(csv).toMatchObject({ mediaType: 'data', contentType: 'text/csv', metadata: { data: { format: 'csv', rows: 3, columns: [{ name: 'Region', kind: 'text' }, { name: 'Revenue', kind: 'number' }] } } });
    // The formula is stored byte for byte.
    expect(readFileSync(await store.file(csv.id), 'utf8')).toBe(CSV);
    expect(await put(store, 'a\tb\n1\t2\n', undefined, 'x.tsv')).toMatchObject({ mediaType: 'data', contentType: 'text/tab-separated-values' });
    // JSON is recognised without a hint.
    expect(await put(store, '[{"a":1,"b":"x"}]')).toMatchObject({ mediaType: 'data', contentType: 'application/json', metadata: { data: { format: 'json', rows: 1 } } });
  });

  it('refuses a file sent as one type whose bytes are another (415)', async () => {
    const refused = (p: Promise<StoredAsset>) => expect(p).rejects.toMatchObject({ code: 'unsupported_media_type', status: 415 });
    await refused(put(store, PNG, 'text/csv'));
    await refused(put(store, PNG, undefined, 'chart.json'));
    await refused(put(store, PDF, 'text/markdown'));
    await refused(put(store, PDF, 'image/png'));
    await refused(put(store, 'Region,Revenue\nNorth,1\n', 'application/pdf'));
    await refused(put(store, 'Region,Revenue\nNorth,1\n', 'image/png'));
    await refused(put(store, '<!DOCTYPE html><script>1</script>', 'text/markdown'));
    await refused(put(store, '<html><body>x</body></html>', 'text/csv'));
    await refused(put(store, '<SCRIPT>alert(1)</SCRIPT>', 'text/plain', 'notes.txt'));
    await refused(put(store, '[{"a":1}]', 'text/csv'));
    await refused(put(store, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0xfe]), 'text/plain', 'a.txt'));
    // A NUL past the first bytes is found when the whole file is read.
    await refused(put(store, Buffer.concat([Buffer.from('a,b\n'.repeat(1200).slice(0, 1990)), Buffer.from([0])]), 'text/csv'));
  });

  it('refuses malformed data files with the line, and oversize files before reading them', async () => {
    await expect(put(store, 'a,b\n1,2,3\n', 'text/csv')).rejects.toMatchObject({ code: 'invalid_data_file', status: 422, message: expect.stringContaining('line 2: 3 fields; the header has 2'), details: { format: 'csv', line: 2 } });
    await expect(put(store, '{"columns":', 'application/json')).rejects.toMatchObject({ code: 'invalid_data_file', message: expect.stringContaining('not valid JSON') });
    await expect(put(store, 'a,b\n' + '1,2\n'.repeat(51), 'text/csv')).rejects.toMatchObject({ code: 'invalid_data_file', message: expect.stringContaining('more than 50 rows') });
    await expect(put(store, 'x'.repeat(2049), 'text/csv')).rejects.toMatchObject({ code: 'too_large', status: 413, details: { limit: 'assets.dataMaxBytes', max: 2048 } });
    await expect(put(store, 'x'.repeat(4097), 'text/markdown')).rejects.toMatchObject({ code: 'too_large', details: { limit: 'assets.documentMaxBytes', max: 4096 } });
    await expect(put(store, '['.repeat(2000), 'application/json')).rejects.toMatchObject({ code: 'invalid_data_file', message: expect.stringContaining('nested deeper than 8 levels') });
  });

  it('deletes a row and its file', async () => {
    const a = await put(store, 'to delete\n', 'text/plain');
    const file = await store.file(a.id);
    await store.delete(a.id);
    expect(await store.find(a.id)).toBeUndefined();
    expect(() => readFileSync(file)).toThrow();
    await expect(store.delete(a.id)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('SOURCES-SERVICE sources in projects, limits from config, read back, delete (#434)', () => {
  let svc: RenderWeldService;
  beforeAll(async () => {
    svc = await RenderWeldService.create(new PluginRegistry().registerEngine(fakeEngine('remotion')), {
      repositories: createMemoryRepositories(),
      dataDir: join(dir, 'svc'),
      configSources: { env: { RENDERWELD_LICENCE_MODE: 'off', RENDERWELD_ASSETS_DATA_MAX_BYTES: '64' } },
    });
  });
  const manifest = (assets: unknown[], sources?: unknown[]) => ({
    schemaVersion: '0.2',
    projectId: 'src-demo',
    title: 'Sources',
    output: { width: 320, height: 320, fps: 30, format: 'mp4' },
    assets,
    ...(sources ? { sources } : {}),
    scenes: [{ id: 's', engine: 'remotion', template: 'kinetic-title', durationSeconds: 2, props: { headline: 'Hi' } }],
  });

  it('takes the data file limit from the environment and a runtime change at once', async () => {
    await expect(svc.uploadAsset(Buffer.from('a,b\n' + '1,2\n'.repeat(20)), { contentType: 'text/csv' })).rejects.toMatchObject({ code: 'too_large', details: { limit: 'assets.dataMaxBytes', max: 64 } });
    await svc.updateConfig({ 'assets.dataMaxBytes': 4096, 'assets.dataMaxRows': 5 });
    await expect(svc.uploadAsset(Buffer.from('a,b\n' + '1,2\n'.repeat(20)), { contentType: 'text/csv' })).rejects.toMatchObject({ code: 'invalid_data_file', message: expect.stringContaining('more than 5 rows') });
    expect(svc.limitsSummary().sources).toMatchObject({ dataMaxBytes: 4096, dataMaxRows: 5, maxColumns: 64, maxCellChars: 1000, maxJsonDepth: 8 });
    await svc.updateConfig({ 'assets.dataMaxRows': 10_000 });
  });

  it('keeps sources with the project; they validate, never reach an engine, read back and delete once unused', async () => {
    await svc.createProject(manifest([]));
    const doc = await svc.uploadAsset(Buffer.from('# Brief\n\nThe numbers are in the CSV.\n'), { filename: 'brief.md', projectId: 'src-demo', assetId: 'brief' });
    const data = await svc.uploadAsset(Buffer.from(CSV), { filename: 'sales.csv', projectId: 'src-demo', assetId: 'sales' });
    expect(doc.projectAssetId).toBe('brief');
    const { manifest: m } = await svc.getProject('src-demo');
    await svc.updateProject('src-demo', { sources: [{ asset: 'brief', note: 'the client brief' }, { asset: 'sales' }] });
    expect((await svc.getProject('src-demo')).manifest.sources).toEqual([{ asset: 'brief', note: 'the client brief' }, { asset: 'sales' }]);
    const report = await svc.validateProject('src-demo');
    expect(report.errors).toEqual([]);
    // Engines get no document or data file.
    const files = await svc.resolveAssets((await svc.getProject('src-demo')).manifest, 'src-demo');
    expect([...files.keys()]).toEqual([]);
    expect(m.assets.map((a) => a.mediaType)).toEqual(['document', 'data']);
    // Read back exactly as stored; PDFs and media have no text.
    expect(await svc.assetText(data.asset.id)).toEqual({ text: CSV, truncated: false, bytes: CSV.length });
    expect(await svc.assetText(data.asset.id, 10)).toEqual({ text: CSV.slice(0, 10), truncated: true, bytes: CSV.length });
    const pdf = await svc.uploadAsset(PDF, { filename: 'r.pdf' });
    await expect(svc.assetText(pdf.asset.id)).rejects.toMatchObject({ code: 'bad_request' });
    // In use: refused, naming the project; once the project drops it, deleted.
    await expect(svc.deleteAsset(data.asset.id)).rejects.toMatchObject({ code: 'asset_in_use', status: 409, details: { projects: ['src-demo'] } });
    await svc.updateProject('src-demo', { assets: m.assets.filter((a) => a.id !== 'sales'), sources: [{ asset: 'brief' }] });
    expect(await svc.deleteAsset(data.asset.id)).toEqual({ deleted: data.asset.id, mediaType: 'data', bytes: CSV.length });
    await expect(svc.getAsset(data.asset.id)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('cuts read-back text at a character boundary', async () => {
    const text = 'é'.repeat(10);
    const a = await svc.uploadAsset(Buffer.from(text), { contentType: 'text/plain' });
    expect(await svc.assetText(a.asset.id, 5)).toEqual({ text: 'éé', truncated: true, bytes: 20 });
  });
});
