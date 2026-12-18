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
 * Procedimiento de rotación, en fases para que ninguna instancia lea un dato cifrado con
 * una llave que todavía no conoce:
 * 1. Agregar la llave nueva a `ENCRYPTION_KEYS` sin activarla y desplegar.
 * 2. Ponerla como `ENCRYPTION_ACTIVE_KEY_ID` y desplegar.
 * 3. Ejecutar este proceso.
 * 4. Retirar la llave anterior y desplegar.
 *
 * Es idempotente y se puede reanudar si se interrumpe. Un dato que no se puede descifrar
 * (alterado, o cifrado con una llave que ya no está en el llavero) detiene el proceso con
 * `DecryptionError`: los usuarios ya procesados quedan re-cifrados.
 *
 * @param deps - Repositorio, codec y logger.
 * @param deps.repository - Repositorio de usuarios.
 * @param deps.codec - Codec con el llavero actual.
 * @param deps.logger - Logger para el progreso.
 * @returns Cuántos usuarios se revisaron y cuántos se actualizaron.
 * @throws {DecryptionError} Si algún dato no se puede descifrar con el llavero actual.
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
