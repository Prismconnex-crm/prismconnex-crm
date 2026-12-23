/**
 * Lets a plain `node` script import the app's TypeScript modules (lib/find-shows/*): resolves the `@/` alias
 * and extensionless paths, compiles .ts with the repo's esbuild, and loads .json as a default export.
 * Usage: `const mod = await importTs('lib/find-shows/catalog.ts')`.
 */
import { register } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const rootUrl = pathToFileURL(ROOT + '/').href;
const esbuildUrl = pathToFileURL(join(ROOT, 'node_modules/esbuild/lib/main.js')).href;

register(
  'data:text/javascript,' +
    encodeURIComponent(`
  import { existsSync } from 'node:fs';
  import { fileURLToPath } from 'node:url';
  const ROOT_URL = ${JSON.stringify(rootUrl)};
  const EXTS = ['.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx', '/index.js'];
  function withExt(url) {
    if (!url.startsWith('file:')) return null;
    const path = fileURLToPath(url);
    if (/\\.[a-z]+$/i.test(path) && existsSync(path)) return url;
    for (const ext of EXTS) if (existsSync(path + ext)) return url + ext;
    return null;
  }
  export async function resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) {
      const url = withExt(new URL(specifier.slice(2), ROOT_URL).href);
      if (url) return { url, shortCircuit: true };
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
      const url = withExt(new URL(specifier, context.parentURL).href);
      if (url) return { url, shortCircuit: true };
    }
    return next(specifier, context);
  }
  export async function load(url, context, next) {
    if (url.endsWith('.json')) {
      const { readFileSync } = await import('node:fs');
      return { format: 'module', shortCircuit: true, source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8') };
    }
    if (/\\.tsx?$/.test(url)) {
      const { readFileSync } = await import('node:fs');
      const { transformSync } = await import(${JSON.stringify(esbuildUrl)});
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const code = transformSync(source, { loader: url.endsWith('x') ? 'tsx' : 'ts', format: 'esm', jsx: 'automatic' }).code;
      return { format: 'module', shortCircuit: true, source: code };
    }
    return next(url, context);
  }
`),
  import.meta.url
);

export function importTs(relativePath) {
  return import(pathToFileURL(join(ROOT, relativePath)).href);
}
