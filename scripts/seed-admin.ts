/**
 * @file Crea el primer ADMIN a partir de `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` y
 * `SEED_ADMIN_NOMBRE`. Es idempotente: si el email ya existe no cambia nada.
 *
 * Uso: `npm run seed:admin`
 */
import { readSeedAdminInput, seedAdmin } from '../src/modules/users/seed-admin.js';
import { runTask } from './_run.js';

await runTask(async (services) => {
  const outcome = await seedAdmin(
    { users: services.userService, repository: services.userRepository, codec: services.codec },
    readSeedAdminInput(process.env),
  );
  // El email ya es de un usuario que no puede administrar: hay que resolverlo a mano.
  if (outcome.status === 'exists_not_admin') process.exitCode = 1;
  return outcome;
});
