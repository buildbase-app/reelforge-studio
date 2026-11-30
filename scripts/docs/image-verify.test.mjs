// Guards the "Verify the image" instructions (Milestone 1 Pricing I4 #592,
// Security LH2 #539, Licensing L17 #778, #857): every cosign command the docs give
// a buyer accepts only the release workflow (release-image.yml) on main, with
// GitHub as the issuer, so a branch or edge build or anyone else's signature
// fails the check.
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
 * The exact identity a buyer's check must use for one repository: the release
 * workflow (.github/workflows/release-image.yml), which only publishes when run
 * from main. Edge images from ci.yml on main fail it on purpose.
 */
export function releaseIdentity(repo) {
  return `https://github.com/${repo}/.github/workflows/release-image.yml@refs/heads/main`;
}

const RELEASE_IDENTITY = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/\.github\/workflows\/release-image\.yml@refs\/heads\/main$/;

/** The cosign commands in a Markdown text, continuation lines joined. */
export function cosignCommands(text) {
  const joined = text.replace(/\\\n\s*/g, ' ');
  return joined.split('\n').filter((line) => /^\s*cosign verify(-attestation)?\b/.test(line));
}

/** Problems with one cosign command, or [] when it pins the release workflow on main. */
export function checkCommand(line) {
  const problems = [];
  const exact = line.match(/--certificate-identity\s+'([^']+)'/)?.[1];
  const issuer = line.match(/--certificate-oidc-issuer\s+(\S+)/)?.[1];
  if (/--certificate-identity-regexp\b/.test(line)) problems.push('uses an identity pattern instead of the exact release workflow identity');
  if (!exact) problems.push('no --certificate-identity');
  else if (!RELEASE_IDENTITY.test(exact)) problems.push(`identity ${exact} is not the release workflow (release-image.yml) on main`);
  if (issuer !== ISSUER) problems.push(`issuer is ${issuer ?? 'missing'}, not ${ISSUER}`);
  if (/\.\.\.same flags\.\.\./.test(line)) problems.push('says "...same flags..." instead of giving them');
  return problems;
}

describe('image verify instructions', () => {
  it('the Docker install page has a "Verify the image" section with a cosign check', () => {
    const page = read('docs/public/install/docker.md');
    assert.match(page, /^## Verify the image$/m);
    const section = page.split(/^## Verify the image$/m)[1].split(/^## /m)[0];
    assert.ok(cosignCommands(section).some((c) => /cosign verify [a-z0-9][a-z0-9.-]*\/[a-z0-9]/.test(c)), 'no cosign verify command');
    assert.match(section, /digest/, 'tells the reader to run the image by digest');
  });

  for (const file of ['docs/DEPLOY.md', ...markdown('docs/public')]) {
    const commands = cosignCommands(read(file));
    if (commands.length === 0) continue;
    it(`${file}: every cosign command pins the release workflow on main`, () => {
      for (const command of commands) assert.deepEqual(checkCommand(command), [], command);
    });
  }

  it('the checker refuses the loose patterns', () => {
    const repo = 'acme/renderweld';
    const good = `cosign verify ghcr.io/acme/renderweld:1.0.0 --certificate-identity '${releaseIdentity(repo)}' --certificate-oidc-issuer ${ISSUER}`;
    assert.deepEqual(checkCommand(good), []);
    assert.notDeepEqual(checkCommand(good.replace('refs/heads/main', 'refs/heads/feature')), []);
    assert.notDeepEqual(checkCommand(good.replace('release-image.yml', 'ci.yml')), []);
    assert.notDeepEqual(checkCommand(good.replace(ISSUER, 'https://accounts.google.com')), []);
    assert.notDeepEqual(checkCommand(good.replace(`'${releaseIdentity(repo)}'`, `'${releaseIdentity(repo)}x'`)), []);
    const pattern = `cosign verify ghcr.io/${repo}:1.0.0 --certificate-identity-regexp '^https://github.com/acme/renderweld/' --certificate-oidc-issuer ${ISSUER}`;
    assert.notDeepEqual(checkCommand(pattern), []);
  });
});
