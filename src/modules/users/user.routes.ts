/**
 * @file Rutas `/users`.
 */
import { Router, type RequestHandler } from 'express';
import { validate } from '../../http/middlewares/validate.js';
import { authorize, authorizeSelfOrAdmin } from '../auth/auth.middleware.js';
import type { UserController } from './user.controller.js';
import { createUserBody, listUsersQuery, updateUserBody, userIdParams } from './user.schemas.js';

/**
 * Crea el router de usuarios.
 *
 * El orden de cada ruta es fijo: autenticación (401) → autorización (403) → validación
 * (400) → controlador. Así un anónimo nunca recibe detalles de validación de los datos;
 * antes de este router la app sólo comprueba que el cuerpo sea JSON bien formado
 * (400 `invalid_json` o 415), sin revelar nada del modelo.
 *
 * @param controller - Controlador de usuarios.
 * @param authenticate - Middleware de autenticación ya configurado.
 * @returns El router para montar en `/users`.
 */
export function createUserRouter(controller: UserController, authenticate: RequestHandler): Router {
  const router = Router();
  router.use(authenticate);

  router.post('/', authorize('ADMIN'), validate({ body: createUserBody }), controller.create);
  router.get('/', authorize('ADMIN'), validate({ query: listUsersQuery }), controller.list);
  router.get(
    '/:id',
    authorizeSelfOrAdmin(),
    validate({ params: userIdParams }),
    controller.getById,
  );
  router.patch(
    '/:id',
    authorizeSelfOrAdmin(),
    validate({ params: userIdParams, body: updateUserBody }),
    controller.update,
  );
  router.delete('/:id', authorize('ADMIN'), validate({ params: userIdParams }), controller.remove);

  return router;
}
