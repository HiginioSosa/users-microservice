/**
 * @file Descarga el bundle de certificados de AWS RDS/DocumentDB a `certs/global-bundle.pem`.
 *
 * DocumentDB exige TLS y su certificado lo firma la CA de RDS; el driver necesita el
 * bundle para verificar al servidor. Se descarga en vez de versionarse porque AWS lo rota.
 *
 * Uso: `npm run certs:docdb`
 */
import { mkdir, writeFile } from 'node:fs/promises';

const URL = 'https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem';
const response = await fetch(URL, { signal: AbortSignal.timeout(15_000) });
if (!response.ok) {
  console.error(`No se pudo descargar el bundle (${response.status})`);
  process.exit(1);
}
const pem = await response.text();
if (!pem.includes('BEGIN CERTIFICATE')) {
  console.error('La respuesta no es un bundle PEM');
  process.exit(1);
}
await mkdir('certs', { recursive: true });
await writeFile('certs/global-bundle.pem', pem);
console.log(`Bundle guardado en certs/global-bundle.pem (${pem.length} bytes)`);
