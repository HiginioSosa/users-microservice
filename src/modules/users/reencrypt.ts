/**
 * @file Re-cifrado de datos personales tras rotar la llave de cifrado.
 */
import type { Logger } from '../../shared/logger.js';
import type { UserCodec } from './user.codec.js';
import type { UserRepository } from './user.repository.js';
import type { EncryptedColumns, UserRecord } from './user.types.js';

/** Resumen del re-cifrado. */
export interface ReencryptResult {
  /** Usuarios revisados. */
  scanned: number;
  /** Usuarios con al menos un campo re-cifrado. */
  updated: number;
  /**
   * Usuarios que cambiaron en cada uno de los intentos y quedaron sin re-cifrar. Una
   * segunda ejecución los toma.
   */
  skipped: number;
}

/** Intentos por usuario cuando sus datos cambian entre la lectura y la escritura. */
const MAX_ATTEMPTS = 3;

/** Dependencias del re-cifrado. */
interface ReencryptDeps {
  /** Repositorio de usuarios. */
  repository: UserRepository;
  /** Codec con el llavero actual. */
  codec: UserCodec;
  /** Logger para el progreso. */
  logger: Logger;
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
 * Corre con la API en línea: cada escritura está condicionada a que los campos sigan como
 * se leyeron, así que un cambio que llegue en medio no se pierde (se vuelve a leer el
 * usuario y se reintenta). Es idempotente y se puede reanudar si se interrumpe. Un dato
 * que no se puede descifrar (alterado, o cifrado con una llave que ya no está en el
 * llavero) detiene el proceso con `DecryptionError`: los usuarios ya procesados quedan
 * re-cifrados.
 *
 * @param deps - Repositorio, codec y logger.
 * @returns Cuántos usuarios se revisaron, se actualizaron y se omitieron.
 * @throws {DecryptionError} Si algún dato no se puede descifrar con el llavero actual.
 */
export async function reencryptAllUsers(deps: ReencryptDeps): Promise<ReencryptResult> {
  const result: ReencryptResult = { scanned: 0, updated: 0, skipped: 0 };
  for await (const record of deps.repository.findAll()) {
    result.scanned += 1;
    const outcome = await reencryptUser(deps, record);
    if (outcome === 'updated') result.updated += 1;
    if (outcome === 'skipped') result.skipped += 1;
  }
  deps.logger.info({ event: 'keys.reencrypted', ...result }, 'Re-cifrado terminado');
  return result;
}

/**
 * Re-cifra un usuario, reintentando si sus datos cambian mientras tanto.
 *
 * @param deps - Repositorio, codec y logger.
 * @param listed - Usuario tal como lo devolvió el recorrido.
 * @returns `updated` si se re-cifró, `current` si ya estaba al día o dejó de existir, y
 *   `skipped` si cambió en todos los intentos.
 * @throws {DecryptionError} Si algún dato no se puede descifrar con el llavero actual.
 */
async function reencryptUser(
  deps: ReencryptDeps,
  listed: UserRecord,
): Promise<'updated' | 'current' | 'skipped'> {
  let record: UserRecord | null = listed;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (!record) return 'current';
    const next = deps.codec.reencrypt(record);
    if (!next) return 'current';
    const expected: EncryptedColumns = {};
    for (const column of Object.keys(next) as (keyof EncryptedColumns)[]) {
      expected[column] = record[column];
    }
    if (await deps.repository.replaceEncryptedFields(record.id, expected, next)) {
      return 'updated';
    }
    record = await deps.repository.findById(record.id);
  }
  deps.logger.warn(
    { event: 'keys.reencrypt.skipped', userId: listed.id },
    'El usuario cambió durante el re-cifrado; se omite',
  );
  return 'skipped';
}
