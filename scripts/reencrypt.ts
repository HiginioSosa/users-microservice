/**
 * @file Re-cifra con la llave activa los datos que usan llaves anteriores.
 *
 * Uso: `npm run keys:reencrypt` (después de cambiar `ENCRYPTION_ACTIVE_KEY_ID`).
 */
import { reencryptAllUsers } from '../src/modules/users/reencrypt.js';
import { runTask } from './_run.js';

await runTask((services) =>
  reencryptAllUsers({
    repository: services.userRepository,
    codec: services.codec,
    logger: services.logger,
  }),
);
