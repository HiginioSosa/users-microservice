/**
 * @file Prueba de humo de los paquetes de `dist/lambda/`.
 *
 * Copia cada función a una carpeta temporal fuera del repositorio y la importa como lo
 * hace el runtime de Lambda. Fuera del repositorio Node no encuentra el `node_modules`
 * del proyecto, así que una dependencia que no quedó en el paquete falla aquí y no en AWS.
 *
 * Uso: `npm run build:lambda && npm run smoke:lambda`
 */
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const FUNCTIONS = ['api', 'ops'];
const root = await mkdtemp(join(tmpdir(), 'lambda-smoke-'));
let failed = false;

try {
  for (const name of FUNCTIONS) {
    const dir = join(root, name);
    await cp(resolve('dist/lambda', name), dir, { recursive: true });
    try {
      const mod = await import(pathToFileURL(join(dir, 'index.mjs')).href);
      if (typeof mod.handler !== 'function') {
        throw new Error('no exporta una función `handler`');
      }
      console.log(`✔ ${name}: carga y exporta handler`);
    } catch (error) {
      failed = true;
      console.error(`✘ ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
} finally {
  await rm(root, { recursive: true, force: true });
}

process.exit(failed ? 1 : 0);
