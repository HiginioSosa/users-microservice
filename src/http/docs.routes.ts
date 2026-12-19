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
 * - `GET /docs/`: Swagger UI.
 * - `GET /docs`: redirige a `docs/` con una ruta relativa. La redirección de
 *   `serve-static` usa la ruta absoluta que ve Express y, detrás del prefijo de etapa de
 *   API Gateway (`/<stage>/docs`), mandaría al navegador a `/docs/`, que no existe.
 *
 * @param document - Documento OpenAPI generado.
 * @returns El router para montar en `/docs`.
 */
export function createDocsRouter(document: OpenApiDocument): Router {
  const router = Router();
  router.get('/openapi.json', (_req, res) => {
    res.json(document);
  });
  router.get('/', (req, res, next) => {
    const queryStart = req.originalUrl.indexOf('?');
    const pathname = queryStart === -1 ? req.originalUrl : req.originalUrl.slice(0, queryStart);
    if (pathname.endsWith('/')) {
      next();
      return;
    }
    const query = queryStart === -1 ? '' : req.originalUrl.slice(queryStart);
    res.redirect(301, `${pathname.slice(pathname.lastIndexOf('/') + 1)}/${query}`);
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
