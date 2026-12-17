/**
 * Runs scripts/website-discovery/discover.ts: bundles it (with the app's lib/ modules and
 * the "@/" alias from tsconfig) using the esbuild that ships with vitest, loads
 * .env, then executes it. Arguments are passed through:
 *
 *   npm run contacts:discover-website -- --as=<admin email> --limit=5
 */
import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const outfile = path.join(root, '.next', 'cache', 'website-discovery', 'discover.cjs');

const envFile = path.join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

await build({
  entryPoints: [path.join(root, 'scripts', 'website-discovery', 'discover.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile,
  tsconfig: path.join(root, 'tsconfig.json'),
  // The Prisma client loads its engine at runtime from node_modules.
  external: ['next', 'next/*', '@prisma/client', '.prisma/*'],
  logLevel: 'warning',
});

await import(pathToFileURL(outfile).href);
