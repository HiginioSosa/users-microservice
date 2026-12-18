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
import type { RefreshTokenRepository } from './refresh-token.repository.js';
import type { TokenService } from './token.service.js';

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
   * Cada refresh token sirve una sola vez. Si se presenta uno ya usado, se asume que fue
   * robado: se revoca toda su familia y el usuario debe iniciar sesión de nuevo.
   *
   * @param refreshToken - Refresh token recibido.
   * @returns Tokens nuevos.
   * @throws {UnauthorizedError} Si el token no existe, venció, ya se usó o el usuario no puede entrar.
   */
  async refresh(refreshToken: string): Promise<AuthTokens> {
    const { tokens, refreshTokens, users, logger } = this.deps;
    const tokenHash = tokens.hashRefreshToken(refreshToken);
    const now = this.now();
    const consumed = await refreshTokens.consume(tokenHash, now);

    if (!consumed) {
      const existing = await refreshTokens.findByHash(tokenHash);
      if (existing) {
        await refreshTokens.revokeFamily(existing.familyId);
        logger.warn(
          { event: 'auth.refresh.reuse_detected', userId: existing.userId },
          'Reutilización de refresh token: se revoca la familia',
        );
      }
      throw new UnauthorizedError('Refresh token inválido', 'invalid_refresh_token');
    }
    if (consumed.expiresAt <= now) {
      throw new UnauthorizedError('Refresh token expirado', 'invalid_refresh_token');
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
   * Sólo un token vigente cierra sesiones. Uno ya usado se trata como reutilización: se
   * revoca su familia y no se permite el cierre global, para que un token robado y ya
   * rotado no sirva para expulsar al usuario de todos sus dispositivos. Cerrar todas
   * además incrementa `tokenVersion`, lo que invalida en el acto los JWT ya emitidos. Un
   * token desconocido no produce error: el resultado para el cliente es el mismo.
   *
   * @param refreshToken - Refresh token de la sesión.
   * @param allSessions - Si es `true`, cierra todas las sesiones del usuario.
   * @returns Una promesa que se cumple al cerrar la sesión.
   */
  async logout(refreshToken: string, allSessions = false): Promise<void> {
    const { tokens, refreshTokens, users, logger } = this.deps;
    const now = this.now();
    const tokenHash = tokens.hashRefreshToken(refreshToken);
    const consumed = await refreshTokens.consume(tokenHash, now);

    if (!consumed) {
      const existing = await refreshTokens.findByHash(tokenHash);
      if (existing) {
        await refreshTokens.revokeFamily(existing.familyId);
        logger.warn(
          { event: 'auth.logout.reuse_detected', userId: existing.userId },
          'Logout con refresh token ya usado: se revoca la familia',
        );
      }
      return;
    }
    if (consumed.expiresAt <= now) return;

    if (allSessions) {
      await refreshTokens.revokeAllForUser(consumed.userId);
      await users.update(consumed.userId, { set: { updatedAt: now }, bumpTokenVersion: true });
    } else {
      await refreshTokens.revokeFamily(consumed.familyId);
    }
    logger.info({ event: 'auth.logout', userId: consumed.userId, allSessions }, 'Sesión cerrada');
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
