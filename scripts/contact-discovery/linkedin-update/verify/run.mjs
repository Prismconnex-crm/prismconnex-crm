import { build } from 'esbuild';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = process.cwd();
const outfile = path.join(root, '.next', 'cache', 'contact-discovery', 'linkedin-verify.cjs');
await build({ entryPoints: [path.join(root, 'reports/linkedin-update/verify/tabs.ts')], bundle: true, platform: 'node', format: 'cjs', target: 'node20', outfile, alias: { '@': root }, packages: 'external', logLevel: 'error' });
await import(pathToFileURL(outfile).href);
