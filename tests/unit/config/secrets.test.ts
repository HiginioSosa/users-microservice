import { describe, expect, it, vi } from 'vitest';
import {
  buildDocumentDbUri,
  loadSecretsIntoEnv,
  type SecretReader,
} from '../../../src/config/secrets.js';

const readerWith = (values: Record<string, string>): SecretReader => ({
  read: vi.fn((id: string) => {
    const value = values[id];
    return value === undefined ? Promise.reject(new Error('no existe')) : Promise.resolve(value);
  }),
});

describe('loadSecretsIntoEnv', () => {
  it('no consulta Secrets Manager si no hay ARN configurado', async () => {
    const reader = readerWith({});
    const env: NodeJS.ProcessEnv = {};

    await loadSecretsIntoEnv(env, reader);

    expect(reader.read).not.toHaveBeenCalled();
  });

  it('copia el secreto de la aplicación sin sobrescribir variables existentes', async () => {
    const env: NodeJS.ProcessEnv = { APP_SECRET_ARN: 'app', JWT_SECRET: 'local' };
    const reader = readerWith({
      app: JSON.stringify({ JWT_SECRET: 'remoto', BLIND_INDEX_KEY: 'x' }),
    });

    await loadSecretsIntoEnv(env, reader);

    expect(env.JWT_SECRET).toBe('local');
    expect(env.BLIND_INDEX_KEY).toBe('x');
  });

  it('construye la URI de DocumentDB con TLS y retryWrites=false', async () => {
    const env: NodeJS.ProcessEnv = {
      DB_SECRET_ARN: 'db',
      DB_HOST: 'cluster.local',
      DB_PORT: '27017',
    };
    const reader = readerWith({ db: JSON.stringify({ username: 'admin', password: 'p@ss:/' }) });

    await loadSecretsIntoEnv(env, reader);

    expect(env.MONGODB_URI).toBe(
      'mongodb://admin:p%40ss%3A%2F@cluster.local:27017/?tls=true&replicaSet=rs0&readPreference=secondaryPreferred&retryWrites=false',
    );
  });

  it('falla si el secreto no es un objeto JSON o faltan datos de conexión', async () => {
    await expect(
      loadSecretsIntoEnv({ APP_SECRET_ARN: 'app' }, readerWith({ app: '[1]' })),
    ).rejects.toThrow(/objeto JSON/);
    await expect(
      loadSecretsIntoEnv({ APP_SECRET_ARN: 'app' }, readerWith({ app: 'texto' })),
    ).rejects.toThrow(/JSON válido/);
    await expect(
      loadSecretsIntoEnv(
        { DB_SECRET_ARN: 'db' },
        readerWith({ db: JSON.stringify({ username: 'a', password: 'b' }) }),
      ),
    ).rejects.toThrow(/DB_HOST/);
  });

  it('codifica caracteres reservados de las credenciales', () => {
    expect(buildDocumentDbUri({ username: 'u#1', password: '%' }, 'h', '1')).toContain(
      'u%231:%25@h:1',
    );
  });
});
