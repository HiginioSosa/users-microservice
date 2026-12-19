import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../../src/config/env.js';
import { TEST_KEY_1, TEST_KEY_2, testEnv } from '../../helpers/env.js';

describe('loadConfig', () => {
  it('construye la configuración con valores por defecto seguros', () => {
    const config = loadConfig(testEnv());

    expect(config.jwt.accessTtlSeconds).toBe(900);
    expect(config.security.maxFailedLogins).toBe(5);
    expect(config.security.corsOrigins).toEqual([]);
    expect(config.security.trustProxy).toBe(false);
    expect(config.crypto.activeKeyId).toBe('k1');
    expect(config.crypto.keys.get('k1')).toHaveLength(32);
    expect(config.postalCode.baseUrl).toBe('https://api.zippopotam.us/mx');
  });

  it('acepta varias llaves para permitir la rotación', () => {
    const config = loadConfig(
      testEnv({
        ENCRYPTION_KEYS: JSON.stringify({ k1: TEST_KEY_1, k2: TEST_KEY_2 }),
        ENCRYPTION_ACTIVE_KEY_ID: 'k2',
      }),
    );

    expect([...config.crypto.keys.keys()]).toEqual(['k1', 'k2']);
    expect(config.crypto.activeKeyId).toBe('k2');
  });

  it('lista las variables inválidas sin revelar sus valores', () => {
    const secret = 'corto';
    const run = () =>
      loadConfig(testEnv({ JWT_SECRET: secret, MONGODB_URI: undefined, BLIND_INDEX_KEY: 'AAAA' }));

    expect(run).toThrow(ConfigError);
    try {
      run();
    } catch (error) {
      const message = (error as ConfigError).message;
      expect(message).toContain('JWT_SECRET');
      expect(message).toContain('MONGODB_URI');
      expect(message).toContain('BLIND_INDEX_KEY');
      expect(message).not.toContain(secret);
    }
  });

  it('rechaza una llave activa que no existe en el llavero', () => {
    expect(() => loadConfig(testEnv({ ENCRYPTION_ACTIVE_KEY_ID: 'k9' }))).toThrow(
      /ENCRYPTION_ACTIVE_KEY_ID/,
    );
  });

  it('rechaza llaves de longitud distinta a 32 bytes o con JSON inválido', () => {
    const shortKey = Buffer.alloc(16).toString('base64');
    expect(() =>
      loadConfig(testEnv({ ENCRYPTION_KEYS: JSON.stringify({ k1: shortKey }) })),
    ).toThrow(/32 bytes/);
    expect(() => loadConfig(testEnv({ ENCRYPTION_KEYS: 'no-json' }))).toThrow(/objeto JSON/);
    expect(() =>
      loadConfig(testEnv({ ENCRYPTION_KEYS: JSON.stringify({ 'k.1': TEST_KEY_1 }) })),
    ).toThrow(/identificador/);
  });

  it('rechaza el JWT_SECRET de ejemplo de .env.example', () => {
    expect(() =>
      loadConfig(testEnv({ JWT_SECRET: 'REEMPLAZA_CON_UN_SECRETO_LARGO_Y_ALEATORIO' })),
    ).toThrow(/JWT_SECRET/);
  });

  it('exige al menos 10 rondas de bcrypt en producción', () => {
    expect(() => loadConfig(testEnv({ NODE_ENV: 'production', BCRYPT_ROUNDS: '4' }))).toThrow(
      /BCRYPT_ROUNDS/,
    );
  });

  it('interpreta orígenes CORS y saltos de proxy', () => {
    const config = loadConfig(
      testEnv({ CORS_ORIGINS: 'https://a.example.com, https://b.example.com', TRUST_PROXY: '1' }),
    );

    expect(config.security.corsOrigins).toEqual(['https://a.example.com', 'https://b.example.com']);
    expect(config.security.trustProxy).toBe(1);
  });
});
