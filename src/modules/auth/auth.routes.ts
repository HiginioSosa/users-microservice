/**
 * @file Rutas `/auth`.
 */
import { Router, type RequestHandler } from 'express';
import { validate } from '../../http/middlewares/validate.js';
import type { AuthController } from './auth.controller.js';
import { loginBody, logoutBody, refreshBody } from './auth.schemas.js';

/**
 * Crea el router de autenticación.
 *
 * @param controller - Controlador de autenticación.
 * @param authenticate - Middleware de autenticación, para `GET /auth/me`.
 * @param authLimiter - Limitador estricto contra fuerza bruta en login y refresh.
 * @returns El router para montar en `/auth`.
 */
export function createAuthRouter(
  controller: AuthController,
  authenticate: RequestHandler,
  authLimiter: RequestHandler,
): Router {
  const router = Router();
  router.post('/login', authLimiter, validate({ body: loginBody }), controller.login);
  router.post('/refresh', authLimiter, validate({ body: refreshBody }), controller.refresh);
  router.post('/logout', authLimiter, validate({ body: logoutBody }), controller.logout);
  router.get('/me', authenticate, controller.me);
  return router;
}
