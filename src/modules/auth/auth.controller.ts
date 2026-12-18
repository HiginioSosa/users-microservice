/**
 * @file Controlador HTTP de autenticación.
 */
import type { Request, Response } from 'express';
import { validated } from '../../http/middlewares/validate.js';
import { UnauthorizedError } from '../../shared/errors.js';
import type { UserService } from '../users/user.service.js';
import { loginBody, logoutBody, refreshBody } from './auth.schemas.js';
import type { AuthService } from './auth.service.js';

/** Manejadores de las rutas `/auth`. */
export class AuthController {
  /**
   * Crea el controlador.
   *
   * @param auth - Servicio de autenticación.
   * @param users - Servicio de usuarios, para `GET /auth/me`.
   */
  constructor(
    private readonly auth: AuthService,
    private readonly users: UserService,
  ) {}

  /**
   * `POST /auth/login`: devuelve el JWT de acceso y el refresh token.
   *
   * @param req - Petición con las credenciales validadas.
   * @param res - Respuesta.
   * @returns Una promesa que se cumple al responder.
   */
  login = async (req: Request, res: Response): Promise<void> => {
    const { email, password } = validated(req, 'body', loginBody);
    res.json(await this.auth.login(email, password));
  };

  /**
   * `POST /auth/refresh`: rota el refresh token.
   *
   * @param req - Petición con el refresh token validado.
   * @param res - Respuesta.
   * @returns Una promesa que se cumple al responder.
   */
  refresh = async (req: Request, res: Response): Promise<void> => {
    const { refreshToken } = validated(req, 'body', refreshBody);
    res.json(await this.auth.refresh(refreshToken));
  };

  /**
   * `POST /auth/logout`: revoca la sesión (o todas); responde 204.
   *
   * @param req - Petición con el refresh token validado.
   * @param res - Respuesta.
   * @returns Una promesa que se cumple al responder.
   */
  logout = async (req: Request, res: Response): Promise<void> => {
    const { refreshToken, allSessions } = validated(req, 'body', logoutBody);
    await this.auth.logout(refreshToken, allSessions);
    res.status(204).end();
  };

  /**
   * `GET /auth/me`: devuelve el usuario autenticado.
   *
   * @param req - Petición autenticada.
   * @param res - Respuesta.
   * @returns Una promesa que se cumple al responder.
   * @throws {UnauthorizedError} Si la ruta no montó la autenticación.
   */
  me = async (req: Request, res: Response): Promise<void> => {
    if (!req.auth) throw new UnauthorizedError();
    res.json(await this.users.getById(req.auth, req.auth.id));
  };
}
