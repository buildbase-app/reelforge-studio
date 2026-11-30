#!/usr/bin/env node
// Collects the source code of every GPL, LGPL or AGPL component in a release image,
// from the image's CycloneDX SBOM (the one CI already makes with Trivy), so each
// release can publish it next to the image (#786).
//
//   node scripts/release/gpl-sources.mjs --sbom sbom-amd64.cdx.json [--sbom sbom-arm64.cdx.json] \
//     [--out dist/gpl-sources] [--dry-run]
//
// - Debian packages: the source package (.dsc, orig and debian tarballs) of the exact
//   version in the image, from snapshot.debian.org, checked against its SHA-1.
// - npm packages: the published tarball of the exact version from registry.npmjs.org,
//   checked against the registry's integrity hash.
// - Anything else (a binary the SBOM can't trace to a package) is listed in
//   MANUAL-REVIEW.txt, and so are the known components the SBOM doesn't see at all.
//
// Writes <out>/debian/<source>_<version>/, <out>/npm/*.tgz, MANIFEST.tsv (component,
// version, licences, where its source is) and README.txt. --dry-run writes only the
// manifest and the review list, with no network. Behind a proxy, set HTTPS_PROXY and
// NODE_USE_ENV_PROXY=1 (Node's fetch ignores the proxy otherwise).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SNAPSHOT = 'https://snapshot.debian.org';
export const NPM_REGISTRY = 'https://registry.npmjs.org';

/** In the image, not in Trivy's SBOM: always listed for review. */
export const NOT_IN_SBOM = [
  {
    name: 'Chrome Headless Shell',
    where: '/opt/chrome-headless-shell',
    note: 'Chromium build; its own licence files in that directory list LGPL parts (for example FFmpeg). Source is Chromium at the version `chrome-headless-shell --version` prints; too large to bundle, so it needs a written offer or a link (lawyer to confirm).',
  },
];

/** npm packages that ship a prebuilt native binary for one platform (their tarball is not its source). */
const PREBUILT = /-(linux|linuxmusl|darwin|win32)-(x64|arm64|arm|ia32|ppc64|s390x|riscv64)(-gnu|-musl)?$/;

const COPYLEFT = /(^|[^a-z])(a|l)?gpl(v|[^a-z]|$)|general public license/i;

/** Licence names and expressions of one CycloneDX component. */
export function licencesOf(component) {
  return (component.licenses ?? [])
    .map((l) => l.expression ?? l.license?.id ?? l.license?.name)
    .filter((x) => typeof x === 'string' && x.length > 0);
}

export const isCopyleft = (licences) => licences.some((l) => COPYLEFT.test(l));

/** Parses a package URL into type, namespace, name, version and qualifiers. */
export function parsePurl(purl) {
  const m = /^pkg:([a-z]+)\/(.+?)@([^?#]+)(?:\?([^#]*))?/.exec(purl ?? '');
  if (!m) return null;
  const path = m[2].split('/').map(decodeURIComponent);
  const name = path.pop();
  return {
    type: m[1],
    namespace: path.join('/'),
    name,
    version: decodeURIComponent(m[3]),
    qualifiers: Object.fromEntries(new URLSearchParams(m[4] ?? '')),
  };
}

const prop = (c, name) => (c.properties ?? []).find((p) => p.name === name)?.value;

/** The Debian source package and full version (with epoch and revision) of a binary package. */
export function debianSource(component, purl) {
  const name = prop(component, 'aquasecurity:trivy:SrcName') ?? purl.name;
  const upstream = prop(component, 'aquasecurity:trivy:SrcVersion');
  let version;
  if (upstream) {
    const release = prop(component, 'aquasecurity:trivy:SrcRelease');
    const epoch = prop(component, 'aquasecurity:trivy:SrcEpoch');
    version = `${epoch && epoch !== '0' ? `${epoch}:` : ''}${upstream}${release ? `-${release}` : ''}`;
  } else {
    const epoch = purl.qualifiers.epoch;
    version = `${epoch && epoch !== '0' ? `${epoch}:` : ''}${purl.version}`;
  }
  return { name, version };
}

/** The npm package name ("@scope/name" or "name") of an npm purl. */
export const npmName = (purl) => (purl.namespace ? `${purl.namespace}/${purl.name}` : purl.name);

/**
 * Plans the sources for one or more SBOMs: one entry per Debian source package or npm
 * package version (deduplicated across architectures), and the components to review by hand.
 */
export function plan(sboms) {
  const debian = new Map();
  const npm = new Map();
  const manual = new Map();
  for (const sbom of sboms) {
    for (const c of sbom.components ?? []) {
      const licences = licencesOf(c);
      if (!isCopyleft(licences)) continue;
      const purl = parsePurl(c.purl);
      const label = `${c.name}@${c.version ?? purl?.version ?? '?'}`;
      if (purl?.type === 'deb') {
        const src = debianSource(c, purl);
        const key = `${src.name}_${src.version}`;
        const e = debian.get(key) ?? { ...src, components: new Set(), licences: new Set() };
        e.components.add(label);
        for (const l of licences) e.licences.add(l);
        debian.set(key, e);
      } else if (purl?.type === 'npm') {
        const name = npmName(purl);
        const key = `${name}@${purl.version}`;
        const e = npm.get(key) ?? { name, version: purl.version, components: new Set(), licences: new Set() };
        e.components.add(label);
        for (const l of licences) e.licences.add(l);
        npm.set(key, e);
      } else {
        manual.set(label, { component: label, purl: c.purl ?? '', licences });
      }
    }
  }
  const sorted = (m) => [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
  return { debian: sorted(debian), npm: sorted(npm), manual: sorted(manual) };
}

/** The snapshot.debian.org lookup for one source package version. */
export const srcfilesUrl = (name, version) =>
  `${SNAPSHOT}/mr/package/${encodeURIComponent(name)}/${encodeURIComponent(version)}/srcfiles?fileinfo=1`;

/** The registry document for one npm package version. */
export const npmVersionUrl = (name, version) =>
  `${NPM_REGISTRY}/${name.startsWith('@') ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name)}/${encodeURIComponent(version)}`;

/** Lines of MANIFEST.tsv. */
export function manifest(p) {
  const rows = [['kind', 'source', 'version', 'components', 'licences', 'path'].join('\t')];
  for (const e of p.debian)
    rows.push(['debian', e.name, e.version, [...e.components].join(' '), [...e.licences].join(' | '), `debian/${safe(`${e.name}_${e.version}`)}/`].join('\t'));
  for (const e of p.npm)
    rows.push(['npm', e.name, e.version, [...e.components].join(' '), [...e.licences].join(' | '), `npm/${safe(`${e.name}-${e.version}`)}.tgz`].join('\t'));
  return rows.join('\n') + '\n';
}

/** Text of MANUAL-REVIEW.txt. */
export function reviewList(p) {
  const lines = ['Components that need a manual review: not fetched by gpl-sources.mjs.', ''];
  for (const m of p.manual) lines.push(`- ${m.component} (${m.licences.join(' | ')}) ${m.purl}`.trimEnd());
  for (const e of p.npm.filter((x) => PREBUILT.test(x.name)))
    lines.push(`- ${e.name}@${e.version} (${[...e.licences].join(' | ')}): a prebuilt binary; its npm tarball is included, but the source of the library it was built from (at the version the package names) has to be added or offered`);
  for (const n of NOT_IN_SBOM) lines.push(`- ${n.name} at ${n.where}: ${n.note}`);
  return lines.join('\n') + '\n';
}

/** A file or folder name from a package name and version (no slashes, colons or spaces). */
export const safe = (s) => s.replace(/^@/, '').replace(/[/:\s]/g, '_');

async function getJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

async function getBytes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

async function fetchDebian(e, out) {
  const info = await getJson(srcfilesUrl(e.name, e.version));
  if (!(info.result ?? []).length) throw new Error(`${e.name} ${e.version}: snapshot.debian.org lists no source files`);
  const dir = join(out, 'debian', safe(`${e.name}_${e.version}`));
  mkdirSync(dir, { recursive: true });
  for (const { hash } of info.result ?? []) {
    const names = (info.fileinfo?.[hash] ?? []).map((f) => f.name);
    if (!names.length) throw new Error(`${e.name} ${e.version}: no file name for ${hash}`);
    if (basename(names[0]) !== names[0] || names[0].startsWith('.')) throw new Error(`${e.name} ${e.version}: unsafe file name ${names[0]}`);
    const bytes = await getBytes(`${SNAPSHOT}/file/${hash}`);
    const sha1 = createHash('sha1').update(bytes).digest('hex');
    if (sha1 !== hash) throw new Error(`${e.name} ${e.version}: ${names[0]} has SHA-1 ${sha1}, expected ${hash}`);
    writeFileSync(join(dir, names[0]), bytes);
  }
}

async function fetchNpm(e, out) {
  const doc = await getJson(npmVersionUrl(e.name, e.version));
  const { tarball, integrity } = doc.dist ?? {};
  if (!tarball || !integrity?.startsWith('sha512-')) throw new Error(`${e.name}@${e.version}: no tarball or sha512 integrity`);
  const bytes = await getBytes(tarball);
  const got = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  if (got !== integrity) throw new Error(`${e.name}@${e.version}: integrity ${got}, expected ${integrity}`);
  mkdirSync(join(out, 'npm'), { recursive: true });
  writeFileSync(join(out, 'npm', `${safe(`${e.name}-${e.version}`)}.tgz`), bytes);
}

/** Runs fn over items, `limit` at a time; collects failures instead of stopping at the first. */
async function pool(items, limit, fn) {
  const failures = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      try {
        await fn(item);
      } catch (err) {
        failures.push(err instanceof Error ? err.message : String(err));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return failures;
}

const README = `Source code of the GPL, LGPL and AGPL components in this RenderWeld release image.

MANIFEST.tsv lists each component, its version and licences, and where its source is here:
debian/<source>_<version>/ holds the Debian source package (unpack with dpkg-source -x *.dsc),
npm/ holds the published npm tarball of the exact version in the image.
MANUAL-REVIEW.txt lists what this bundle does not contain and how its source is offered.
Made by scripts/release/gpl-sources.mjs from the image's CycloneDX SBOM.
`;

function args(argv) {
  const sboms = [];
  let out = 'dist/gpl-sources';
  let dryRun = false;
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--sbom' && argv[i + 1]) sboms.push(argv[++i]);
    else if (argv[i] === '--out' && argv[i + 1]) out = argv[++i];
    else if (argv[i] === '--dry-run') dryRun = true;
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  if (!sboms.length) throw new Error('missing --sbom <file> (CycloneDX JSON from Trivy)');
  return { sboms, out: resolve(out), dryRun };
}

async function main() {
  const { sboms, out, dryRun } = args(process.argv);
  const p = plan(sboms.map((f) => JSON.parse(readFileSync(f, 'utf8'))));
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'MANIFEST.tsv'), manifest(p));
  const review = reviewList(p);
  writeFileSync(join(out, 'MANUAL-REVIEW.txt'), review);
  writeFileSync(join(out, 'README.txt'), README);
  console.log(`${p.debian.length} Debian source packages, ${p.npm.length} npm packages, ${review.split('\n').filter((l) => l.startsWith('- ')).length} to review by hand`);
  if (dryRun) return;
  const failures = [
    ...(await pool(p.debian, 4, (e) => fetchDebian(e, out))),
    ...(await pool(p.npm, 8, (e) => fetchNpm(e, out))),
  ];
  if (failures.length) {
    for (const f of failures) console.error(`failed: ${f}`);
    process.exitCode = 1;
    return;
  }
  console.log(`wrote ${out}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
