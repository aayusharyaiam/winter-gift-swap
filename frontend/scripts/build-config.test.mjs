import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { resolveConfig } from 'vite';

test('Vite resolves browser routers and shared Zod from the frontend when launched in either directory', async () => {
  const frontend = fileURLToPath(new URL('../', import.meta.url));
  const repository = fileURLToPath(new URL('../../', import.meta.url));
  const configFile = fileURLToPath(new URL('../vite.config.ts', import.meta.url));
  const original = process.cwd();
  try {
    for (const cwd of [repository, frontend]) {
      process.chdir(cwd);
      const config = await resolveConfig({ configFile }, 'build');
      assert.equal(realpathSync(config.root), realpathSync(frontend));
      const resolve = config.createResolver();
      const importer = fileURLToPath(new URL('../node_modules/react-router-dom/dist/index.js', import.meta.url));
      for (const name of ['react-router', 'react-router-dom']) {
        const resolved = await resolve(name, importer);
        const entry = fileURLToPath(new URL(`../node_modules/${name}/dist/index.js`, import.meta.url));
        assert.ok(resolved, `${name} did not resolve when launched in ${cwd}`);
        assert.equal(realpathSync(resolved), realpathSync(entry));
      }
      const sharedValidator = fileURLToPath(new URL('../../backend/src/validation.ts', import.meta.url));
      assert.ok(await resolve('zod', sharedValidator), 'shared validators must resolve Zod without backend dependencies');
      assert.equal(config.build.rollupOptions.external, undefined);
    }
  } finally { process.chdir(original); }
});
