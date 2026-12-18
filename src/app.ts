/**
 * @file Construcción de la aplicación Express.
 *
 * La app es la misma en local y en Lambda: sólo cambia quién la invoca (`server.ts` o
 * `lambda/api.ts`). Recibe sus dependencias ya construidas, así que las pruebas pueden
 * levantarla con una base en memoria.
 */
import express, { type Express } from 'express';
import type { AppConfig } from './config/env.js';
import { createDocsRouter } from './http/docs.routes.js';
import { createHealthRouter } from './http/health.routes.js';
import { correlationId } from './http/middlewares/correlation-id.js';
import { errorHandler, notFoundHandler } from './http/middlewares/error-handler.js';
import { requestLogger } from './http/middlewares/request-logger.js';
import {
  corsPolicy,
  noStore,
  rateLimiter,
  requireJson,
  securityHeaders,
} from './http/middlewares/security.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { authenticate } from './modules/auth/auth.middleware.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import type { AuthService } from './modules/auth/auth.service.js';
import type { TokenService } from './modules/auth/token.service.js';
import { UserController } from './modules/users/user.controller.js';
import type { UserRepository } from './modules/users/user.repository.js';
import { createUserRouter } from './modules/users/user.routes.js';
import type { UserService } from './modules/users/user.service.js';
import { buildOpenApiDocument } from './openapi/document.js';
import type { Logger } from './shared/logger.js';

/** Dependencias que necesita la aplicación HTTP. */
export interface AppDependencies {
  /** Configuración validada. */
  config: AppConfig;
  /** Logger del servicio. */
  logger: Logger;
  /** Casos de uso de usuarios. */
  userService: UserService;
  /** Casos de uso de autenticación. */
  authService: AuthService;
  /** Verificación de JWT. */
  tokenService: TokenService;
  /** Lectura del usuario autenticado en cada petición. */
  userRepository: UserRepository;
  /** Comprueba que la base de datos responde. */
  isReady: () => Promise<boolean>;
}

/**
 * Crea la aplicación Express con todos sus middlewares y rutas.
 *
 * Orden de la cadena: correlation id → log de acceso → cabeceras de seguridad → CORS →
 * `/health` (pública y sin límite, para los sondeos) → límite global → `/docs` (pública)
 * → `Cache-Control: no-store` → JSON obligatorio → parser con tamaño máximo → `/auth` y
 * `/users` → 404 → errores.
 *
 * @param deps - Dependencias ya construidas.
 * @returns La aplicación lista para escuchar o envolver en Lambda.
 */
export function createApp(deps: AppDependencies): Express {
  const { config, logger } = deps;
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', config.security.trustProxy);
  app.set('query parser', 'simple');
  app.set('strict routing', false);

  app.use(correlationId());
  app.use(requestLogger(logger));
  app.use(securityHeaders());
  const cors = corsPolicy(config.security.corsOrigins);
  if (cors) app.use(cors);

  app.use(
    '/health',
    createHealthRouter({ service: config.serviceName, version: config.version }, deps.isReady),
  );
  app.use(rateLimiter(config, config.security.rateLimitMax));
  if (config.docs.enabled) {
    app.use('/docs', createDocsRouter(buildOpenApiDocument(config)));
  }

  app.use(noStore());
  app.use(requireJson());
  app.use(express.json({ limit: config.security.bodyLimit, strict: true }));

  const auth = authenticate({ tokens: deps.tokenService, users: deps.userRepository });
  app.use(
    '/auth',
    createAuthRouter(
      new AuthController(deps.authService, deps.userService),
      auth,
      rateLimiter(config, config.security.authRateLimitMax),
    ),
  );
  app.use('/users', createUserRouter(new UserController(deps.userService), auth));

  app.use(notFoundHandler());
  app.use(errorHandler(logger));
  return app;
}
