/**
 * @file Swagger UI y documento OpenAPI en JSON.
 */
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import type { OpenApiDocument } from '../openapi/document.js';

/**
 * Crea el router de documentación.
 *
 * - `GET /docs/openapi.json`: el documento OpenAPI 3.1 (importable en Postman).
 * - `GET /docs`: Swagger UI.
 *
 * @param document - Documento OpenAPI generado.
 * @returns El router para montar en `/docs`.
 */
export function createDocsRouter(document: OpenApiDocument): Router {
  const router = Router();
  router.get('/openapi.json', (_req, res) => {
    res.json(document);
  });
  router.use(
    '/',
    swaggerUi.serve,
    swaggerUi.setup(document, {
      customSiteTitle: 'Users Microservice · API',
      swaggerOptions: {
        persistAuthorization: false,
        displayRequestDuration: true,
        validatorUrl: null,
      },
    }),
  );
  return router;
}
