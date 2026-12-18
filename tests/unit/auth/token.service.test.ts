import { SignJWT, UnsecuredJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { TokenService } from '../../../src/modules/auth/token.service.js';

const secret = new TextEncoder().encode('x'.repeat(48));
const config = {
  secret,
  issuer: 'users-microservice',
  audience: 'users-api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 3_600,
};
const tokens = new TokenService(config);
const user = { id: 'a'.repeat(24), rol: 'ADMIN' as const, tokenVersion: 3 };

describe('TokenService', () => {
  it('emite un JWT HS256 con sub, rol, ver, jti, iss, aud y exp', async () => {
    const { token, expiresIn } = await tokens.issueAccessToken(user);

    const claims = await tokens.verifyAccessToken(token);
    const [header] = token.split('.');

    expect(expiresIn).toBe(900);
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({
      alg: 'HS256',
      typ: 'JWT',
    });
    expect(claims).toMatchObject({ sub: user.id, rol: 'ADMIN', ver: 3 });
    expect(claims.jti).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('distingue un token expirado de uno inválido', async () => {
    const expired = await new SignJWT({ rol: 'USER', ver: 0 })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3_600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .setJti('x')
      .sign(secret);

    await expect(tokens.verifyAccessToken(expired)).rejects.toMatchObject({
      status: 401,
      code: 'token_expired',
    });
  });

  it('rechaza firma ajena, emisor o audiencia distintos y alg none', async () => {
    const other = new TokenService({ ...config, secret: new TextEncoder().encode('y'.repeat(48)) });
    const wrongAudience = new TokenService({ ...config, audience: 'otra' });
    const unsigned = new UnsecuredJWT({ rol: 'ADMIN', ver: 0 })
      .setSubject(user.id)
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setExpirationTime('1h')
      .encode();

    for (const token of [
      (await other.issueAccessToken(user)).token,
      (await wrongAudience.issueAccessToken(user)).token,
      unsigned,
      'no.es.jwt',
    ]) {
      await expect(tokens.verifyAccessToken(token)).rejects.toMatchObject({
        status: 401,
        code: 'invalid_token',
      });
    }
  });

  it('rechaza claims con forma inválida aunque la firma sea correcta', async () => {
    const token = await new SignJWT({ rol: 'ROOT', ver: 0 })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setIssuedAt()
      .setExpirationTime('1h')
      .setJti('x')
      .sign(secret);

    await expect(tokens.verifyAccessToken(token)).rejects.toMatchObject({ code: 'invalid_token' });
  });

  it('genera refresh tokens de 256 bits y guarda sólo su SHA-256', () => {
    const a = tokens.generateRefreshToken();
    const b = tokens.generateRefreshToken();

    expect(a.token).toMatch(/^[\w-]{43}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).not.toBe(a.token);
    expect(tokens.hashRefreshToken(a.token)).toBe(a.hash);
  });
});
