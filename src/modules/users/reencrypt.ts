/**
 * @file Re-cifrado de datos personales tras rotar la llave de cifrado.
 */
import type { Logger } from '../../shared/logger.js';
import type { UserCodec } from './user.codec.js';
import type { UserRepository } from './user.repository.js';

/** Resumen del re-cifrado. */
export interface ReencryptResult {
  /** Usuarios revisados. */
  scanned: number;
  /** Usuarios con al menos un campo re-cifrado. */
  updated: number;
}

/**
 * Re-cifra con la llave activa todos los campos que aún usan una llave anterior.
 *
 * Procedimiento de rotación: agregar la llave nueva a `ENCRYPTION_KEYS`, ponerla como
 * `ENCRYPTION_ACTIVE_KEY_ID`, desplegar, ejecutar este proceso y, al terminar, retirar la
 * llave anterior. Es idempotente y se puede reanudar si se interrumpe.
 *
 * @param deps - Repositorio, codec y logger.
 * @param deps.repository - Repositorio de usuarios.
 * @param deps.codec - Codec con el llavero actual.
 * @param deps.logger - Logger para el progreso.
 * @returns Cuántos usuarios se revisaron y cuántos se actualizaron.
 */
export async function reencryptAllUsers(deps: {
  repository: UserRepository;
  codec: UserCodec;
  logger: Logger;
}): Promise<ReencryptResult> {
  const result: ReencryptResult = { scanned: 0, updated: 0 };
  for await (const record of deps.repository.findAll()) {
    result.scanned += 1;
    const changes = deps.codec.reencrypt(record);
    if (changes) {
      await deps.repository.update(record.id, { set: changes });
      result.updated += 1;
    }
  }
  deps.logger.info({ event: 'keys.reencrypted', ...result }, 'Re-cifrado terminado');
  return result;
}
