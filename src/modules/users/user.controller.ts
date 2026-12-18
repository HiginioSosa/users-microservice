/**
 * @file Controlador HTTP de usuarios: traduce peticiones de Express a llamadas al servicio.
 *
 * No contiene reglas de negocio; sólo lee la entrada ya validada, invoca al servicio y
 * elige el código de estado de la respuesta.
 */
import type { Request, Response } from 'express';
import { validated } from '../../http/middlewares/validate.js';
import { UnauthorizedError } from '../../shared/errors.js';
import type { UserService } from './user.service.js';
import { createUserBody, listUsersQuery, updateUserBody, userIdParams } from './user.schemas.js';
import type { Actor } from './user.types.js';

/**
 * Devuelve el actor autenticado de la petición.
 *
 * @param req - Petición que pasó por `authenticate()`.
 * @returns El usuario autenticado.
 * @throws {UnauthorizedError} Si la ruta no montó la autenticación.
 */
function actorOf(req: Request): Actor {
  if (!req.auth) throw new UnauthorizedError();
  return req.auth;
}

/** Manejadores de las rutas `/users`. */
export class UserController {
  /**
   * Crea el controlador.
   *
   * @param service - Servicio de usuarios.
   */
  constructor(private readonly service: UserService) {}

  /**
   * `POST /users`: alta de usuario; responde 201 con el usuario y su `Location`.
   *
   * @param req - Petición con el cuerpo validado.
   * @param res - Respuesta.
   * @returns Una promesa que se cumple al responder.
   */
  create = async (req: Request, res: Response): Promise<void> => {
    const user = await this.service.create(validated(req, 'body', createUserBody));
    res.status(201).location(`/users/${user.id}`).json(user);
  };

  /**
   * `GET /users/:id`: consulta de un usuario con sus datos descifrados.
   *
   * @param req - Petición con el id validado.
   * @param res - Respuesta.
   * @returns Una promesa que se cumple al responder.
   */
  getById = async (req: Request, res: Response): Promise<void> => {
    const { id } = validated(req, 'params', userIdParams);
    res.json(await this.service.getById(actorOf(req), id));
  };

  /**
   * `GET /users`: listado paginado con filtro opcional por estatus.
   *
   * @param req - Petición con la query validada.
   * @param res - Respuesta.
   * @returns Una promesa que se cumple al responder.
   */
  list = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.service.list(validated(req, 'query', listUsersQuery)));
  };

  /**
   * `PATCH /users/:id`: actualización parcial.
   *
   * @param req - Petición con id y cuerpo validados.
   * @param res - Respuesta.
   * @returns Una promesa que se cumple al responder.
   */
  update = async (req: Request, res: Response): Promise<void> => {
    const { id } = validated(req, 'params', userIdParams);
    const input = validated(req, 'body', updateUserBody);
    res.json(await this.service.update(actorOf(req), id, input));
  };

  /**
   * `DELETE /users/:id`: baja lógica; responde 204 sin cuerpo.
   *
   * @param req - Petición con el id validado.
   * @param res - Respuesta.
   * @returns Una promesa que se cumple al responder.
   */
  remove = async (req: Request, res: Response): Promise<void> => {
    const { id } = validated(req, 'params', userIdParams);
    await this.service.remove(actorOf(req), id);
    res.status(204).end();
  };
}
