/**
 * @file Casos de uso de autenticación: login, renovación y cierre de sesión.
 */
import { randomUUID } from 'node:crypto';
import type { PasswordHasher } from '../../shared/crypto/password-hasher.js';
import { UnauthorizedError } from '../../shared/errors.js';
import type { Logger } from '../../shared/logger.js';
import type { UserCodec } from '../users/user.codec.js';
import type { UserRepository } from '../users/user.repository.js';
import type { UserRecord } from '../users/user.types.js';
import type { RefreshTokenRecord, RefreshTokenRepository } from './refresh-token.repository.js';
import type { TokenService } from './token.service.js';

/**
 * Margen tras una rotación en el que volver a presentar el token anterior revoca sólo su
 * familia, no todas las sesiones del usuario.
 *
 * Dos pestañas que renuevan a la vez o un reintento de red presentan el mismo token con
 * milisegundos de diferencia; cerrar todas las sesiones del usuario sería desproporcionado.
 * Aun así no se deja pasar: si quien rotó primero fue un atacante, revocar la familia
 * invalida el refresh token que obtuvo. Pasado el margen, se cierran todas las sesiones.
 */
export const REFRESH_REUSE_GRACE_MS = 10_000;

/** Tokens que recibe el cliente al autenticarse o renovar. */
export interface AuthTokens {
  /** JWT de acceso para `Authorization: Bearer`. */
  accessToken: string;
  /** Siempre `Bearer`. */
  tokenType: 'Bearer';
  /** Vigencia del JWT de acceso, en segundos. */
  expiresIn: number;
  /** Refresh token de un solo uso. */
  refreshToken: string;
  /** Vigencia del refresh token, en segundos. */
  refreshExpiresIn: number;
}

/** Dependencias del servicio de autenticación. */
export interface AuthServiceDeps {
  /** Usuarios. */
  users: UserRepository;
  /** Índice ciego del email. */
  codec: UserCodec;
  /** Verificación de contraseñas. */
  hasher: PasswordHasher;
  /** Emisión de tokens. */
  tokens: TokenService;
  /** Refresh tokens persistidos. */
  refreshTokens: RefreshTokenRepository;
  /** Política de bloqueo por intentos fallidos. */
  lockout: { maxFailedLogins: number; lockoutMinutes: number };
  /** Logger para eventos de seguridad. */
  logger: Logger;
  /** Reloj; se sustituye en pruebas. */
  now?: () => Date;
}

/** Mensaje único de credenciales inválidas: no indica qué dato falló. */
const INVALID_CREDENTIALS = 'Email o contraseña incorrectos';

/**
 * Autentica usuarios y administra sus sesiones.
 *
 * El login responde lo mismo, y en un tiempo similar, cuando el email no existe, la
 * contraseña no coincide, la cuenta está inactiva o bloqueada: así no se puede averiguar
 * qué emails están registrados.
 */
export class AuthService {
  private readonly now: () => Date;

  /**
   * Crea el servicio.
   *
   * @param deps - Dependencias del servicio.
   */
  constructor(private readonly deps: AuthServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * Inicia sesión con email y contraseña.
   *
   * @param email - Email en cualquier capitalización.
   * @param password - Contraseña en claro.
   * @returns JWT de acceso y refresh token.
   * @throws {UnauthorizedError} Si las credenciales no son válidas o la cuenta no puede entrar.
   */
  async login(email: string, password: string): Promise<AuthTokens> {
    const { users, codec, hasher, logger, lockout } = this.deps;
    const user = await users.findByEmailHash(codec.emailHash(email));
    const now = this.now();

    if (!user) {
      await hasher.verifyDummy(password);
      logger.warn({ event: 'auth.login.failed', reason: 'unknown_email' }, 'Login rechazado');
      throw new UnauthorizedError(INVALID_CREDENTIALS, 'invalid_credentials');
    }

    const attempt = await users.reserveLoginAttempt(user.id, now);
    const lockUntil = new Date(now.getTime() + lockout.lockoutMinutes * 60_000);
    if (attempt === null || attempt > lockout.maxFailedLogins) {
      if (attempt !== null) await users.lockAccount(user.id, lockUntil);
      await hasher.verifyDummy(password);
      logger.warn({ event: 'auth.login.locked', userId: user.id }, 'Login sobre cuenta bloqueada');
      throw new UnauthorizedError(INVALID_CREDENTIALS, 'invalid_credentials');
    }

    if (!(await hasher.verify(password, user.passwordHash))) {
      const locked = attempt >= lockout.maxFailedLogins;
      if (locked) await users.lockAccount(user.id, lockUntil);
      logger.warn(
        { event: locked ? 'auth.account.locked' : 'auth.login.failed', userId: user.id },
        locked ? 'Cuenta bloqueada por intentos fallidos' : 'Login rechazado',
      );
      throw new UnauthorizedError(INVALID_CREDENTIALS, 'invalid_credentials');
    }
    await users.resetFailedLogins(user.id, now);
    if (user.estatus !== 'ACTIVO') {
      logger.warn({ event: 'auth.login.inactive', userId: user.id }, 'Login de usuario inactivo');
      throw new UnauthorizedError(INVALID_CREDENTIALS, 'invalid_credentials');
    }

    logger.info({ event: 'auth.login.succeeded', userId: user.id }, 'Login correcto');
    return this.issueTokens(user, randomUUID());
  }

  /**
   * Cambia un refresh token por un par de tokens nuevos (rotación).
   *
   * Cada refresh token sirve una sola vez. Si se presenta uno que ya se rotó, se asume que
   * hay una copia robada: dentro de {@link REFRESH_REUSE_GRACE_MS} se revoca su familia y,
   * pasado ese margen, todas las sesiones del usuario. Uno vencido, cerrado con logout o
   * revocado por el servidor sólo se rechaza.
   *
   * @param refreshToken - Refresh token recibido.
   * @returns Tokens nuevos.
   * @throws {UnauthorizedError} Si el token no existe, venció, ya se usó o el usuario no puede entrar.
   */
  async refresh(refreshToken: string): Promise<AuthTokens> {
    const { tokens, refreshTokens, users } = this.deps;
    const tokenHash = tokens.hashRefreshToken(refreshToken);
    const now = this.now();
    const consumed = await refreshTokens.consume(tokenHash, now, 'rotated');

    if (!consumed) {
      const existing = await refreshTokens.findByHash(tokenHash);
      if (existing) await this.handleReuse(existing, now, 'auth.refresh.reuse_detected');
      throw new UnauthorizedError('Refresh token inválido', 'invalid_refresh_token');
    }
    const user = await users.findById(consumed.userId);
    if (user?.estatus !== 'ACTIVO' || user.tokenVersion !== consumed.tokenVersion) {
      await refreshTokens.revokeFamily(consumed.familyId);
      throw new UnauthorizedError('Refresh token inválido', 'invalid_refresh_token');
    }
    return this.issueTokens(user, consumed.familyId);
  }

  /**
   * Cierra la sesión del refresh token o, con `allSessions`, todas las del usuario.
   *
   * Cerrar todas además incrementa `tokenVersion`, lo que invalida en el acto los JWT ya
   * emitidos. Un token que ya se rotó se trata como reutilización, igual que en
   * {@link AuthService.refresh}: se cierran todas las sesiones del usuario. Un token
   * desconocido no produce error: el resultado para el cliente es el mismo.
   *
   * @param refreshToken - Refresh token de la sesión.
   * @param allSessions - Si es `true`, cierra todas las sesiones del usuario.
   * @returns Una promesa que se cumple al cerrar la sesión.
   */
  async logout(refreshToken: string, allSessions = false): Promise<void> {
    const { tokens, refreshTokens, users, logger } = this.deps;
    const now = this.now();
    const tokenHash = tokens.hashRefreshToken(refreshToken);
    const consumed = await refreshTokens.consume(tokenHash, now, 'logout');

    if (!consumed) {
      const existing = await refreshTokens.findByHash(tokenHash);
      if (existing) await this.handleReuse(existing, now, 'auth.logout.reuse_detected');
      return;
    }

    if (allSessions) {
      await refreshTokens.revokeAllForUser(consumed.userId);
      await users.update(consumed.userId, { set: { updatedAt: now }, bumpTokenVersion: true });
    } else {
      await refreshTokens.revokeFamily(consumed.familyId);
    }
    logger.info({ event: 'auth.logout', userId: consumed.userId, allSessions }, 'Sesión cerrada');
  }

  /**
   * Responde a un refresh token que ya no se puede consumir.
   *
   * Sólo un token **rotado** que reaparece indica una copia robada: dentro del margen de
   * gracia se revoca su familia y, pasado el margen, todas las sesiones del usuario. Un
   * token vencido, cerrado con logout o revocado por el servidor no tiene más efecto.
   *
   * @param record - Token presentado.
   * @param now - Momento de la petición.
   * @param event - Evento de seguridad que se registra.
   * @returns Una promesa que se cumple al aplicar la revocación que corresponda.
   */
  private async handleReuse(record: RefreshTokenRecord, now: Date, event: string): Promise<void> {
    if (record.revokedReason !== 'rotated' || record.revokedAt === null) return;
    if (now.getTime() - record.revokedAt.getTime() <= REFRESH_REUSE_GRACE_MS) {
      await this.deps.refreshTokens.revokeFamily(record.familyId);
      this.deps.logger.warn(
        { event, userId: record.userId, scope: 'family' },
        'Reutilización inmediata de refresh token: se revoca su familia',
      );
      return;
    }
    await this.revokeCompromisedUser(record.userId, event);
  }

  /**
   * Cierra todas las sesiones de un usuario cuyo refresh token se reutilizó.
   *
   * Un token ya usado que vuelve a aparecer indica que alguien más lo tiene. No se sabe
   * cuál de las dos copias es la legítima, así que se revocan todos sus refresh tokens y se
   * incrementa `tokenVersion`: el JWT que haya recibido el atacante deja de servir en el
   * acto, y también cualquier refresh token emitido en paralelo a esta revocación, porque
   * nace con la versión anterior. El usuario vuelve a iniciar sesión con su contraseña.
   *
   * @param userId - Dueño del token reutilizado.
   * @param event - Evento de seguridad que se registra.
   * @returns Una promesa que se cumple al revocar.
   */
  private async revokeCompromisedUser(userId: string, event: string): Promise<void> {
    const { refreshTokens, users, logger } = this.deps;
    await refreshTokens.revokeAllForUser(userId);
    await users.update(userId, { set: { updatedAt: this.now() }, bumpTokenVersion: true });
    logger.warn({ event, userId }, 'Reutilización de refresh token: se cierran todas las sesiones');
  }

  /**
   * Emite el JWT de acceso y un refresh token nuevo de la familia indicada.
   *
   * @param user - Usuario autenticado.
   * @param familyId - Familia del refresh token.
   * @returns Los tokens para el cliente.
   */
  private async issueTokens(user: UserRecord, familyId: string): Promise<AuthTokens> {
    const { tokens, refreshTokens } = this.deps;
    const access = await tokens.issueAccessToken(user);
    const refresh = tokens.generateRefreshToken();
    const now = this.now();
    await refreshTokens.insert({
      tokenHash: refresh.hash,
      userId: user.id,
      familyId,
      tokenVersion: user.tokenVersion,
      createdAt: now,
      expiresAt: new Date(now.getTime() + tokens.refreshTtlSeconds * 1_000),
      revokedAt: null,
    });
    return {
      accessToken: access.token,
      tokenType: 'Bearer',
      expiresIn: access.expiresIn,
      refreshToken: refresh.token,
      refreshExpiresIn: tokens.refreshTtlSeconds,
    };
  }
}
