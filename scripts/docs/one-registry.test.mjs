// Buyers get one place to pull the image from (issue #882): the public docs
// and the README name Docker Hub only. The release workflow may still push a
// copy elsewhere; the install copy does not send buyers there.
// Run: pnpm test:docs (node --test, no dependencies).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

function markdown(dir) {
  const out = [];
  for (const name of readdirSync(join(root, dir))) {
    const path = join(dir, name);
    if (statSync(join(root, path)).isDirectory()) out.push(...markdown(path));
    else if (name.endsWith('.md')) out.push(relative(root, join(root, path)));
  }
  return out;
}

const BUYER_FACING = ['README.md', ...markdown('docs/public')];

describe('one registry in the install copy (#882)', () => {
  it('names no second registry', () => {
    const hits = BUYER_FACING.filter((path) =>
      /ghcr\.io\/buildbase-app\/renderweld\b|GitHub Container Registry/.test(read(path)),
    );
    assert.deepEqual(hits, [], 'install copy names Docker Hub only');
  });

  it('the install guide names Docker Hub and the owner scope', () => {
    const guide = read('docs/public/install/docker.md');
    assert.match(guide, /docker\.io\/renderweld\/renderweld/);
    assert.match(guide, /--scopes owner/);
    assert.doesNotMatch(guide, /--scopes admin\b/);
  });
});
