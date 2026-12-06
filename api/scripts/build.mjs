// Bundles the API into one file, so the deployment needs no node_modules.
import { build } from 'esbuild';
import { mkdir, writeFile, copyFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const out = join(root, 'dist');
const deploy = process.env.API_DEPLOY_DIR;

await rm(out, { recursive: true, force: true });
await build({
  entryPoints: [join(root, 'src', 'index.ts')],
  outfile: join(out, 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: 'linked',
  // Provided by the Functions Node.js worker at runtime.
  external: ['@azure/functions-core'],
  define: { __COMMIT__: JSON.stringify(process.env.GITHUB_SHA ?? 'dev') },
  logLevel: 'info',
});

// Optionally assemble a deployable folder: host.json, a dependency-free package.json and the bundle.
if (deploy) {
  await rm(deploy, { recursive: true, force: true });
  await mkdir(join(deploy, 'dist'), { recursive: true });
  await copyFile(join(root, 'host.json'), join(deploy, 'host.json'));
  await copyFile(join(out, 'index.js'), join(deploy, 'dist', 'index.js'));
  await writeFile(
    join(deploy, 'package.json'),
    JSON.stringify({ name: 'strudel-studio-api', private: true, main: 'dist/index.js' }, null, 2) + '\n',
  );
  console.log(`Deployable API written to ${deploy}`);
}
