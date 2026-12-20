import { accessSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const frontend = new URL('../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('package.json', frontend), 'utf8'));
const require = createRequire(new URL('package.json', frontend));
const versions = {};
for (const name of ['react-router', 'react-router-dom']) {
  const installed = JSON.parse(readFileSync(new URL(`node_modules/${name}/package.json`, frontend), 'utf8'));
  if (installed.version !== manifest.dependencies[name]) throw new Error(`${name}: installed ${installed.version}, expected ${manifest.dependencies[name]}. Run npm ci in frontend.`);
  accessSync(new URL(`node_modules/${name}/dist/index.js`, frontend));
  versions[name] = installed.version;
}
if (versions['react-router'] !== versions['react-router-dom']) throw new Error('Router packages must have the same version.');
const importer = new URL('node_modules/react-router-dom/dist/index.js', frontend);
const transitiveRouter = createRequire(importer).resolve('react-router');
if (realpathSync(transitiveRouter) !== realpathSync(require.resolve('react-router'))) throw new Error('react-router-dom resolves a different react-router installation.');
console.log(JSON.stringify({ check: 'frontend dependencies', node: process.version, platform: process.platform, arch: process.arch,
  cwd: process.cwd(), root: fileURLToPath(frontend), versions, router: transitiveRouter, zod: require.resolve('zod') }));
