import { build } from 'esbuild'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = process.cwd(); const outfile = path.join(root, '.next', 'cache', 'contact-discovery', 'batch50-verify.cjs');
await build({ entryPoints: [path.join(root, 'reports/contact-discovery/batch-50/verify/tabs.tsx')], bundle: true, platform: 'node', format: 'cjs', target: 'node20', outfile, alias: { '@': root }, packages: 'external', jsx: 'automatic', logLevel: 'error' });
await import(pathToFileURL(outfile).href);
