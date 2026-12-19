import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, startTestApp, type TestApp } from '../helpers/integration.js';

describe('Seguridad HTTP (integración)', () => {
  let ctx: TestApp;
  let adminToken: string;

  beforeAll(async () => {
    ctx = await startTestApp({ AUTH_RATE_LIMIT_MAX: '3' });
    adminToken = await ctx.login(ADMIN.email, ADMIN.password);
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('envía cabeceras de seguridad, no-store y correlation id; oculta x-powered-by', async () => {
    const response = await request(ctx.app)
      .get('/users')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-correlation-id']).toBeDefined();
  });

  it('acepta el esquema Bearer sin distinguir mayúsculas y responde WWW-Authenticate según RFC 6750', async () => {
    const lower = await request(ctx.app)
      .get('/auth/me')
      .set('Authorization', `bearer ${adminToken}`);
    const missing = await request(ctx.app).get('/auth/me');
    const invalid = await request(ctx.app)
      .get('/auth/me')
      .set('Authorization', 'Bearer aaa.bbb.ccc');

    expect(lower.status).toBe(200);
    expect(missing.status).toBe(401);
    expect(missing.headers['www-authenticate']).toBe('Bearer realm="users-api"');
    expect(invalid.headers['www-authenticate']).toBe(
      'Bearer realm="users-api", error="invalid_token"',
    );
  });

  it('rechaza operadores de MongoDB en lugar de valores (inyección NoSQL)', async () => {
    const login = await request(ctx.app)
      .post('/auth/login')
      .send({ email: { $gt: '' }, password: { $ne: null } });
    const query = await request(ctx.app)
      .get('/users?estatus[$ne]=ACTIVO')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(login.status).toBe(400);
    expect(query.status).toBe(400);
  });

  it('rechaza claves de prototipo en el cuerpo', async () => {
    const response = await request(ctx.app)
      .patch(`/users/${'a'.repeat(24)}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('content-type', 'application/json')
      .send('{"__proto__":{"rol":"ADMIN"},"nombre":"X"}');

    expect(response.status).toBe(400);
  });

  it('exige JSON y limita el tamaño del cuerpo', async () => {
    const form = await request(ctx.app)
      .post('/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .type('form')
      .send('nombre=x');
    const huge = await request(ctx.app)
      .post('/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nombre: 'x'.repeat(20_000) });

    expect(form.status).toBe(415);
    expect(huge.status).toBe(413);
  });

  it('responde 404 en formato problem+json para rutas desconocidas', async () => {
    const response = await request(ctx.app).get('/no-existe');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toContain('application/problem+json');
  });

  it('redirige /docs a docs/ con una ruta relativa que conserva el prefijo de etapa', async () => {
    const response = await request(ctx.app).get('/docs?x=1');

    expect(response.status).toBe(301);
    expect(response.headers.location).toBe('docs/?x=1');
  });

  it('expone salud, readiness y documentación OpenAPI con las rutas del enunciado', async () => {
    const health = await request(ctx.app).get('/health');
    const ready = await request(ctx.app).get('/health/ready');
    const spec = await request(ctx.app).get('/docs/openapi.json');
    const ui = await request(ctx.app).get('/docs/');

    expect(health.body.status).toBe('ok');
    expect(ready.body.status).toBe('ready');
    // La documentación cuenta para el límite global; la salud no, para no fallar sondeos.
    expect(spec.headers.ratelimit).toBeDefined();
    expect(health.headers.ratelimit).toBeUndefined();
    expect(spec.body.openapi).toBe('3.1.0');
    expect(Object.keys(spec.body.paths)).toEqual(
      expect.arrayContaining(['/auth/login', '/users', '/users/{id}']),
    );
    expect(spec.body.components.securitySchemes.bearerAuth.scheme).toBe('bearer');
    expect(ui.status).toBe(200);
    expect(ui.text).toContain('swagger-ui');
  });

  it('limita los intentos en /auth por IP con 429', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const response = await request(ctx.app)
        .post('/auth/login')
        .send({ email: 'x@example.com', password: 'y' });
      statuses.push(response.status);
    }

    expect(statuses).toContain(429);
  });
});
