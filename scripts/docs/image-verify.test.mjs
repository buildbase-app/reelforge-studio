// Guards the "Verify the image" instructions (Milestone 1 Pricing I4 #592,
// Security LH2 #539, Licensing L17 #778): every cosign command the docs give
// a buyer accepts only the release workflow on a version tag, with GitHub as
// the issuer, so a branch build or anyone else's signature fails the check.
// Run: pnpm test:docs (node --test, no dependencies).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

/** Every Markdown file under a folder, as repo-relative paths. */
function markdown(dir) {
  const out = [];
  for (const name of readdirSync(join(root, dir))) {
    const path = join(dir, name);
    if (statSync(join(root, path)).isDirectory()) out.push(...markdown(path));
    else if (name.endsWith('.md')) out.push(relative(root, join(root, path)));
  }
  return out;
}

const ISSUER = 'https://token.actions.githubusercontent.com';

/**
 * The identity pattern a buyer's check must use for one repository: the
 * release workflow file, on a vX.Y.Z tag, anchored at both ends.
 */
export function releaseIdentity(repo) {
  const escaped = repo.replaceAll('.', '\\.');
  return `^https://github\\.com/${escaped}/\\.github/workflows/ci\\.yml@refs/tags/v[0-9]+\\.[0-9]+\\.[0-9]+$`;
}

/** The cosign commands in a Markdown text, continuation lines joined. */
export function cosignCommands(text) {
  const joined = text.replace(/\\\n\s*/g, ' ');
  return joined.split('\n').filter((line) => /^\s*cosign verify(-attestation)?\b/.test(line));
}

/** Problems with one cosign command, or [] when it pins the release workflow. */
export function checkCommand(line) {
  const problems = [];
  const identity = line.match(/--certificate-identity-regexp\s+'([^']+)'/)?.[1];
  const issuer = line.match(/--certificate-oidc-issuer\s+(\S+)/)?.[1];
  const image = line.match(/\bghcr\.io\/([a-z0-9._-]+\/[a-z0-9._-]+)[:@]/)?.[1];
  if (/--certificate-identity\s/.test(line) && !identity) return problems; // an exact identity is stricter still
  if (!identity) problems.push('no --certificate-identity-regexp');
  if (issuer !== ISSUER) problems.push(`issuer is ${issuer ?? 'missing'}, not ${ISSUER}`);
  if (/\.\.\.same flags\.\.\./.test(line)) problems.push('says "...same flags..." instead of giving them');
  if (identity && image && identity !== releaseIdentity(image)) {
    problems.push(`identity ${identity} is not the release workflow of ${image} on a version tag`);
  }
  if (identity && !image) problems.push('no ghcr.io image to compare the identity with');
  return problems;
}

describe('image verify instructions', () => {
  it('the Docker install page has a "Verify the image" section with a cosign check', () => {
    const page = read('docs/public/install/docker.md');
    assert.match(page, /^## Verify the image$/m);
    const section = page.split(/^## Verify the image$/m)[1].split(/^## /m)[0];
    assert.ok(cosignCommands(section).some((c) => /cosign verify ghcr\.io\//.test(c)), 'no cosign verify command');
    assert.match(section, /digest/, 'tells the reader to run the image by digest');
  });

  for (const file of ['docs/DEPLOY.md', ...markdown('docs/public')]) {
    const commands = cosignCommands(read(file));
    if (commands.length === 0) continue;
    it(`${file}: every cosign command pins the release workflow on a version tag`, () => {
      for (const command of commands) assert.deepEqual(checkCommand(command), [], command);
    });
  }

  it('the checker refuses the loose patterns', () => {
    const repo = 'acme/renderweld';
    const good = `cosign verify ghcr.io/${repo}:1.0.0 --certificate-identity-regexp '${releaseIdentity(repo)}' --certificate-oidc-issuer ${ISSUER}`;
    assert.deepEqual(checkCommand(good), []);
    const anyBranch = good.replace(releaseIdentity(repo), '^https://github.com/acme/renderweld/');
    assert.notDeepEqual(checkCommand(anyBranch), []);
    const otherIssuer = good.replace(ISSUER, 'https://accounts.google.com');
    assert.notDeepEqual(checkCommand(otherIssuer), []);
    const otherRepo = good.replace(`ghcr.io/${repo}`, 'ghcr.io/acme/other');
    assert.notDeepEqual(checkCommand(otherRepo), []);
    const unanchored = good.replace(/\$'/, "'");
    assert.notDeepEqual(checkCommand(unanchored), []);
  });
});
