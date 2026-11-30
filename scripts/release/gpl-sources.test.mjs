import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isCopyleft, manifest, npmVersionUrl, parsePurl, plan, reviewList, srcfilesUrl } from './gpl-sources.mjs';

const deb = (name, version, srcName, srcVersion, release, licences, epoch) => ({
  name,
  version,
  purl: `pkg:deb/debian/${name}@${version}?arch=amd64&distro=debian-12`,
  licenses: licences.map((l) => ({ license: { name: l } })),
  properties: [
    { name: 'aquasecurity:trivy:SrcName', value: srcName },
    { name: 'aquasecurity:trivy:SrcVersion', value: srcVersion },
    ...(release ? [{ name: 'aquasecurity:trivy:SrcRelease', value: release }] : []),
    ...(epoch ? [{ name: 'aquasecurity:trivy:SrcEpoch', value: epoch }] : []),
  ],
});

const SBOM_AMD64 = {
  components: [
    deb('libc6', '2.36-9+deb12u10', 'glibc', '2.36', '9+deb12u10', ['LGPL-2.1', 'GPL-2']),
    deb('libc-bin', '2.36-9+deb12u10', 'glibc', '2.36', '9+deb12u10', ['LGPL-2.1']),
    deb('libavcodec59', '7:5.1.6-0+deb12u1', 'ffmpeg', '5.1.6', '0+deb12u1', ['GPLv2+', 'LGPL-2.1+'], '7'),
    deb('ca-certificates', '20230311', 'ca-certificates', '20230311', '', ['MPL-2.0']),
    { name: '@scope/pkg', version: '1.2.3', purl: 'pkg:npm/%40scope/pkg@1.2.3', licenses: [{ expression: 'MIT OR LGPL-3.0-or-later' }] },
    { name: '@img/sharp-libvips-linux-x64', version: '1.3.4', purl: 'pkg:npm/%40img/sharp-libvips-linux-x64@1.3.4', licenses: [{ expression: 'LGPL-3.0-or-later' }] },
    { name: 'left-pad', version: '1.3.0', purl: 'pkg:npm/left-pad@1.3.0', licenses: [{ license: { id: 'WTFPL' } }] },
    { name: 'mystery', version: '1', purl: 'pkg:generic/mystery@1', licenses: [{ license: { name: 'GNU General Public License v3' } }] },
  ],
};
const SBOM_ARM64 = { components: [deb('libc6', '2.36-9+deb12u10', 'glibc', '2.36', '9+deb12u10', ['LGPL-2.1'])] };

test('recognises GPL, LGPL and AGPL names and expressions, and nothing else', () => {
  for (const l of ['GPL-2.0-only', 'LGPL-2.1+', 'AGPL-3.0', 'GPLv2', 'MIT OR LGPL-3.0-or-later', 'GNU Lesser General Public License'])
    assert.ok(isCopyleft([l]), l);
  for (const l of ['MIT', 'MPL-2.0', 'Apache-2.0', 'BSD-3-Clause', 'ISC']) assert.ok(!isCopyleft([l]), l);
});

test('parses scoped npm and Debian package URLs', () => {
  assert.deepEqual(parsePurl('pkg:npm/%40scope/pkg@1.2.3'), { type: 'npm', namespace: '@scope', name: 'pkg', version: '1.2.3', qualifiers: {} });
  assert.equal(parsePurl('pkg:deb/debian/libc6@2.36-9?arch=arm64').qualifiers.arch, 'arm64');
  assert.equal(parsePurl('not a purl'), null);
});

test('plans one entry per source package across architectures, with epochs, and lists the rest for review', () => {
  const p = plan([SBOM_AMD64, SBOM_ARM64]);
  assert.deepEqual(p.debian.map((e) => `${e.name} ${e.version}`), ['ffmpeg 7:5.1.6-0+deb12u1', 'glibc 2.36-9+deb12u10']);
  assert.deepEqual([...p.debian[1].components].sort(), ['libc-bin@2.36-9+deb12u10', 'libc6@2.36-9+deb12u10']);
  assert.deepEqual(p.npm.map((e) => `${e.name}@${e.version}`), ['@img/sharp-libvips-linux-x64@1.3.4', '@scope/pkg@1.2.3']);
  assert.deepEqual(p.manual.map((m) => m.component), ['mystery@1']);
  const tsv = manifest(p).trim().split('\n');
  assert.equal(tsv.length, 5);
  assert.match(tsv[1], /^debian\tffmpeg\t7:5\.1\.6-0\+deb12u1\t.*\tdebian\/ffmpeg_7_5\.1\.6-0\+deb12u1\/$/);
  assert.match(tsv[4], /^npm\t@scope\/pkg\t1\.2\.3\t.*\tnpm\/scope_pkg-1\.2\.3\.tgz$/);
  const review = reviewList(p);
  assert.match(review, /mystery@1/);
  assert.match(review, /sharp-libvips-linux-x64@1\.3\.4 .*prebuilt binary/);
  assert.match(review, /Chrome Headless Shell at \/opt\/chrome-headless-shell/);
});

test('builds the snapshot.debian.org and npm registry addresses', () => {
  assert.equal(srcfilesUrl('ffmpeg', '7:5.1.6-0+deb12u1'), 'https://snapshot.debian.org/mr/package/ffmpeg/7%3A5.1.6-0%2Bdeb12u1/srcfiles?fileinfo=1');
  assert.equal(npmVersionUrl('@scope/pkg', '1.2.3'), 'https://registry.npmjs.org/@scope%2Fpkg/1.2.3');
  assert.equal(npmVersionUrl('left-pad', '1.3.0'), 'https://registry.npmjs.org/left-pad/1.3.0');
});

test('--dry-run writes the manifest, review list and readme without the network', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gpl-sources-test-'));
  try {
    const sbom = join(dir, 'sbom.cdx.json');
    writeFileSync(sbom, JSON.stringify(SBOM_AMD64));
    const script = fileURLToPath(new URL('./gpl-sources.mjs', import.meta.url));
    const out = execFileSync(process.execPath, [script, '--sbom', sbom, '--out', join(dir, 'out'), '--dry-run'], { encoding: 'utf8' });
    assert.match(out, /2 Debian source packages, 2 npm packages, 3 to review by hand/);
    for (const f of ['MANIFEST.tsv', 'MANUAL-REVIEW.txt', 'README.txt']) assert.ok(readFileSync(join(dir, 'out', f), 'utf8').length > 0, f);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
