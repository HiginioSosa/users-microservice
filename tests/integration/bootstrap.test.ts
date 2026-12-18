import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { bootstrap } from '../../src/container.js';
import { buildClientOptions, closeMongoClient, getMongoClient } from '../../src/db/mongo.js';
import { testEnv } from '../helpers/env.js';

describe('Arranque y conexión reutilizable (integración)', () => {
  let mongod: MongoMemoryServer;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
  });
  afterAll(async () => {
    await closeMongoClient();
    await mongod.stop();
  });

  it('reutiliza el mismo cliente entre llamadas, como entre invocaciones de Lambda', async () => {
    const config = loadConfig(testEnv({ MONGODB_URI: mongod.getUri() }));

    const first = await getMongoClient(config);
    const second = await getMongoClient(config);

    expect(second).toBe(first);
    await closeMongoClient();
    expect(await getMongoClient(config)).not.toBe(first);
    await closeMongoClient();
  });

  it('descarta la conexión fallida para que la siguiente invocación reintente', async () => {
    const broken = loadConfig(
      testEnv({
        MONGODB_URI: 'mongodb://127.0.0.1:1',
        MONGODB_SERVER_SELECTION_TIMEOUT_MS: '500',
      }),
    );
    const healthy = loadConfig(testEnv({ MONGODB_URI: mongod.getUri() }));

    await expect(getMongoClient(broken)).rejects.toThrow();
    await expect(getMongoClient(healthy)).resolves.toBeDefined();
    await closeMongoClient();
  });

  it('bootstrap conecta, crea los índices y arma los servicios', async () => {
    const services = await bootstrap(
      testEnv({ MONGODB_URI: mongod.getUri(), MONGODB_DB_NAME: 'boot' }),
    );

    const indexes = await services.db.collection('users').indexes();
    const ttl = (await services.db.collection('refresh_tokens').indexes()).find(
      (index) => index.name === 'ttl_expiresAt',
    );

    expect(indexes.find((index) => index.name === 'uniq_emailHash')?.unique).toBe(true);
    expect(ttl?.expireAfterSeconds).toBe(0);
    await closeMongoClient();
  });

  it('activa TLS con el certificado de la CA cuando se configura (DocumentDB)', () => {
    const config = loadConfig(
      testEnv({ MONGODB_TLS_CA_FILE: '/var/task/certs/global-bundle.pem' }),
    );

    expect(buildClientOptions(config)).toMatchObject({
      tls: true,
      tlsCAFile: '/var/task/certs/global-bundle.pem',
      maxPoolSize: 5,
    });
    expect(buildClientOptions(loadConfig(testEnv()))).not.toHaveProperty('tls');
  });
});
