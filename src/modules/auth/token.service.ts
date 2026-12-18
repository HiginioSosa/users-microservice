/**
 * @file Emisión y verificación de tokens: JWT de acceso y refresh tokens opacos.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { errors, jwtVerify, SignJWT } from 'jose';
import type { AppConfig } from '../../config/env.js';
import { UnauthorizedError } from '../../shared/errors.js';
import { z } from '../../shared/zod.js';
import { ROLES, type Rol } from '../users/user.types.js';

/** Único algoritmo aceptado. Fijarlo impide ataques de `alg: none` o de cambio de algoritmo. */
const ALGORITHM = 'HS256';

/** Claims propios del JWT de acceso. */
export interface AccessTokenClaims {
  /** Id del usuario. */
  sub: string;
  /** Rol con el que se emitió; el middleware usa el rol vigente en la base. */
  rol: Rol;
  /** Versión de sesión del usuario al emitir el token. */
  ver: number;
  /** Identificador único del token. */
  jti: string;
}

/** Valida la forma de los claims después de verificar la firma. */
const claimsSchema = z.object({
  sub: z.string().regex(/^[a-f\d]{24}$/i),
  rol: z.enum(ROLES),
  ver: z.number().int().min(0),
  jti: z.string().min(1),
});

/** Refresh token recién generado. */
export interface GeneratedRefreshToken {
  /** Valor que se entrega al cliente (256 bits aleatorios en base64url). */
  token: string;
  /** SHA-256 del token: lo único que se guarda en la base. */
  hash: string;
}

/**
 * Emite y verifica tokens.
 *
 * El JWT de acceso dura poco (15 minutos por defecto) y lleva `iss`, `aud`, `sub`, `rol`,
 * `ver` y `jti`. El refresh token es un valor aleatorio sin significado; guardar sólo su
 * hash hace que una copia de la base no sirva para iniciar sesión.
 */
export class TokenService {
  /**
   * Crea el servicio.
   *
   * @param config - Secreto, emisor, audiencia y vigencias.
   */
  constructor(private readonly config: AppConfig['jwt']) {}

  /**
   * Emite un JWT de acceso para un usuario.
   *
   * @param user - Datos del usuario que se incluyen en el token.
   * @param user.id - Id del usuario (`sub`).
   * @param user.rol - Rol actual (`rol`).
   * @param user.tokenVersion - Versión de sesión actual (`ver`).
   * @returns El token firmado y su vigencia en segundos.
   */
  async issueAccessToken(user: {
    id: string;
    rol: Rol;
    tokenVersion: number;
  }): Promise<{ token: string; expiresIn: number }> {
    const token = await new SignJWT({ rol: user.rol, ver: user.tokenVersion })
      .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
      .setSubject(user.id)
      .setIssuer(this.config.issuer)
      .setAudience(this.config.audience)
      .setIssuedAt()
      .setExpirationTime(`${this.config.accessTtlSeconds}s`)
      .setJti(randomUUID())
      .sign(this.config.secret);
    return { token, expiresIn: this.config.accessTtlSeconds };
  }

  /**
   * Verifica firma, algoritmo, emisor, audiencia y expiración de un JWT de acceso.
   *
   * @param token - JWT recibido en `Authorization: Bearer`.
   * @returns Los claims del token.
   * @throws {UnauthorizedError} Con código `token_expired` si venció, o `invalid_token` en cualquier otro caso.
   */
  async verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    try {
      const { payload } = await jwtVerify(token, this.config.secret, {
        algorithms: [ALGORITHM],
        issuer: this.config.issuer,
        audience: this.config.audience,
        requiredClaims: ['sub', 'exp', 'iat', 'jti'],
        clockTolerance: 5,
      });
      const claims = claimsSchema.safeParse(payload);
      if (!claims.success) throw new UnauthorizedError('Token inválido', 'invalid_token');
      return claims.data;
    } catch (error) {
      if (error instanceof errors.JWTExpired) {
        throw new UnauthorizedError('El token expiró', 'token_expired');
      }
      throw new UnauthorizedError('Token inválido', 'invalid_token');
    }
  }

  /**
   * Genera un refresh token nuevo.
   *
   * @returns El token para el cliente y el hash que se persiste.
   */
  generateRefreshToken(): GeneratedRefreshToken {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: this.hashRefreshToken(token) };
  }

  /**
   * Calcula el hash con el que se busca un refresh token.
   *
   * SHA-256 basta: el token tiene 256 bits aleatorios, así que no hay diccionario que probar
   * y no hace falta un hash lento como bcrypt.
   *
   * @param token - Refresh token en claro.
   * @returns Su SHA-256 en base64url.
   */
  hashRefreshToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('base64url');
  }

  /**
   * Vigencia de los refresh tokens.
   *
   * @returns Segundos de vigencia.
   */
  get refreshTtlSeconds(): number {
    return this.config.refreshTtlSeconds;
  }
}
