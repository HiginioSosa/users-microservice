import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService, REFRESH_REUSE_GRACE_MS } from '../../../src/modules/auth/auth.service.js';
import { TokenService } from '../../../src/modules/auth/token.service.js';
import type { PublicUser } from '../../../src/modules/users/user.types.js';
import { InMemoryRefreshTokenRepository } from '../../helpers/in-memory-refresh-token-repository.js';
import { buildUserService } from '../../helpers/user-service.js';

const PASSWORD = 'S3guraYLarga!';

describe('AuthService', () => {
  let deps: ReturnType<typeof buildUserService>;
  let auth: AuthService;
  let tokens: TokenService;
  let refreshTokens: InMemoryRefreshTokenRepository;
  let user: PublicUser;
  let now: Date;

  beforeEach(async () => {
    deps = buildUserService();
    now = new Date('2026-06-01T12:00:00.000Z');
    tokens = new TokenService({
      secret: new TextEncoder().encode('z'.repeat(48)),
      issuer: 'iss',
      audience: 'aud',
      accessTtlSeconds: 900,
      refreshTtlSeconds: 3_600,
    });
    refreshTokens = new InMemoryRefreshTokenRepository();
    auth = new AuthService({
      users: deps.repository,
      codec: deps.codec,
      hasher: deps.hasher,
      tokens,
      refreshTokens,
      lockout: { maxFailedLogins: 3, lockoutMinutes: 15 },
      logger: deps.logger,
      now: () => now,
    });
    user = await deps.service.create({
      nombre: 'Ana',
      email: 'ana@example.com',
      password: PASSWORD,
      rol: 'USER',
      estatus: 'ACTIVO',
    });
  });

  describe('login', () => {
    it('devuelve un JWT de acceso válido y un refresh token, sin importar mayúsculas', async () => {
      const result = await auth.login('ANA@Example.com', PASSWORD);

      expect(result).toMatchObject({
        tokenType: 'Bearer',
        expiresIn: 900,
        refreshExpiresIn: 3_600,
      });
      await expect(tokens.verifyAccessToken(result.accessToken)).resolves.toMatchObject({
        sub: user.id,
        rol: 'USER',
      });
      expect(refreshTokens.records).toHaveLength(1);
      expect(refreshTokens.records[0]!.tokenHash).not.toBe(result.refreshToken);
    });

    it('responde el mismo 401 para email inexistente y contraseña incorrecta', async () => {
      const unknown = await auth.login('nadie@example.com', PASSWORD).catch((e: unknown) => e);
      const wrong = await auth.login('ana@example.com', 'incorrecta').catch((e: unknown) => e);

      for (const error of [unknown, wrong]) {
        expect(error).toMatchObject({
          status: 401,
          code: 'invalid_credentials',
          message: 'Email o contraseña incorrectos',
        });
      }
    });

    it('bloquea la cuenta tras el máximo de intentos y la libera al vencer el bloqueo', async () => {
      for (let i = 0; i < 3; i += 1) {
        await expect(auth.login('ana@example.com', 'mala')).rejects.toMatchObject({ status: 401 });
      }

      await expect(auth.login('ana@example.com', PASSWORD)).rejects.toMatchObject({ status: 401 });

      now = new Date(now.getTime() + 16 * 60_000);
      await expect(auth.login('ana@example.com', PASSWORD)).resolves.toHaveProperty('accessToken');
      expect(deps.repository.records.get(user.id)).toMatchObject({
        failedLoginAttempts: 0,
        lockUntil: null,
      });
    });

    it('no permite superar el máximo con intentos simultáneos', async () => {
      const verify = vi.spyOn(deps.hasher, 'verify');

      const results = await Promise.allSettled(
        Array.from({ length: 10 }, () => auth.login('ana@example.com', 'mala')),
      );

      expect(results.every((r) => r.status === 'rejected')).toBe(true);
      expect(verify).toHaveBeenCalledTimes(3);
      await expect(auth.login('ana@example.com', PASSWORD)).rejects.toMatchObject({ status: 401 });
    });

    it('rechaza a un usuario inactivo con el mismo mensaje genérico', async () => {
      await deps.repository.update(user.id, { set: { estatus: 'INACTIVO' } });

      await expect(auth.login('ana@example.com', PASSWORD)).rejects.toMatchObject({
        status: 401,
        code: 'invalid_credentials',
      });
    });
  });

  describe('refresh', () => {
    it('rota el refresh token: el anterior deja de servir', async () => {
      const first = await auth.login('ana@example.com', PASSWORD);

      const second = await auth.refresh(first.refreshToken);

      expect(second.refreshToken).not.toBe(first.refreshToken);
      await expect(auth.refresh(second.refreshToken)).resolves.toHaveProperty('accessToken');
    });

    it('al reutilizar un token ya usado revoca toda la familia', async () => {
      const first = await auth.login('ana@example.com', PASSWORD);
      const second = await auth.refresh(first.refreshToken);
      now = new Date(now.getTime() + REFRESH_REUSE_GRACE_MS + 1_000);

      await expect(auth.refresh(first.refreshToken)).rejects.toMatchObject({
        code: 'invalid_refresh_token',
      });
      await expect(auth.refresh(second.refreshToken)).rejects.toMatchObject({ status: 401 });
    });

    it('al detectar la reutilización invalida los JWT y todas las sesiones del usuario', async () => {
      const first = await auth.login('ana@example.com', PASSWORD);
      await auth.refresh(first.refreshToken);
      const otherDevice = await auth.login('ana@example.com', PASSWORD);
      now = new Date(now.getTime() + REFRESH_REUSE_GRACE_MS + 1_000);

      await expect(auth.refresh(first.refreshToken)).rejects.toMatchObject({ status: 401 });

      expect(deps.repository.records.get(user.id)!.tokenVersion).toBe(1);
      await expect(auth.refresh(otherDevice.refreshToken)).rejects.toMatchObject({ status: 401 });
    });

    it('una reutilización dentro del margen revoca sólo la familia de ese token', async () => {
      const first = await auth.login('ana@example.com', PASSWORD);
      const successor = await auth.refresh(first.refreshToken);
      const otherDevice = await auth.login('ana@example.com', PASSWORD);

      await expect(auth.refresh(first.refreshToken)).rejects.toMatchObject({ status: 401 });

      expect(deps.repository.records.get(user.id)!.tokenVersion).toBe(0);
      await expect(auth.refresh(successor.refreshToken)).rejects.toMatchObject({ status: 401 });
      await expect(auth.refresh(otherDevice.refreshToken)).resolves.toHaveProperty('accessToken');
    });

    it('no deja vivo el sucesor si la familia se revoca mientras se rota', async () => {
      const first = await auth.login('ana@example.com', PASSWORD);
      const familyId = refreshTokens.records[0]!.familyId;
      const insert = refreshTokens.insert.bind(refreshTokens);
      // La revocación llega justo entre el consumo del token y la inserción del sucesor.
      refreshTokens.insert = async (record) => {
        await refreshTokens.revokeFamily(familyId);
        await insert(record);
      };

      await expect(auth.refresh(first.refreshToken)).rejects.toMatchObject({ status: 401 });

      expect(refreshTokens.records.every((r) => r.revokedAt !== null)).toBe(true);
    });

    it('no acepta un token vigente que pertenece a una familia ya revocada', async () => {
      const session = await auth.login('ana@example.com', PASSWORD);
      const record = refreshTokens.records[0]!;
      // Estado intermedio de una revocación: la familia ya está marcada y el token no.
      record.familyRevokedAt = new Date();

      await expect(auth.refresh(session.refreshToken)).rejects.toMatchObject({ status: 401 });
      expect(record.revokedAt).toBeNull();
    });

    it('un refresh token vencido no se rota y presentarlo de nuevo no cierra otras sesiones', async () => {
      const old = await auth.login('ana@example.com', PASSWORD);
      now = new Date(now.getTime() + 3_601_000);
      const current = await auth.login('ana@example.com', PASSWORD);

      await expect(auth.refresh(old.refreshToken)).rejects.toMatchObject({ status: 401 });
      now = new Date(now.getTime() + REFRESH_REUSE_GRACE_MS + 1_000);
      await expect(auth.refresh(old.refreshToken)).rejects.toMatchObject({ status: 401 });

      expect(deps.repository.records.get(user.id)!.tokenVersion).toBe(0);
      await expect(auth.refresh(current.refreshToken)).resolves.toHaveProperty('accessToken');
    });

    it('rechaza un refresh token emitido con una versión de sesión anterior', async () => {
      const session = await auth.login('ana@example.com', PASSWORD);
      await deps.repository.update(user.id, { set: {}, bumpTokenVersion: true });

      await expect(auth.refresh(session.refreshToken)).rejects.toMatchObject({ status: 401 });
    });

    it('rechaza tokens desconocidos, vencidos o de usuarios inactivos', async () => {
      await expect(auth.refresh(tokens.generateRefreshToken().token)).rejects.toMatchObject({
        status: 401,
      });

      const session = await auth.login('ana@example.com', PASSWORD);
      now = new Date(now.getTime() + 3_601_000);
      await expect(auth.refresh(session.refreshToken)).rejects.toMatchObject({ status: 401 });

      now = new Date('2026-06-01T12:00:00.000Z');
      const other = await auth.login('ana@example.com', PASSWORD);
      await deps.repository.update(user.id, { set: { estatus: 'INACTIVO' } });
      await expect(auth.refresh(other.refreshToken)).rejects.toMatchObject({ status: 401 });
    });
  });

  describe('logout', () => {
    it('cierra sólo la sesión del token presentado', async () => {
      const a = await auth.login('ana@example.com', PASSWORD);
      const b = await auth.login('ana@example.com', PASSWORD);

      await auth.logout(a.refreshToken);

      await expect(auth.refresh(a.refreshToken)).rejects.toMatchObject({ status: 401 });
      await expect(auth.refresh(b.refreshToken)).resolves.toHaveProperty('accessToken');
      expect(deps.repository.records.get(user.id)!.tokenVersion).toBe(0);
    });

    it('con allSessions revoca todas las sesiones e incrementa tokenVersion', async () => {
      const a = await auth.login('ana@example.com', PASSWORD);
      const b = await auth.login('ana@example.com', PASSWORD);

      await auth.logout(a.refreshToken, true);

      await expect(auth.refresh(b.refreshToken)).rejects.toMatchObject({ status: 401 });
      expect(deps.repository.records.get(user.id)!.tokenVersion).toBe(1);
    });

    it('un token ya usado se trata como robo: invalida todas las sesiones', async () => {
      const first = await auth.login('ana@example.com', PASSWORD);
      const rotated = await auth.refresh(first.refreshToken);
      const otherDevice = await auth.login('ana@example.com', PASSWORD);
      now = new Date(now.getTime() + REFRESH_REUSE_GRACE_MS + 1_000);

      await auth.logout(first.refreshToken);

      expect(deps.repository.records.get(user.id)!.tokenVersion).toBe(1);
      await expect(auth.refresh(rotated.refreshToken)).rejects.toMatchObject({ status: 401 });
      await expect(auth.refresh(otherDevice.refreshToken)).rejects.toMatchObject({ status: 401 });
    });

    it('no falla con un token desconocido', async () => {
      await expect(auth.logout(tokens.generateRefreshToken().token)).resolves.toBeUndefined();
    });
  });
});
