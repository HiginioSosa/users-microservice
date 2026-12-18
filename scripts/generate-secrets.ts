/**
 * @file Genera material criptográfico nuevo para `.env` o para AWS Secrets Manager.
 *
 * Uso:
 * - `npm run secrets:generate` → líneas para pegar en `.env`.
 * - `npm run secrets:generate -- --json` → JSON para `aws secretsmanager create-secret`.
 * - `npm run secrets:generate -- --key-id k2` → sólo una llave AES nueva, para rotar.
 *
 * Los valores se imprimen en la terminal: no se escriben en disco ni se registran.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    json: { type: 'boolean', default: false },
    'key-id': { type: 'string' },
  },
});

/**
 * Genera una llave aleatoria de 256 bits.
 *
 * @returns La llave en base64.
 */
const key = (): string => randomBytes(32).toString('base64');

if (values['key-id']) {
  console.log(JSON.stringify({ [values['key-id']]: key() }));
} else {
  const secrets = {
    ENCRYPTION_KEYS: JSON.stringify({ k1: key() }),
    ENCRYPTION_ACTIVE_KEY_ID: 'k1',
    BLIND_INDEX_KEY: key(),
    JWT_SECRET: randomBytes(48).toString('base64url'),
  };
  if (values.json) {
    console.log(JSON.stringify(secrets, null, 2));
  } else {
    for (const [name, value] of Object.entries(secrets)) {
      console.log(`${name}=${name === 'ENCRYPTION_KEYS' ? `'${value}'` : value}`);
    }
  }
}
