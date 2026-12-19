/**
 * @file Empaqueta las Lambdas con esbuild en `dist/lambda/<función>/`.
 *
 * Cada carpeta queda lista para que `sam deploy` la suba tal cual (`CodeUri`):
 * - `index.mjs`: el código y sus dependencias en un solo archivo ESM para Node 24.
 * - `node_modules/swagger-ui-dist`: Swagger UI lee sus archivos estáticos del disco con
 *   `__dirname`, que no existe en ESM, así que se copia en vez de empaquetarse. Va en las
 *   dos funciones porque la de operaciones importa `container.ts`, que importa la app y
 *   con ella `swagger-ui-express`.
 * - `certs/global-bundle.pem`: la CA de DocumentDB, si se descargó con `npm run certs:docdb`.
 *   Con `REQUIRE_DOCDB_CA=true` su ausencia es un error: el despliegue con DocumentDB la
 *   necesita y sin ella la función fallaría hasta la primera petición.
 *
 * Uso: `npm run build:lambda`
 */
import { build } from 'esbuild';
import { cp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const OUT = 'dist/lambda';
/** Dependencias opcionales del driver de MongoDB que el servicio no usa. */
const MONGODB_OPTIONAL = [
  'kerberos',
  '@mongodb-js/zstd',
  'snappy',
  'socks',
  'aws4',
  'mongodb-client-encryption',
  'gcp-metadata',
  '@aws-sdk/credential-providers',
];
const FUNCTIONS = [
  { name: 'api', entry: 'src/lambda/api.ts' },
  { name: 'ops', entry: 'src/lambda/ops.ts' },
];
/** Paquetes que se copian a `node_modules` en vez de empaquetarse. */
const COPIED = ['swagger-ui-dist'];

/**
 * Indica si existe una ruta.
 *
 * @param {string} path - Ruta a comprobar.
 * @returns {Promise<boolean>} `true` si existe.
 */
const exists = (path) =>
  stat(path).then(
    () => true,
    () => false,
  );

await rm(OUT, { recursive: true, force: true });
const hasCa = await exists('certs/global-bundle.pem');
if (!hasCa && process.env.REQUIRE_DOCDB_CA === 'true') {
  console.error('Falta certs/global-bundle.pem: ejecuta `npm run certs:docdb`.');
  process.exit(1);
}

for (const fn of FUNCTIONS) {
  const dir = join(OUT, fn.name);
  await mkdir(dir, { recursive: true });
  await build({
    entryPoints: [fn.entry],
    outfile: join(dir, 'index.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    external: [...MONGODB_OPTIONAL, ...COPIED],
    // Las dependencias CommonJS empaquetadas en ESM necesitan `require`.
    banner: {
      js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
    },
  });
  for (const pkg of COPIED) {
    await cp(join('node_modules', pkg), join(dir, 'node_modules', pkg), {
      recursive: true,
      filter: (src) => !src.endsWith('.map'),
    });
  }
  if (hasCa) {
    await mkdir(join(dir, 'certs'), { recursive: true });
    await cp('certs/global-bundle.pem', join(dir, 'certs', 'global-bundle.pem'));
  }
  await writeFile(join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
  console.log(`✔ ${dir}`);
}
if (!hasCa) {
  console.log('Aviso: sin certs/global-bundle.pem; ejecuta `npm run certs:docdb` para DocumentDB.');
}
