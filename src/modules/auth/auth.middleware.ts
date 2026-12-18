/**
 * @file Middlewares de autenticación (401) y autorización (403).
 */
import type { RequestHandler } from 'express';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors.js';
import type { UserRepository } from '../users/user.repository.js';
import type { Rol } from '../users/user.types.js';
import type { TokenService } from './token.service.js';

/**
 * Cabecera `Authorization: Bearer <jwt>` con un token de forma razonable. El nombre del
 * esquema no distingue mayúsculas (RFC 7235 §2.1).
 */
const BEARER = /^Bearer +([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i;

/**
 * Exige un JWT de acceso válido y vigente.
 *
 * Además de firma, emisor, audiencia y expiración, carga al usuario en cada petición:
 * rechaza el token si el usuario ya no existe, está inactivo o su `tokenVersion` cambió
 * (logout global, cambio de contraseña, rol o estatus). El rol que se usa para autorizar
 * es el vigente en la base, no el que quedó escrito en el token.
 *
 * @param deps - Servicio de tokens y repositorio de usuarios.
 * @param deps.tokens - Verificación del JWT.
 * @param deps.users - Lectura del usuario autenticado.
 * @returns El middleware; deja el actor en `req.auth`.
 */
export function authenticate(deps: {
  tokens: TokenService;
  users: UserRepository;
}): RequestHandler {
  return async (req, _res, next) => {
    const header = req.get('authorization');
    if (!header) throw new UnauthorizedError('Falta el token de acceso', 'missing_token');
    const match = BEARER.exec(header);
    if (!match?.[1]) throw new UnauthorizedError('Formato de token inválido', 'invalid_token');

    const claims = await deps.tokens.verifyAccessToken(match[1]);
    const user = await deps.users.findById(claims.sub);
    if (user?.estatus !== 'ACTIVO' || user.tokenVersion !== claims.ver) {
      throw new UnauthorizedError('La sesión ya no es válida', 'token_revoked');
    }
    req.auth = { id: user.id, rol: user.rol };
    next();
  };
}

/**
 * Exige que el usuario autenticado tenga alguno de los roles indicados.
 *
 * @param roles - Roles permitidos.
 * @returns El middleware; responde 403 si el rol no está permitido.
 */
export function authorize(...roles: Rol[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) throw new UnauthorizedError();
    if (!roles.includes(req.auth.rol)) throw new ForbiddenError();
    next();
  };
}

/**
 * Exige que el usuario autenticado sea ADMIN o el dueño del recurso `:param`.
 *
 * @param param - Nombre del parámetro de ruta con el id del usuario.
 * @returns El middleware; responde 403 si no se cumple.
 */
export function authorizeSelfOrAdmin(param = 'id'): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) throw new UnauthorizedError();
    // El id del token está en minúsculas; el de la ruta puede venir en cualquier forma.
    const target = req.params[param];
    if (
      req.auth.rol !== 'ADMIN' &&
      (typeof target !== 'string' || req.auth.id !== target.toLowerCase())
    ) {
      throw new ForbiddenError('Sólo puedes acceder a tu propio usuario');
    }
    next();
  };
}
