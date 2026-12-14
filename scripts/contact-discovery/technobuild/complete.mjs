/**
 * Runs scripts/contact-discovery/run.ts: bundles it (with the app's lib/
 * modules and the "@/" alias from tsconfig) using the esbuild that ships with
 * vitest, then executes it. Arguments are passed through:
 *
 *   npm run contacts:discover -- --limit=10
 */
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const outfile = path.join(root, '.next', 'cache', 'contact-discovery', 'technobuild-complete.cjs');

await build({
  entryPoints: [path.join(root, 'scripts', 'contact-discovery', 'technobuild', 'complete.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile,
  tsconfig: path.join(root, 'tsconfig.json'),
  external: ['next', 'next/*', '@prisma/client', '.prisma/client'],
  logLevel: 'warning',
});

await import(pathToFileURL(outfile).href);
