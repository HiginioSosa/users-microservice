/**
 * @file Doble en memoria del repositorio de usuarios para las pruebas unitarias.
 */
import { randomBytes } from 'node:crypto';
import { ConflictError } from '../../src/shared/errors.js';
import type { UserChanges, UserRepository } from '../../src/modules/users/user.repository.js';
import type { EncryptedColumns, Estatus, UserRecord } from '../../src/modules/users/user.types.js';

/** Repositorio en memoria con el mismo contrato que el de MongoDB. */
export class InMemoryUserRepository implements UserRepository {
  /** Usuarios guardados por id, expuestos para inspeccionarlos en las pruebas. */
  readonly records = new Map<string, UserRecord>();

  /**
   * Genera un id con el formato de un ObjectId.
   *
   * @returns 24 caracteres hexadecimales aleatorios.
   */
  newId(): string {
    return randomBytes(12).toString('hex');
  }

  /**
   * Guarda el usuario como lo haría el índice único de `emailHash`.
   *
   * @param record - Usuario que se guarda.
   * @returns Una promesa que se rechaza con `email_taken` si el índice ciego ya existe.
   */
  insert(record: UserRecord): Promise<void> {
    if ([...this.records.values()].some((r) => r.emailHash === record.emailHash)) {
      return Promise.reject(new ConflictError('El email ya está registrado', 'email_taken'));
    }
    this.records.set(record.id, structuredClone(record));
    return Promise.resolve();
  }

  /**
   * Busca un usuario por id.
   *
   * @param id - Id del usuario.
   * @returns Una copia del usuario, o `null` si no existe.
   */
  findById(id: string): Promise<UserRecord | null> {
    const record = this.records.get(id);
    return Promise.resolve(record ? structuredClone(record) : null);
  }

  /**
   * Busca un usuario por el índice ciego de su email.
   *
   * @param emailHash - HMAC del email normalizado.
   * @returns Una copia del usuario, o `null` si no existe.
   */
  findByEmailHash(emailHash: string): Promise<UserRecord | null> {
    const record = [...this.records.values()].find((r) => r.emailHash === emailHash);
    return Promise.resolve(record ? structuredClone(record) : null);
  }

  /**
   * Pagina con el mismo orden que MongoDB: `createdAt` descendente y desempate por id.
   *
   * @param filter - Filtro opcional.
   * @param filter.estatus - Estatus a filtrar.
   * @param skip - Registros que se saltan.
   * @param limit - Tamaño de la página.
   * @returns La página y el total que cumple el filtro.
   */
  list(filter: { estatus?: Estatus }, skip: number, limit: number) {
    const all = [...this.records.values()]
      .filter((r) => !filter.estatus || r.estatus === filter.estatus)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
    return Promise.resolve({
      items: all.slice(skip, skip + limit).map((r) => structuredClone(r)),
      total: all.length,
    });
  }

  /**
   * Aplica `$set`, `$unset` y el incremento de `tokenVersion`.
   *
   * @param id - Id del usuario.
   * @param changes - Cambios a aplicar.
   * @returns El usuario actualizado, o `null` si no existe.
   */
  update(id: string, changes: UserChanges): Promise<UserRecord | null> {
    const record = this.records.get(id);
    if (!record) return Promise.resolve(null);
    const next: UserRecord = { ...record, ...changes.set };
    for (const field of changes.unset ?? []) next[field] = undefined;
    if (changes.bumpTokenVersion) next.tokenVersion += 1;
    this.records.set(id, next);
    return Promise.resolve(structuredClone(next));
  }

  /**
   * Reemplaza campos cifrados sólo si siguen con el valor leído.
   *
   * @param id - Id del usuario.
   * @param expected - Valor leído de cada campo.
   * @param next - Valor nuevo de esos campos.
   * @returns `true` si se escribió.
   */
  replaceEncryptedFields(
    id: string,
    expected: EncryptedColumns,
    next: EncryptedColumns,
  ): Promise<boolean> {
    const record = this.records.get(id);
    const matches =
      record !== undefined &&
      (Object.keys(expected) as (keyof EncryptedColumns)[]).every(
        (column) => record[column] === expected[column],
      );
    if (!record || !matches) return Promise.resolve(false);
    this.records.set(id, { ...record, ...next });
    return Promise.resolve(true);
  }

  /**
   * Suma un intento fallido salvo que la cuenta esté bloqueada.
   *
   * @param id - Id del usuario.
   * @param now - Momento del intento.
   * @returns El número de intentos, o `null` si la cuenta está bloqueada.
   */
  reserveLoginAttempt(id: string, now: Date): Promise<number | null> {
    const record = this.records.get(id);
    if (!record || (record.lockUntil && record.lockUntil > now)) return Promise.resolve(null);
    record.failedLoginAttempts += 1;
    return Promise.resolve(record.failedLoginAttempts);
  }

  /**
   * Bloquea la cuenta y reinicia el contador.
   *
   * @param id - Id del usuario.
   * @param lockUntil - Fin del bloqueo.
   * @returns Una promesa que se cumple al bloquear.
   */
  lockAccount(id: string, lockUntil: Date): Promise<void> {
    const record = this.records.get(id);
    if (record) {
      record.lockUntil = lockUntil;
      record.failedLoginAttempts = 0;
    }
    return Promise.resolve();
  }

  /**
   * Reinicia el contador si la cuenta no está bloqueada.
   *
   * @param id - Id del usuario.
   * @param now - Momento del login.
   * @returns Una promesa que se cumple al actualizar.
   */
  resetFailedLogins(id: string, now: Date): Promise<void> {
    const record = this.records.get(id);
    if (record && !(record.lockUntil && record.lockUntil > now)) {
      record.failedLoginAttempts = 0;
      record.lockUntil = null;
    }
    return Promise.resolve();
  }

  /**
   * Recorre copias de todos los usuarios.
   *
   * @yields Cada usuario.
   * @returns Un iterador asíncrono de usuarios.
   */
  async *findAll(): AsyncIterable<UserRecord> {
    for (const record of [...this.records.values()]) {
      await Promise.resolve();
      yield structuredClone(record);
    }
  }
}
