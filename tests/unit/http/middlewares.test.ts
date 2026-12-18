import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { correlationId } from '../../../src/http/middlewares/correlation-id.js';
import { errorHandler, notFoundHandler } from '../../../src/http/middlewares/error-handler.js';
import { requireJson } from '../../../src/http/middlewares/security.js';
import { validate, validated } from '../../../src/http/middlewares/validate.js';
import { ConflictError } from '../../../src/shared/errors.js';
import { currentContext } from '../../../src/shared/request-context.js';
import { createLogger } from '../../../src/shared/logger.js';
import { captureLogs } from '../../helpers/log-capture.js';

const bodySchema = z.strictObject({ nombre: z.string().min(2) });

/** Arma una app mínima con los middlewares bajo prueba. */
function buildApp() {
  const { stream, lines } = captureLogs();
  const logger = createLogger(
    { logLevel: 'info', serviceName: 's', stage: 't', version: '1' },
    stream,
  );
  const app = express();
  app.use(correlationId());
  app.use(requireJson());
  app.use(express.json({ limit: '1kb' }));
  app.post('/echo', validate({ body: bodySchema }), (req, res) => {
    res.json(validated(req, 'body', bodySchema));
  });
  app.get('/conflict', () => {
    throw new ConflictError('Ya existe');
  });
  app.get('/boom', () => {
    throw new Error('detalle interno con a@b.mx');
  });
  app.use(notFoundHandler());
  app.use(errorHandler(logger));
  return { app, lines };
}

describe('middlewares HTTP', () => {
  it('reutiliza un correlation id seguro y genera uno si el recibido no lo es', async () => {
    const { app } = buildApp();

    const kept = await request(app).get('/nada').set('x-correlation-id', 'abc-12345678');
    const withSpaces = await request(app).get('/nada').set('x-correlation-id', 'id con espacios');
    const tooLong = await request(app).get('/nada').set('x-correlation-id', 'a'.repeat(200));

    expect(kept.headers['x-correlation-id']).toBe('abc-12345678');
    expect(withSpaces.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(tooLong.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('toma el awsRequestId de la invocación de Lambda y nunca de una cabecera', async () => {
    const app = express();
    app.use((req, _res, next) => {
      if (req.path === '/lambda') req.awsRequestId = 'c0ffee00-1111-2222-3333-444455556666';
      next();
    });
    app.use(correlationId());
    app.get(['/lambda', '/local'], (_req, res) => {
      res.json({ awsRequestId: currentContext()?.awsRequestId ?? null });
    });

    const lambda = await request(app).get('/lambda').set('x-request-id', 'falso-12345678');
    const local = await request(app).get('/local').set('x-request-id', 'falso-12345678');

    expect(lambda.body.awsRequestId).toBe('c0ffee00-1111-2222-3333-444455556666');
    expect(local.body.awsRequestId).toBeNull();
  });

  it('devuelve 400 problem+json con cada campo inválido y rechaza campos extra', async () => {
    const { app } = buildApp();

    const response = await request(app).post('/echo').send({ nombre: 'A', extra: true });

    expect(response.status).toBe(400);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.body).toMatchObject({
      status: 400,
      code: 'validation_error',
      instance: '/echo',
    });
    expect(response.body.errors.map((e: { path: string }) => e.path)).toEqual(
      expect.arrayContaining(['body.nombre', 'body']),
    );
  });

  it('acepta el cuerpo válido y entrega el valor validado', async () => {
    const { app } = buildApp();

    const response = await request(app).post('/echo').send({ nombre: 'Ana' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ nombre: 'Ana' });
  });

  it('responde 400 ante JSON mal formado, 413 si es muy grande y 415 si no es JSON', async () => {
    const { app } = buildApp();

    const malformed = await request(app)
      .post('/echo')
      .set('content-type', 'application/json')
      .send('{"nombre":');
    const tooLarge = await request(app)
      .post('/echo')
      .send({ nombre: 'x'.repeat(2_000) });
    const notJson = await request(app).post('/echo').set('content-type', 'text/plain').send('hola');

    expect(malformed.body.code).toBe('invalid_json');
    expect(tooLarge.status).toBe(413);
    expect(notJson.status).toBe(415);
  });

  it('traduce errores de negocio y oculta los inesperados sin registrar la traza', async () => {
    const { app, lines } = buildApp();

    const conflict = await request(app).get('/conflict');
    const boom = await request(app).get('/boom');
    const missing = await request(app).get('/no-existe');

    expect(conflict.status).toBe(409);
    expect(conflict.body.detail).toBe('Ya existe');
    expect(boom.status).toBe(500);
    expect(JSON.stringify(boom.body)).not.toMatch(/interno|a@b|stack/);
    expect(boom.body.correlationId).toBe(boom.headers['x-correlation-id']);
    expect(missing.status).toBe(404);
    const errorLog = lines.find((line) => line.level === 'error');
    expect(errorLog).toBeDefined();
    expect(JSON.stringify(errorLog)).not.toContain('"stack"');
  });
});
