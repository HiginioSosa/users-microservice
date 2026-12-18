/**
 * @file Crea los índices de las colecciones (idempotente).
 *
 * Uso: `npm run db:indexes`
 */
import { ensureIndexes } from '../src/db/collections.js';
import { runTask } from './_run.js';

await runTask(async (services) => {
  await ensureIndexes(services.db);
  const users = await services.db.collection('users').indexes();
  const tokens = await services.db.collection('refresh_tokens').indexes();
  return { users: users.map((i) => i.name), refresh_tokens: tokens.map((i) => i.name) };
});
