import { build } from 'esbuild'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = process.cwd(); const here = path.join(root, 'reports/contact-linkedin-ui/batch-50');
const outfile = path.join(root, '.next', 'cache', 'contact-discovery', 'batch50-linkedin-ui.cjs');
const stub = { name: 'session-stub', setup(b) { b.onResolve({ filter: /^@\/lib\/auth\/session$/ }, () => ({ path: path.join(here, 'session-stub.ts') })); } };
await build({ entryPoints: [path.join(here, 'verify.tsx')], bundle: true, platform: 'node', format: 'cjs', target: 'node20', outfile, alias: { '@': root }, packages: 'external', jsx: 'automatic', plugins: [stub], logLevel: 'error' });
await import(pathToFileURL(outfile).href);
