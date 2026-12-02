// renderweld.com is the only domain (issue #547): renderweld.dev was not
// registered, so no doc may say it redirects or send readers there.
// Run: pnpm test:docs (node --test, no dependencies).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const files = execFileSync('git', ['ls-files', '*.md'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean);

describe('domains (#547)', () => {
  it('no doc says renderweld.dev redirects or links to it', () => {
    const hits = files.filter((path) => {
      const text = readFileSync(join(root, path), 'utf8');
      return /renderweld\.dev[^\n]{0,80}redirect|https?:\/\/(www\.)?renderweld\.dev\b/i.test(text);
    });
    assert.deepEqual(hits, []);
  });
});
