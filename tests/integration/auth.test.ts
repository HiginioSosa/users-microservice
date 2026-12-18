import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { REFRESH_REUSE_GRACE_MS } from '../../src/modules/auth/auth.service.js';
import { ADMIN, startTestApp, type TestApp } from '../helpers/integration.js';

describe('API /auth (integración)', () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await startTestApp({ MAX_FAILED_LOGINS: '3' });
    const token = await ctx.login(ADMIN.email, ADMIN.password);
    await request(ctx.app)
      .post('/users')
      .set('Authorization', `Bearer ${token}`)
      .send({ nombre: 'Luis', email: 'luis@example.com', password: 'ClaveDeLuis1' });
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('login devuelve tokens y /auth/me identifica al usuario', async () => {
    const login = await request(ctx.app)
      .post('/auth/login')
      .send({ email: '  LUIS@example.com ', password: 'ClaveDeLuis1' });
    const me = await request(ctx.app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${login.body.accessToken}`);

    expect(login.status).toBe(200);
    expect(login.body).toMatchObject({ tokenType: 'Bearer', expiresIn: 900 });
    expect(login.body.refreshToken).toMatch(/^[\w-]{43}$/);
    expect(me.body).toMatchObject({ email: 'luis@example.com', rol: 'USER' });
  });

  it('distingue 401 por token ausente, mal formado, manipulado o de otro emisor', async () => {
    const valid = await ctx.login('luis@example.com', 'ClaveDeLuis1');
    const [header, payload, signature] = valid.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload!, 'base64url').toString()),
        rol: 'ADMIN',
      }),
    ).toString('base64url');

    const cases = await Promise.all([
      request(ctx.app).get('/auth/me'),
      request(ctx.app).get('/auth/me').set('Authorization', 'Basic abc'),
      request(ctx.app)
        .get('/auth/me')
        .set('Authorization', `Bearer ${header}.${forgedPayload}.${signature}`),
    ]);

    expect(cases.map((r) => r.status)).toEqual([401, 401, 401]);
    expect(cases.map((r) => (r.body as { code: string }).code)).toEqual([
      'missing_token',
      'invalid_token',
      'invalid_token',
    ]);
  });

  it('refresh rota el token y detecta la reutilización', async () => {
    const login = await request(ctx.app)
      .post('/auth/login')
      .send({ email: 'luis@example.com', password: 'ClaveDeLuis1' });
    const first = login.body.refreshToken as string;

    const rotated = await request(ctx.app).post('/auth/refresh').send({ refreshToken: first });
    const withinGrace = await request(ctx.app).post('/auth/refresh').send({ refreshToken: first });
    // Sólo se adelanta Date: los temporizadores del driver de MongoDB siguen reales.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + REFRESH_REUSE_GRACE_MS + 1_000 });
    let reused: request.Response;
    let afterReuse: request.Response;
    try {
      reused = await request(ctx.app).post('/auth/refresh').send({ refreshToken: first });
      afterReuse = await request(ctx.app)
        .post('/auth/refresh')
        .send({ refreshToken: rotated.body.refreshToken });
    } finally {
      vi.useRealTimers();
    }

    expect(rotated.status).toBe(200);
    expect(rotated.body.refreshToken).not.toBe(first);
    expect(withinGrace.status).toBe(401);
    expect(reused.status).toBe(401);
    expect(afterReuse.status).toBe(401);
  });

  it('logout con allSessions invalida también los JWT de acceso emitidos', async () => {
    const login = await request(ctx.app)
      .post('/auth/login')
      .send({ email: 'luis@example.com', password: 'ClaveDeLuis1' });

    const logout = await request(ctx.app)
      .post('/auth/logout')
      .send({ refreshToken: login.body.refreshToken, allSessions: true });
    const me = await request(ctx.app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${login.body.accessToken}`);

    expect(logout.status).toBe(204);
    expect(me.status).toBe(401);
    expect(me.body.code).toBe('token_revoked');
  });

  it('bloquea la cuenta tras intentos fallidos con la misma respuesta genérica', async () => {
    const attempt = (password: string) =>
      request(ctx.app).post('/auth/login').send({ email: 'luis@example.com', password });

    for (let i = 0; i < 3; i += 1) expect((await attempt('incorrecta')).status).toBe(401);
    const locked = await attempt('ClaveDeLuis1');
    const unknown = await request(ctx.app)
      .post('/auth/login')
      .send({ email: 'nadie@example.com', password: 'ClaveDeLuis1' });

    expect(locked.status).toBe(401);
    expect(locked.body.detail).toBe(unknown.body.detail);
  });

  it('valida el cuerpo de login', async () => {
    const response = await request(ctx.app).post('/auth/login').send({ email: 'x' });

    expect(response.status).toBe(400);
  });
});
