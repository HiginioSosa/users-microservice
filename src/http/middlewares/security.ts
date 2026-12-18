/**
 * @file Middlewares de endurecimiento HTTP: cabeceras, CORS, límites y tipo de contenido.
 */
import type { RequestHandler } from 'express';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { AppConfig } from '../../config/env.js';
import { AppError, TooManyRequestsError } from '../../shared/errors.js';

/**
 * Cabeceras de seguridad con helmet.
 *
 * La CSP es restrictiva (`default-src 'self'`, sin `iframe`); permite estilos en línea y
 * imágenes `data:` porque Swagger UI los necesita para pintarse.
 *
 * @returns El middleware de Express.
 */
export function securityHeaders(): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    hsts: { maxAge: 31_536_000, includeSubDomains: true },
    referrerPolicy: { policy: 'no-referrer' },
  });
}

/**
 * Impide que navegadores o proxies guarden respuestas con datos personales.
 *
 * @returns El middleware de Express.
 */
export function noStore(): RequestHandler {
  return (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };
}

/**
 * CORS con lista explícita de orígenes. Sin orígenes configurados no se monta, y el
 * navegador bloquea toda llamada de otro origen.
 *
 * @param origins - Orígenes permitidos.
 * @returns El middleware de CORS, o `undefined` si no hay orígenes.
 */
export function corsPolicy(origins: string[]): RequestHandler | undefined {
  if (origins.length === 0) return undefined;
  return cors({
    origin: origins,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Correlation-Id'],
    exposedHeaders: ['X-Correlation-Id', 'RateLimit', 'RateLimit-Policy', 'Retry-After'],
    maxAge: 600,
  });
}

/**
 * Limitador de peticiones por IP.
 *
 * La memoria es por instancia; en Lambda cada contenedor cuenta por separado, así que el
 * límite global real lo pone el throttling de API Gateway y éste es una segunda barrera.
 *
 * Las validaciones de diagnóstico de `express-rate-limit` (p. ej. `trust proxy` mal
 * configurado) escriben en consola con traza; se mantienen fuera de producción, donde sí
 * ayudan a detectar el error, y se apagan en producción para no volcar trazas al log.
 *
 * @param config - Ambiente y política de límites.
 * @param limit - Peticiones permitidas en la ventana.
 * @returns El middleware de Express; al exceder, responde 429 en formato `problem+json`.
 */
export function rateLimiter(
  config: Pick<AppConfig, 'nodeEnv' | 'security'>,
  limit: number,
): RequestHandler {
  return rateLimit({
    windowMs: config.security.rateLimitWindowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    validate: config.nodeEnv !== 'production',
    handler: (_req, _res, next) => {
      next(new TooManyRequestsError());
    },
  });
}

/**
 * Exige `Content-Type: application/json` en las peticiones que traen cuerpo.
 *
 * @returns El middleware de Express; responde 415 si el tipo es otro.
 */
export function requireJson(): RequestHandler {
  return (req, _res, next) => {
    const hasBody =
      req.headers['transfer-encoding'] !== undefined ||
      Number(req.headers['content-length'] ?? 0) > 0;
    if (hasBody && ['POST', 'PUT', 'PATCH'].includes(req.method) && !req.is('application/json')) {
      next(
        new AppError(
          415,
          'unsupported_media_type',
          'El cuerpo debe enviarse como application/json',
        ),
      );
      return;
    }
    next();
  };
}
