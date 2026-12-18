import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COLLECTIONS } from '../../src/db/collections.js';
import { ADMIN, startTestApp, type TestApp } from '../helpers/integration.js';

const newUser = {
  nombre: 'Ana López',
  email: 'Ana.Lopez@Example.com',
  telefono: '5512345678',
  curp: 'HEGG560427MVZRRL04',
  codigoPostal: '06600',
  password: 'S3guraYLarga!',
};

describe('API /users (integración)', () => {
  let ctx: TestApp;
  let adminToken: string;
  let userId: string;
  let userToken: string;

  beforeAll(async () => {
    ctx = await startTestApp();
    adminToken = await ctx.login(ADMIN.email, ADMIN.password);
  });
  afterAll(async () => {
    await ctx.close();
  });

  const asAdmin = (req: request.Test) => req.set('Authorization', `Bearer ${adminToken}`);
  const asUser = (req: request.Test) => req.set('Authorization', `Bearer ${userToken}`);

  describe('POST /users', () => {
    it('crea el usuario (201), lo devuelve descifrado y sin contraseña', async () => {
      const response = await asAdmin(request(ctx.app).post('/users')).send(newUser);

      expect(response.status).toBe(201);
      expect(response.headers.location).toBe(`/users/${response.body.id}`);
      expect(response.body).toMatchObject({
        nombre: 'Ana López',
        email: 'ana.lopez@example.com',
        telefono: '5512345678',
        curp: 'HEGG560427MVZRRL04',
        codigoPostal: '06600',
        estado: 'Distrito Federal',
        rol: 'USER',
        estatus: 'ACTIVO',
      });
      expect(response.body).not.toHaveProperty('password');
      expect(response.body).not.toHaveProperty('passwordHash');
      expect(response.body).not.toHaveProperty('emailHash');
      userId = response.body.id as string;
      userToken = await ctx.login('ana.lopez@example.com', newUser.password);
    });

    it('guarda en MongoDB los datos personales cifrados y el email sólo como hash', async () => {
      const doc = await ctx.services.db
        .collection(COLLECTIONS.users)
        .findOne({}, { sort: { createdAt: -1 } });
      const raw = JSON.stringify(doc);

      expect(raw).not.toMatch(/ana\.lopez|5512345678|HEGG560427MVZRRL04|S3guraYLarga/i);
      expect(doc).toMatchObject({ emailEnc: expect.stringMatching(/^v1\.k1\./) });
      expect(doc).not.toHaveProperty('email');
      expect(doc).not.toHaveProperty('password');
    });

    it('responde 409 si el email ya existe con otra capitalización', async () => {
      const response = await asAdmin(request(ctx.app).post('/users')).send({
        ...newUser,
        email: 'ANA.LOPEZ@EXAMPLE.COM',
      });

      expect(response.status).toBe(409);
      expect(response.body.code).toBe('email_taken');
    });

    it('responde 400 con cada regla incumplida del modelo', async () => {
      const response = await asAdmin(request(ctx.app).post('/users')).send({
        nombre: 'A',
        email: 'no-es-email',
        telefono: '123',
        curp: 'HEGG560427MVZRRL05',
        password: 'corta',
        rol: 'ROOT',
        estatus: 'BORRADO',
      });

      expect(response.status).toBe(400);
      const paths = (response.body.errors as { path: string }[]).map((e) => e.path);
      expect(paths).toEqual(
        expect.arrayContaining([
          'body.nombre',
          'body.email',
          'body.telefono',
          'body.curp',
          'body.password',
          'body.rol',
          'body.estatus',
        ]),
      );
    });

    it('rechaza un código postal inexistente según la API externa', async () => {
      const response = await asAdmin(request(ctx.app).post('/users')).send({
        ...newUser,
        email: 'cp@example.com',
        codigoPostal: '00000',
      });

      expect(response.status).toBe(400);
      expect(response.body.errors[0].path).toBe('body.codigoPostal');
    });

    it('responde 401 sin token y 403 si quien llama es USER', async () => {
      const anonymous = await request(ctx.app).post('/users').send(newUser);
      const asPlainUser = await asUser(request(ctx.app).post('/users')).send(newUser);

      expect(anonymous.status).toBe(401);
      expect(anonymous.headers['www-authenticate']).toContain('Bearer');
      expect(asPlainUser.status).toBe(403);
    });
  });

  describe('GET /users/:id', () => {
    it('permite al ADMIN y al propio usuario; prohíbe a otro USER', async () => {
      const other = await asAdmin(request(ctx.app).post('/users')).send({
        ...newUser,
        email: 'otro@example.com',
      });
      const otherToken = await ctx.login('otro@example.com', newUser.password);

      const byAdmin = await asAdmin(request(ctx.app).get(`/users/${userId}`));
      const bySelf = await asUser(request(ctx.app).get(`/users/${userId}`));
      const byOther = await request(ctx.app)
        .get(`/users/${userId}`)
        .set('Authorization', `Bearer ${otherToken}`);

      expect(other.status).toBe(201);
      expect(byAdmin.status).toBe(200);
      expect(bySelf.body.email).toBe('ana.lopez@example.com');
      expect(byOther.status).toBe(403);
    });

    it('responde 400 si el id no es un ObjectId y 404 si no existe', async () => {
      const invalid = await asAdmin(request(ctx.app).get('/users/123'));
      const missing = await asAdmin(request(ctx.app).get(`/users/${'f'.repeat(24)}`));

      expect(invalid.status).toBe(400);
      expect(missing.status).toBe(404);
    });
  });

  describe('GET /users', () => {
    it('pagina con page y limit y devuelve metadatos', async () => {
      const response = await asAdmin(request(ctx.app).get('/users').query({ page: 1, limit: 2 }));

      expect(response.status).toBe(200);
      expect(response.body.data).toHaveLength(2);
      expect(response.body.meta).toMatchObject({ page: 1, limit: 2, total: 3, totalPages: 2 });
      expect(JSON.stringify(response.body)).not.toContain('password');
    });

    it('filtra por estatus y valida los parámetros', async () => {
      const inactive = await asAdmin(request(ctx.app).get('/users').query({ estatus: 'INACTIVO' }));
      const invalid = await asAdmin(
        request(ctx.app).get('/users').query({ limit: 500, estatus: 'X' }),
      );
      const unknownParam = await asAdmin(request(ctx.app).get('/users').query({ sort: 'email' }));

      expect(inactive.body.meta.total).toBe(0);
      expect(invalid.status).toBe(400);
      expect(unknownParam.status).toBe(400);
    });

    it('sólo lo usa un ADMIN', async () => {
      expect((await asUser(request(ctx.app).get('/users'))).status).toBe(403);
    });
  });

  describe('PATCH /users/:id', () => {
    it('permite al propio usuario actualizar sus datos', async () => {
      const response = await asUser(request(ctx.app).patch(`/users/${userId}`)).send({
        nombre: 'Ana María López',
        telefono: '5598765432',
      });

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ nombre: 'Ana María López', telefono: '5598765432' });
    });

    it('responde 403 si un USER intenta cambiar su propio rol', async () => {
      const response = await asUser(request(ctx.app).patch(`/users/${userId}`)).send({
        rol: 'ADMIN',
      });

      expect(response.status).toBe(403);
    });

    it('aplica las reglas sobre sí mismo aunque el id llegue en mayúsculas', async () => {
      const me = await asAdmin(request(ctx.app).get('/auth/me'));
      const upper = String(me.body.id).toUpperCase();

      const demote = await asAdmin(request(ctx.app).patch(`/users/${upper}`)).send({ rol: 'USER' });
      const password = await asAdmin(request(ctx.app).patch(`/users/${upper}`)).send({
        password: 'TomadaPorAtacante1',
      });
      const own = await asUser(request(ctx.app).get(`/users/${userId.toUpperCase()}`));

      expect(demote.status).toBe(409);
      expect(password.status).toBe(400);
      expect(own.status).toBe(200);
      expect(own.body.id).toBe(userId);
      expect((await asAdmin(request(ctx.app).delete(`/users/${upper}`))).status).toBe(409);
    });

    it('rechaza un cuerpo vacío o con campos desconocidos', async () => {
      const empty = await asUser(request(ctx.app).patch(`/users/${userId}`)).send({});
      const unknown = await asUser(request(ctx.app).patch(`/users/${userId}`)).send({
        passwordHash: 'x',
      });

      expect(empty.status).toBe(400);
      expect(unknown.status).toBe(400);
    });

    it('al cambiar el rol, el token anterior deja de servir y el nuevo refleja el rol', async () => {
      const promoted = await asAdmin(request(ctx.app).patch(`/users/${userId}`)).send({
        rol: 'ADMIN',
      });
      const oldToken = await asUser(request(ctx.app).get(`/users/${userId}`));
      userToken = await ctx.login('ana.lopez@example.com', newUser.password);
      const list = await asUser(request(ctx.app).get('/users'));

      expect(promoted.body.rol).toBe('ADMIN');
      expect(oldToken.status).toBe(401);
      expect(oldToken.body.code).toBe('token_revoked');
      expect(list.status).toBe(200);
    });
  });

  describe('DELETE /users/:id', () => {
    it('hace baja lógica (204), conserva el registro y bloquea el acceso', async () => {
      const response = await asAdmin(request(ctx.app).delete(`/users/${userId}`));
      const fetched = await asAdmin(request(ctx.app).get(`/users/${userId}`));
      const withOldToken = await asUser(request(ctx.app).get(`/users/${userId}`));
      const relogin = await request(ctx.app)
        .post('/auth/login')
        .send({ email: 'ana.lopez@example.com', password: newUser.password });

      expect(response.status).toBe(204);
      expect(fetched.body.estatus).toBe('INACTIVO');
      expect(withOldToken.status).toBe(401);
      expect(relogin.status).toBe(401);
    });

    it('es idempotente, impide la autobaja y responde 404 si no existe', async () => {
      const me = await asAdmin(request(ctx.app).get('/auth/me'));

      expect((await asAdmin(request(ctx.app).delete(`/users/${userId}`))).status).toBe(204);
      expect((await asAdmin(request(ctx.app).delete(`/users/${me.body.id}`))).status).toBe(409);
      expect((await asAdmin(request(ctx.app).delete(`/users/${'e'.repeat(24)}`))).status).toBe(404);
    });
  });
});
