#!/usr/bin/env node
/**
 * Compile the server into minified JavaScript bundles for the release image (#863, D-145).
 *
 *   node scripts/image/bundle-server.mjs --root /prod --runtime-root /app
 *
 * Writes apps/server/dist/{main,cli,prebuild}.js under --root. Our own code
 * (apps/server and every @renderweld/* package) is compiled in; npm packages stay
 * in node_modules, untouched and separately replaceable (LGPL modules such as
 * mariadb, D-040). Each npm import is resolved here, against the node_modules
 * tree that ships, and written as an absolute path under --runtime-root, so the
 * bundle loads exactly the files that pnpm installed for the package that
 * imported them (pnpm's strict layout gives every package its own view).
 *
 * Code that finds files next to itself (build-info.json, the engines' scenes and
 * pre-built bundles, the dashboard, skills) keeps working: in every module but
 * the entry point, `import.meta.url` becomes the URL its source file had.
 *
 * No source maps are written. Run in the image build only; it needs esbuild
 * (a dev dependency of apps/dashboard).
 */
import { readFileSync, mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const ROOT = resolve(opt('--root', process.cwd()));
const RUNTIME_ROOT = resolve(opt('--runtime-root', ROOT));
const ESBUILD_FROM = resolve(opt('--esbuild-from', join(ROOT, 'apps/dashboard/package.json')));
const ENTRIES = ['main', 'cli', 'prebuild'];

const esbuild = createRequire(ESBUILD_FROM)('esbuild');

/** A path under ROOT, as the runtime image will see it. */
function atRuntime(path) {
  const rel = relative(ROOT, path);
  if (rel.startsWith('..') || rel === '') throw new Error(`${path} is outside ${ROOT}`);
  return join(RUNTIME_ROOT, rel).split(sep).join('/');
}

const isOurs = (spec) => spec === '@renderweld' || spec.startsWith('@renderweld/');
const isBare = (spec) => !spec.startsWith('.') && !spec.startsWith('/') && !/^[a-z]+:/i.test(spec);

function plugin(entryFile) {
  return {
    name: 'renderweld-image',
    setup(build) {
      // npm packages: resolve now against the shipped tree, keep external.
      build.onResolve({ filter: /.*/ }, async (a) => {
        if (a.pluginData?.inner || !isBare(a.path) || isOurs(a.path)) return undefined;
        const r = await build.resolve(a.path, { kind: a.kind, importer: a.importer, resolveDir: a.resolveDir, pluginData: { inner: true } });
        // A package that is not installed for production (Vite, the Remotion bundler, an optional
        // cloud SDK) stays a bare name: importing it fails at run time exactly as it did before.
        if (r.errors.length || !r.path) return { path: a.path, external: true };
        return { path: atRuntime(r.path), external: true };
      });
      // Our modules: import.meta.url names the source file, except in the entry point (its
      // "am I the program" check compares it with process.argv[1]).
      build.onLoad({ filter: /\.(ts|tsx|mts|js|mjs)$/ }, (a) => {
        if (a.path.includes(`${sep}node_modules${sep}`)) return undefined;
        let text = readFileSync(a.path, 'utf8');
        if (a.path !== entryFile && text.includes('import.meta.url')) {
          text = text.replaceAll('import.meta.url', JSON.stringify(pathToFileURL(atRuntime(a.path)).href));
        }
        const loader = a.path.endsWith('.tsx') ? 'tsx' : a.path.endsWith('.ts') || a.path.endsWith('.mts') ? 'ts' : 'js';
        return { contents: text, loader, resolveDir: dirname(a.path) };
      });
    },
  };
}

const outDir = join(ROOT, 'apps/server/dist');
mkdirSync(outDir, { recursive: true });
for (const name of ENTRIES) {
  const entry = join(ROOT, 'apps/server/src', `${name}.ts`);
  const outfile = join(outDir, `${name}.js`);
  const result = await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minify: true,
    // Error and class names stay readable in logs, and code that checks `.name` keeps working.
    keepNames: true,
    sourcemap: false,
    legalComments: 'none',
    absWorkingDir: ROOT,
    tsconfig: join(ROOT, 'tsconfig.base.json'),
    logLevel: 'warning',
    // A bundled CommonJS helper may call require(); give the ES module one. An uncaught error is
    // printed as its message and stack, as before, without Node's quote of the minified source line
    // (one line of the whole bundle, tens of kilobytes, that would bury the message).
    banner: {
      js: [
        "import { createRequire as __rwCreateRequire } from 'node:module'; const require = __rwCreateRequire(import.meta.url);",
        "process.on('uncaughtException', (e) => { console.error(e instanceof Error ? e.stack : e); process.exit(1); });",
      ].join('\n'),
    },
    plugins: [plugin(entry)],
  });
  if (result.errors.length) process.exit(1);
  console.log(`[bundle] ${relative(ROOT, outfile)} ${(statSync(outfile).size / 1024).toFixed(0)} KB`);
}
