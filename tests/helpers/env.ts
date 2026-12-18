/**
 * @file Variables de entorno válidas para las pruebas, con llaves fijas y conocidas.
 */
import { randomBytes } from 'node:crypto';

/** Llave AES de pruebas `k1`, fija para que los datos cifrados sean reproducibles. */
export const TEST_KEY_1 = Buffer.alloc(32, 1).toString('base64');
/** Segunda llave de pruebas, usada para verificar la rotación. */
export const TEST_KEY_2 = Buffer.alloc(32, 2).toString('base64');

/**
 * Devuelve un conjunto completo y válido de variables de entorno para pruebas.
 *
 * @param overrides - Variables que se agregan o reemplazan.
 * @returns Variables listas para `loadConfig`.
 */
export function testEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    MONGODB_URI: 'mongodb://127.0.0.1:27017',
    MONGODB_DB_NAME: 'users_test',
    ENCRYPTION_KEYS: JSON.stringify({ k1: TEST_KEY_1 }),
    ENCRYPTION_ACTIVE_KEY_ID: 'k1',
    BLIND_INDEX_KEY: Buffer.alloc(32, 9).toString('base64'),
    JWT_SECRET: randomBytes(48).toString('base64url'),
    BCRYPT_ROUNDS: '4',
    POSTAL_CODE_VALIDATION: 'off',
    ...overrides,
  };
}
