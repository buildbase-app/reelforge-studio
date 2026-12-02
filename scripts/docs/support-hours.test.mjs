// SUPPORT.md states when support answers and how fast (issue #885), the
// same as renderweld.com's /contact and /help.
// Run: pnpm test:docs (node --test, no dependencies).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('support hours (#885)', () => {
  it('SUPPORT.md gives the days and the first-reply time', () => {
    const text = readFileSync(join(root, 'SUPPORT.md'), 'utf8');
    assert.match(text, /Monday to Friday/);
    assert.match(text, /first\s+reply within 3 working days/);
  });
});
