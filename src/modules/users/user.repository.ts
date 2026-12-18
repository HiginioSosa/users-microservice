/**
 * @file Persistencia de usuarios: contrato del repositorio y su implementación en MongoDB.
 *
 * El contrato trabaja con ids en texto y con {@link UserRecord}; ni el servicio ni las
 * pruebas dependen de `ObjectId` ni del driver.
 */
import { MongoServerError, ObjectId, type Collection, type Db, type Filter } from 'mongodb';
import { COLLECTIONS } from '../../db/collections.js';
import { ConflictError } from '../../shared/errors.js';
import type { EncryptedColumns, Estatus, UserRecord } from './user.types.js';

/** Campos opcionales que una actualización puede eliminar. */
export type RemovableUserField = 'telefonoEnc' | 'curpEnc' | 'codigoPostal' | 'estado';

/** Cambios que se aplican a un usuario en una sola operación atómica. */
export interface UserChanges {
  /** Campos que se asignan. */
  set: Partial<Omit<UserRecord, 'id' | 'createdAt' | 'tokenVersion'>>;
  /** Campos que se eliminan del documento. */
  unset?: RemovableUserField[];
  /** Incrementa `tokenVersion` e invalida los JWT emitidos. */
  bumpTokenVersion?: boolean;
}

/** Contrato de acceso a los usuarios. */
export interface UserRepository {
  /**
   * Genera un id nuevo antes de insertar; se necesita para cifrar con el id como contexto.
   *
   * @returns Un ObjectId en hexadecimal.
   */
  newId(): string;
  /**
   * Inserta un usuario.
   *
   * @param record - Usuario completo.
   * @returns Una promesa que se cumple al insertar.
   * @throws {ConflictError} Si el email ya está registrado.
   */
  insert(record: UserRecord): Promise<void>;
  /**
   * Busca un usuario por id.
   *
   * @param id - Id en hexadecimal.
   * @returns El usuario, o `null` si no existe o el id no es válido.
   */
  findById(id: string): Promise<UserRecord | null>;
  /**
   * Busca un usuario por el índice ciego de su email.
   *
   * @param emailHash - HMAC del email normalizado.
   * @returns El usuario, o `null` si no existe.
   */
  findByEmailHash(emailHash: string): Promise<UserRecord | null>;
  /**
   * Lista usuarios ordenados del más reciente al más antiguo.
   *
   * @param filter - Filtro del listado.
   * @param filter.estatus - Estatus que deben tener los usuarios; sin valor, todos.
   * @param skip - Elementos que se saltan.
   * @param limit - Elementos que se devuelven.
   * @returns La página y el total que cumple el filtro.
   */
  list(
    filter: { estatus?: Estatus | undefined },
    skip: number,
    limit: number,
  ): Promise<{ items: UserRecord[]; total: number }>;
  /**
   * Aplica cambios y devuelve el usuario actualizado.
   *
   * @param id - Id del usuario.
   * @param changes - Cambios a aplicar.
   * @returns El usuario después del cambio, o `null` si no existe.
   * @throws {ConflictError} Si el nuevo email ya está registrado.
   */
  update(id: string, changes: UserChanges): Promise<UserRecord | null>;
  /**
   * Reserva un intento de login de forma atómica, antes de verificar la contraseña.
   *
   * Incrementa el contador sólo si la cuenta no está bloqueada en `now`. Como el conteo
   * ocurre antes de la verificación, varias peticiones simultáneas no pueden superar el
   * máximo de intentos.
   *
   * @param id - Id del usuario.
   * @param now - Momento del intento.
   * @returns El número de intento reservado, o `null` si la cuenta está bloqueada.
   */
  reserveLoginAttempt(id: string, now: Date): Promise<number | null>;
  /**
   * Reemplaza campos cifrados sólo si siguen con el valor que se leyó.
   *
   * Lo usa el re-cifrado, que corre mientras la API atiende: si un cambio llega entre la
   * lectura y la escritura, la escritura no ocurre y el cambio no se pierde.
   *
   * @param id - Id del usuario.
   * @param expected - Valor leído de cada campo que se reemplaza.
   * @param next - Valor nuevo de esos mismos campos.
   * @returns `true` si se escribió; `false` si el usuario ya no existe o algún campo cambió.
   */
  replaceEncryptedFields(
    id: string,
    expected: EncryptedColumns,
    next: EncryptedColumns,
  ): Promise<boolean>;
  /**
   * Bloquea la cuenta hasta la fecha indicada y reinicia el contador de intentos.
   *
   * @param id - Id del usuario.
   * @param lockUntil - Fin del bloqueo.
   * @returns Una promesa que se cumple al bloquear.
   */
  lockAccount(id: string, lockUntil: Date): Promise<void>;
  /**
   * Reinicia el contador de intentos tras un login correcto, salvo que la cuenta se haya
   * bloqueado mientras tanto.
   *
   * @param id - Id del usuario.
   * @param now - Momento del login.
   * @returns Una promesa que se cumple al actualizar.
   */
  resetFailedLogins(id: string, now: Date): Promise<void>;
  /**
   * Recorre todos los usuarios; se usa para re-cifrar al rotar la llave.
   *
   * @returns Un iterador asíncrono de usuarios.
   */
  findAll(): AsyncIterable<UserRecord>;
}

/** Documento de usuario en MongoDB. */
type UserDocument = Omit<UserRecord, 'id'> & { _id: ObjectId };

/**
 * Convierte un documento de MongoDB al registro de dominio.
 *
 * @param doc - Documento leído de la colección.
 * @returns El registro con el id en texto.
 */
function toRecord(doc: UserDocument): UserRecord {
  const { _id, ...rest } = doc;
  return { ...rest, id: _id.toHexString() };
}

/**
 * Indica si un error del driver es una violación de índice único.
 *
 * @param error - Error capturado.
 * @returns `true` si es el código 11000 (duplicate key).
 */
function isDuplicateKey(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === 11000;
}

/** Repositorio de usuarios sobre MongoDB / Amazon DocumentDB. */
export class MongoUserRepository implements UserRepository {
  private readonly collection: Collection<UserDocument>;

  /**
   * Crea el repositorio.
   *
   * @param db - Base de datos del servicio.
   */
  constructor(db: Db) {
    this.collection = db.collection<UserDocument>(COLLECTIONS.users);
  }

  /**
   * Genera un id nuevo.
   *
   * @returns Un ObjectId en hexadecimal.
   */
  newId(): string {
    return new ObjectId().toHexString();
  }

  /**
   * Inserta un usuario.
   *
   * @param record - Usuario completo.
   * @returns Una promesa que se cumple al insertar.
   * @throws {ConflictError} Si el email ya está registrado.
   */
  async insert(record: UserRecord): Promise<void> {
    const { id, ...rest } = record;
    try {
      await this.collection.insertOne({ ...rest, _id: new ObjectId(id) });
    } catch (error) {
      if (isDuplicateKey(error))
        throw new ConflictError('El email ya está registrado', 'email_taken');
      throw error;
    }
  }

  /**
   * Busca un usuario por id.
   *
   * @param id - Id en hexadecimal.
   * @returns El usuario, o `null` si no existe o el id no es válido.
   */
  async findById(id: string): Promise<UserRecord | null> {
    if (!ObjectId.isValid(id)) return null;
    const doc = await this.collection.findOne({ _id: new ObjectId(id) });
    return doc ? toRecord(doc) : null;
  }

  /**
   * Busca un usuario por el índice ciego de su email.
   *
   * @param emailHash - HMAC del email normalizado.
   * @returns El usuario, o `null` si no existe.
   */
  async findByEmailHash(emailHash: string): Promise<UserRecord | null> {
    const doc = await this.collection.findOne({ emailHash });
    return doc ? toRecord(doc) : null;
  }

  /**
   * Lista usuarios ordenados del más reciente al más antiguo.
   *
   * El orden incluye `_id` como desempate para que la paginación sea estable.
   *
   * @param filter - Filtro del listado.
   * @param filter.estatus - Estatus que deben tener los usuarios; sin valor, todos.
   * @param skip - Elementos que se saltan.
   * @param limit - Elementos que se devuelven.
   * @returns La página y el total que cumple el filtro.
   */
  async list(
    filter: { estatus?: Estatus | undefined },
    skip: number,
    limit: number,
  ): Promise<{ items: UserRecord[]; total: number }> {
    const query: Filter<UserDocument> = filter.estatus ? { estatus: filter.estatus } : {};
    const [docs, total] = await Promise.all([
      this.collection
        .find(query)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      this.collection.countDocuments(query),
    ]);
    return { items: docs.map(toRecord), total };
  }

  /**
   * Aplica cambios y devuelve el usuario actualizado.
   *
   * @param id - Id del usuario.
   * @param changes - Cambios a aplicar.
   * @returns El usuario después del cambio, o `null` si no existe.
   * @throws {ConflictError} Si el nuevo email ya está registrado.
   */
  async update(id: string, changes: UserChanges): Promise<UserRecord | null> {
    if (!ObjectId.isValid(id)) return null;
    const update: Record<string, Record<string, unknown>> = { $set: { ...changes.set } };
    if (changes.unset && changes.unset.length > 0) {
      update.$unset = Object.fromEntries(changes.unset.map((field) => [field, '']));
    }
    if (changes.bumpTokenVersion) {
      update.$inc = { tokenVersion: 1 };
    }
    try {
      const doc = await this.collection.findOneAndUpdate({ _id: new ObjectId(id) }, update, {
        returnDocument: 'after',
      });
      return doc ? toRecord(doc) : null;
    } catch (error) {
      if (isDuplicateKey(error))
        throw new ConflictError('El email ya está registrado', 'email_taken');
      throw error;
    }
  }

  /**
   * Reserva un intento de login con un `findOneAndUpdate` condicionado a que la cuenta no
   * esté bloqueada.
   *
   * @param id - Id del usuario.
   * @param now - Momento del intento.
   * @returns El número de intento reservado, o `null` si la cuenta está bloqueada.
   */
  async reserveLoginAttempt(id: string, now: Date): Promise<number | null> {
    const doc = await this.collection.findOneAndUpdate(
      { _id: new ObjectId(id), $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }] },
      { $inc: { failedLoginAttempts: 1 } },
      { returnDocument: 'after', projection: { failedLoginAttempts: 1 } },
    );
    return doc ? doc.failedLoginAttempts : null;
  }

  /**
   * Bloquea la cuenta hasta la fecha indicada y reinicia el contador de intentos.
   *
   * @param id - Id del usuario.
   * @param lockUntil - Fin del bloqueo.
   * @returns Una promesa que se cumple al bloquear.
   */
  async lockAccount(id: string, lockUntil: Date): Promise<void> {
    await this.collection.updateOne(
      { _id: new ObjectId(id) },
      { $set: { lockUntil, failedLoginAttempts: 0 } },
    );
  }

  /**
   * Reinicia el contador de intentos tras un login correcto, salvo que la cuenta se haya
   * bloqueado mientras tanto.
   *
   * @param id - Id del usuario.
   * @param now - Momento del login.
   * @returns Una promesa que se cumple al actualizar.
   */
  async resetFailedLogins(id: string, now: Date): Promise<void> {
    await this.collection.updateOne(
      { _id: new ObjectId(id), $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }] },
      { $set: { failedLoginAttempts: 0, lockUntil: null } },
    );
  }

  /**
   * Reemplaza campos cifrados sólo si siguen con el valor que se leyó.
   *
   * Lo usa el re-cifrado, que corre mientras la API atiende: si un cambio llega entre la
   * lectura y la escritura, la escritura no ocurre y el cambio no se pierde.
   *
   * @param id - Id del usuario.
   * @param expected - Valor leído de cada campo que se reemplaza.
   * @param next - Valor nuevo de esos mismos campos.
   * @returns `true` si se escribió; `false` si el usuario ya no existe o algún campo cambió.
   */
  async replaceEncryptedFields(
    id: string,
    expected: EncryptedColumns,
    next: EncryptedColumns,
  ): Promise<boolean> {
    if (!ObjectId.isValid(id)) return false;
    const result = await this.collection.updateOne(
      { _id: new ObjectId(id), ...expected },
      { $set: { ...next } },
    );
    return result.matchedCount === 1;
  }

  /**
   * Recorre todos los usuarios con un cursor, sin cargarlos todos en memoria.
   *
   * @yields Cada usuario, en orden de id.
   * @returns Un iterador asíncrono que se agota al recorrer la colección.
   */
  async *findAll(): AsyncIterable<UserRecord> {
    for await (const doc of this.collection.find({}).sort({ _id: 1 })) {
      yield toRecord(doc);
    }
  }
}
