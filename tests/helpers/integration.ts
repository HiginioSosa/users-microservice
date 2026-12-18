/**
 * @file Entorno de integración: MongoDB real en memoria, la app completa y un ADMIN sembrado.
 */
import type { Express } from 'express';
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { vi } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { buildApp, buildServices, type Services } from '../../src/container.js';
import { ensureIndexes } from '../../src/db/collections.js';
import { seedAdmin } from '../../src/modules/users/seed-admin.js';
import { createLogger } from '../../src/shared/logger.js';
import { testEnv } from './env.js';

/** ADMIN que se siembra en cada entorno de integración. */
export const ADMIN = { email: 'admin@example.com', password: 'AdminInicial123!', nombre: 'Admin' };

/** Entorno de integración: MongoDB real en memoria, app completa y ADMIN sembrado. */
export interface TestApp {
  app: Express;
  services: Services;
  fetchFn: ReturnType<typeof vi.fn<typeof fetch>>;
  close: () => Promise<void>;
  login: (email: string, password: string) => Promise<string>;
}

/**
 * Levanta la aplicación contra un MongoDB en memoria.
 *
 * @param overrides - Variables de entorno adicionales.
 * @returns La app, sus servicios y utilidades de prueba.
 */
export async function startTestApp(overrides: Record<string, string> = {}): Promise<TestApp> {
  const mongod = await MongoMemoryServer.create();
  const config = loadConfig(
    testEnv({
      MONGODB_URI: mongod.getUri(),
      POSTAL_CODE_VALIDATION: 'lenient',
      RATE_LIMIT_MAX: '10000',
      AUTH_RATE_LIMIT_MAX: '10000',
      ...overrides,
    }),
  );
  const client = await new MongoClient(config.db.uri).connect();
  const db = client.db(config.db.name);
  await ensureIndexes(db);
  const fetchFn = vi.fn<typeof fetch>((input) => {
    const url = input instanceof Request ? input.url : input.toString();
    const cp = url.split('/').pop();
    return Promise.resolve(
      cp === '00000'
        ? new Response('{}', { status: 404 })
        : new Response(JSON.stringify({ places: [{ state: 'Distrito Federal' }] }), {
            status: 200,
          }),
    );
  });
  const logger = createLogger({ ...config, logLevel: 'silent' });
  const services = buildServices(config, db, logger, { fetchFn });
  await seedAdmin(
    { users: services.userService, repository: services.userRepository, codec: services.codec },
    ADMIN,
  );
  const app = buildApp(services);

  const login = async (email: string, password: string): Promise<string> => {
    const response = await request(app).post('/auth/login').send({ email, password });
    if (response.status !== 200) throw new Error(`login falló con ${response.status}`);
    return (response.body as { accessToken: string }).accessToken;
  };

  return {
    app,
    services,
    fetchFn,
    login,
    close: async () => {
      await client.close();
      await mongod.stop();
    },
  };
}
