import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

// `renderweld init` hands a buyer the install files from the image itself, so the
// install steps need only the image: docker run --rm IMAGE renderweld init | tar -x.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const cli = join(root, 'apps/server/src/cli.ts');
const tsx = join(root, 'apps/server/node_modules/.bin/tsx');
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'rw-init-'));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** The files as the Dockerfile puts them in /app/customer. */
function imageDir(): string {
  const d = tmp();
  const compose = readFileSync(join(root, 'deployment/customer/docker-compose.yml'), 'utf8');
  writeFileSync(join(d, 'docker-compose.yml'), compose.replaceAll('@@IMAGE@@', 'renderweld/renderweld:1.2.3'));
  copyFileSync(join(root, 'deployment/seccomp/chrome.json'), join(d, 'chrome.json'));
  copyFileSync(join(root, 'deployment/customer/env.example'), join(d, 'env.example'));
  mkdirSync(join(d, 'remotion'));
  for (const f of ['Dockerfile', 'remotion-install.json', 'remotion-install.lock.json']) copyFileSync(join(root, 'deployment/remotion', f), join(d, 'remotion', f));
  return d;
}

describe('renderweld init', () => {
  it('writes docker-compose.yml, chrome.json and .env.example as a tar on stdout', () => {
    const tar = execFileSync(tsx, [cli, 'init'], { env: { ...process.env, RENDERWELD_INIT_DIR: imageDir() }, maxBuffer: 1 << 24 });
    const out = tmp();
    execFileSync('tar', ['-x', '-C', out], { input: tar });
    expect(execFileSync('tar', ['-t'], { input: tar }).toString().trim().split('\n').sort()).toEqual(['.env.example', 'chrome.json', 'docker-compose.yml']);
    const compose = readFileSync(join(out, 'docker-compose.yml'), 'utf8');
    expect(compose).toContain('image: renderweld/renderweld:1.2.3');
    expect(compose).not.toContain('build:');
    expect(readFileSync(join(out, '.env.example'), 'utf8')).toContain('RENDERWELD_LICENCE_KEY=');
    JSON.parse(readFileSync(join(out, 'chrome.json'), 'utf8'));
  }, 60_000);

  it('init remotion writes the Remotion add-on build folder', () => {
    const tar = execFileSync(tsx, [cli, 'init', 'remotion'], { env: { ...process.env, RENDERWELD_INIT_DIR: imageDir() }, maxBuffer: 1 << 24 });
    expect(execFileSync('tar', ['-t'], { input: tar }).toString().trim().split('\n').sort()).toEqual(['Dockerfile', 'remotion-install.json', 'remotion-install.lock.json']);
  }, 60_000);

  it('refuses an unknown set', () => {
    const r = spawnSync(tsx, [cli, 'init', 'nope'], { env: { ...process.env, RENDERWELD_INIT_DIR: imageDir() } });
    expect(r.status).toBe(1);
    expect(r.stdout.length).toBe(0);
    expect(r.stderr.toString()).toMatch(/unknown "nope"/);
  }, 60_000);

  it('refuses extra arguments', () => {
    const r = spawnSync(tsx, [cli, 'init', 'remotion', 'extra'], { env: { ...process.env, RENDERWELD_INIT_DIR: imageDir() } });
    expect(r.status).toBe(1);
    expect(r.stdout.length).toBe(0);
    expect(r.stderr.toString()).toMatch(/unexpected "extra"/);
  }, 60_000);

  it('says where it works when the files are not there', () => {
    const r = spawnSync(tsx, [cli, 'init'], { env: { ...process.env, RENDERWELD_INIT_DIR: tmp() } });
    expect(r.status).toBe(1);
    expect(r.stdout.length).toBe(0);
    expect(r.stderr.toString()).toMatch(/docker-compose\.yml, chrome\.json, env\.example not found .* RenderWeld image/);
  }, 60_000);
});
