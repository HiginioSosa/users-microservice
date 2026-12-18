/**
 * @file Escribe el documento OpenAPI en `dist/openapi.json` (para importarlo en Postman o
 * publicarlo en un portal de APIs).
 *
 * Uso: `npm run openapi:export`
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { buildOpenApiDocument } from '../src/openapi/document.js';

const document = buildOpenApiDocument({
  serviceName: 'users-microservice',
  version: process.env.SERVICE_VERSION ?? '1.0.0',
  stage: process.env.STAGE ?? 'local',
});
await mkdir('dist', { recursive: true });
await writeFile('dist/openapi.json', `${JSON.stringify(document, null, 2)}\n`);
console.log('OpenAPI escrito en dist/openapi.json');
