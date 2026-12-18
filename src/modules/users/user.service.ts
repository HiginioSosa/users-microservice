/**
 * @file Lógica de negocio de usuarios, independiente de Express, Lambda y MongoDB.
 */
import type { PasswordHasher } from '../../shared/crypto/password-hasher.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.js';
import type { Logger } from '../../shared/logger.js';
import type { PostalCodeValidator } from '../integrations/postal-code.client.js';
import type { UserCodec } from './user.codec.js';
import type { RemovableUserField, UserChanges, UserRepository } from './user.repository.js';
import type { CreateUserInput, ListUsersQuery, UpdateUserInput } from './user.schemas.js';
import type { Actor, Page, PublicUser, UserRecord } from './user.types.js';

/** Revoca las sesiones (refresh tokens) de un usuario. */
export interface SessionRevoker {
  /**
   * Revoca todos los refresh tokens vigentes del usuario.
   *
   * @param userId - Id del usuario.
   * @returns Una promesa que se cumple al revocar.
   */
  revokeAllForUser(userId: string): Promise<void>;
}

/** Dependencias del servicio de usuarios. */
export interface UserServiceDeps {
  /** Persistencia de usuarios. */
  repository: UserRepository;
  /** Cifrado e índice ciego de datos personales. */
  codec: UserCodec;
  /** Hash de contraseñas. */
  hasher: PasswordHasher;
  /** Validación de códigos postales contra la API externa. */
  postalCodes: PostalCodeValidator;
  /** Revocación de refresh tokens. */
  sessions: SessionRevoker;
  /** Logger para eventos de auditoría. */
  logger: Logger;
  /** Bloqueo por intentos fallidos, compartido con el login. */
  lockout: { maxFailedLogins: number; lockoutMinutes: number };
  /** Reloj; se sustituye en pruebas. */
  now?: () => Date;
}

/**
 * Casos de uso de usuarios: alta, consulta, listado, actualización y baja.
 *
 * Además de las reglas de cada operación, repite las reglas de acceso que ya aplican las
 * rutas (ADMIN o el propio usuario): si mañana otra entrada llama al servicio, las reglas
 * siguen vigentes. Los ids se normalizan a minúsculas al entrar: MongoDB acepta un
 * ObjectId en cualquier capitalización, pero las reglas "sobre sí mismo" comparan texto.
 */
export class UserService {
  private readonly now: () => Date;

  /**
   * Crea el servicio.
   *
   * @param deps - Dependencias del servicio.
   */
  constructor(private readonly deps: UserServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * Da de alta un usuario con sus datos personales cifrados.
   *
   * @param input - Datos validados del alta.
   * @returns El usuario creado, sin contraseña.
   * @throws {ConflictError} Si el email ya está registrado.
   * @throws {ValidationError} Si el código postal no existe.
   * @throws {ServiceUnavailableError} Si la API de códigos postales falla en modo `strict`.
   */
  async create(input: CreateUserInput): Promise<PublicUser> {
    const { repository, codec, hasher } = this.deps;
    const emailHash = codec.emailHash(input.email);
    if (await repository.findByEmailHash(emailHash)) {
      throw new ConflictError('El email ya está registrado', 'email_taken');
    }
    const postal = input.codigoPostal
      ? await this.deps.postalCodes.validate(input.codigoPostal)
      : {};

    const id = repository.newId();
    const now = this.now();
    const record: UserRecord = {
      id,
      nombre: input.nombre,
      emailEnc: codec.encrypt('email', id, input.email),
      emailHash,
      telefonoEnc: input.telefono ? codec.encrypt('telefono', id, input.telefono) : undefined,
      curpEnc: input.curp ? codec.encrypt('curp', id, input.curp) : undefined,
      codigoPostal: input.codigoPostal,
      estado: postal.estado,
      passwordHash: await hasher.hash(input.password),
      rol: input.rol,
      estatus: input.estatus,
      tokenVersion: 0,
      failedLoginAttempts: 0,
      lockUntil: null,
      deletedAt: input.estatus === 'INACTIVO' ? now : null,
      createdAt: now,
      updatedAt: now,
    };
    await repository.insert(stripUndefined(record));
    this.deps.logger.info({ event: 'user.created', userId: id, rol: record.rol }, 'Usuario creado');
    return codec.toPublic(record);
  }

  /**
   * Consulta un usuario por id.
   *
   * @param actor - Usuario autenticado.
   * @param rawId - Id del usuario consultado, en cualquier capitalización.
   * @returns El usuario con sus datos descifrados.
   * @throws {ForbiddenError} Si un USER consulta a otro usuario.
   * @throws {NotFoundError} Si el usuario no existe.
   */
  async getById(actor: Actor, rawId: string): Promise<PublicUser> {
    const id = normalizeId(rawId);
    this.assertAdminOrSelf(actor, id);
    const record = await this.deps.repository.findById(id);
    if (!record) throw new NotFoundError('Usuario no encontrado');
    return this.deps.codec.toPublic(record);
  }

  /**
   * Lista usuarios con paginación y filtro opcional por estatus.
   *
   * @param query - Página, tamaño y estatus validados.
   * @returns La página de usuarios y sus metadatos.
   */
  async list(query: ListUsersQuery): Promise<Page<PublicUser>> {
    const { page, limit, estatus } = query;
    const { items, total } = await this.deps.repository.list(
      { estatus },
      (page - 1) * limit,
      limit,
    );
    return {
      data: items.map((record) => this.deps.codec.toPublic(record)),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Actualiza parcialmente un usuario.
   *
   * Reglas:
   * - Un USER sólo se modifica a sí mismo y no puede cambiar su rol ni su estatus.
   * - Un ADMIN no puede cambiar su propio rol ni su estatus: evita quedarse sin
   *   administradores por error.
   * - Quien cambia su propia contraseña o su email debe enviar la contraseña actual
   *   (`currentPassword`). Cada intento fallido cuenta para el bloqueo de cuenta, igual
   *   que en el login, para que un token robado no sirva para adivinarla.
   * - Cambiar contraseña, rol o estatus invalida los tokens emitidos y las sesiones.
   * - `null` en `telefono`, `curp` o `codigoPostal` elimina el dato.
   *
   * @param actor - Usuario autenticado.
   * @param rawId - Id del usuario que se modifica, en cualquier capitalización.
   * @param input - Campos validados a modificar.
   * @returns El usuario actualizado.
   * @throws {ForbiddenError} Si la regla de acceso o de rol lo impide.
   * @throws {NotFoundError} Si el usuario no existe.
   * @throws {ValidationError} Si falta o no coincide la contraseña actual, o el código postal no existe.
   * @throws {ConflictError} Si el nuevo email ya está registrado o un ADMIN cambia su propio rol o estatus.
   */
  async update(actor: Actor, rawId: string, input: UpdateUserInput): Promise<PublicUser> {
    const id = normalizeId(rawId);
    this.assertAdminOrSelf(actor, id);
    const { repository, codec, hasher } = this.deps;
    const current = await repository.findById(id);
    if (!current) throw new NotFoundError('Usuario no encontrado');

    const isSelf = actor.id === id;
    const changesRol = input.rol !== undefined && input.rol !== current.rol;
    const changesEstatus = input.estatus !== undefined && input.estatus !== current.estatus;
    if (actor.rol !== 'ADMIN' && changesRol) {
      throw new ForbiddenError('Un usuario no puede cambiar su propio rol');
    }
    if (actor.rol !== 'ADMIN' && changesEstatus) {
      throw new ForbiddenError('Un usuario no puede cambiar su propio estatus');
    }
    if (actor.rol === 'ADMIN' && isSelf && (changesRol || changesEstatus)) {
      throw new ConflictError(
        'Un administrador no puede cambiar su propio rol ni su estatus',
        'self_role_change',
      );
    }

    const newEmailHash = input.email === undefined ? undefined : codec.emailHash(input.email);
    const changesEmail = newEmailHash !== undefined && newEmailHash !== current.emailHash;
    if (isSelf && (input.password !== undefined || changesEmail)) {
      await this.verifyCurrentPassword(current, input.currentPassword);
    }

    const set: UserChanges['set'] = {};
    const unset: RemovableUserField[] = [];

    if (input.nombre !== undefined) set.nombre = input.nombre;
    if (changesEmail && input.email !== undefined) {
      const owner = await repository.findByEmailHash(newEmailHash);
      if (owner && owner.id !== id) {
        throw new ConflictError('El email ya está registrado', 'email_taken');
      }
      set.emailHash = newEmailHash;
      set.emailEnc = codec.encrypt('email', id, input.email);
    }
    if (input.telefono === null) unset.push('telefonoEnc');
    else if (input.telefono !== undefined)
      set.telefonoEnc = codec.encrypt('telefono', id, input.telefono);
    if (input.curp === null) unset.push('curpEnc');
    else if (input.curp !== undefined) set.curpEnc = codec.encrypt('curp', id, input.curp);
    if (input.codigoPostal === null) {
      unset.push('codigoPostal', 'estado');
    } else if (input.codigoPostal !== undefined && input.codigoPostal !== current.codigoPostal) {
      const postal = await this.deps.postalCodes.validate(input.codigoPostal);
      set.codigoPostal = input.codigoPostal;
      if (postal.estado) set.estado = postal.estado;
      else unset.push('estado');
    }

    let changesPassword = false;
    if (input.password !== undefined) {
      set.passwordHash = await hasher.hash(input.password);
      changesPassword = true;
    }
    if (changesRol && input.rol) set.rol = input.rol;
    if (changesEstatus && input.estatus) {
      set.estatus = input.estatus;
      set.deletedAt = input.estatus === 'INACTIVO' ? this.now() : null;
    }

    const invalidatesSessions = changesPassword || changesRol || changesEstatus;
    set.updatedAt = this.now();
    const updated = await repository.update(id, {
      set,
      unset,
      bumpTokenVersion: invalidatesSessions,
    });
    if (!updated) throw new NotFoundError('Usuario no encontrado');
    if (invalidatesSessions) await this.deps.sessions.revokeAllForUser(id);

    this.deps.logger.info(
      {
        event: 'user.updated',
        userId: id,
        actorId: actor.id,
        fields: Object.keys(input).filter((key) => key !== 'currentPassword'),
      },
      'Usuario actualizado',
    );
    return codec.toPublic(updated);
  }

  /**
   * Da de baja lógica a un usuario: estatus `INACTIVO`, fecha de baja y sesiones revocadas.
   *
   * La baja es idempotente: dar de baja a un usuario ya inactivo responde igual.
   *
   * @param actor - Administrador que ejecuta la baja.
   * @param rawId - Id del usuario, en cualquier capitalización.
   * @returns Una promesa que se cumple al dar de baja.
   * @throws {ForbiddenError} Si el actor no es ADMIN.
   * @throws {ConflictError} Si un ADMIN intenta darse de baja a sí mismo.
   * @throws {NotFoundError} Si el usuario no existe.
   */
  async remove(actor: Actor, rawId: string): Promise<void> {
    const id = normalizeId(rawId);
    if (actor.rol !== 'ADMIN') throw new ForbiddenError();
    if (actor.id === id) {
      throw new ConflictError('Un administrador no puede darse de baja a sí mismo', 'self_delete');
    }
    const current = await this.deps.repository.findById(id);
    if (!current) throw new NotFoundError('Usuario no encontrado');
    if (current.estatus === 'INACTIVO' && current.deletedAt) return;

    const now = this.now();
    await this.deps.repository.update(id, {
      set: { estatus: 'INACTIVO', deletedAt: now, updatedAt: now },
      bumpTokenVersion: true,
    });
    await this.deps.sessions.revokeAllForUser(id);
    this.deps.logger.info(
      { event: 'user.deleted', userId: id, actorId: actor.id },
      'Usuario dado de baja',
    );
  }

  /**
   * Verifica la contraseña actual del usuario con el mismo bloqueo que el login.
   *
   * El intento se reserva de forma atómica antes de comparar, así que peticiones
   * simultáneas no superan el máximo. Al llegar a él la cuenta queda bloqueada también
   * para iniciar sesión. Faltar la contraseña no cuenta como intento.
   *
   * @param user - Usuario que cambia sus datos.
   * @param candidate - Contraseña actual recibida, si se envió.
   * @returns Una promesa que se cumple si la contraseña es correcta.
   * @throws {ValidationError} Si falta, no coincide o la cuenta está bloqueada.
   */
  private async verifyCurrentPassword(
    user: UserRecord,
    candidate: string | undefined,
  ): Promise<void> {
    const { repository, hasher, lockout, logger } = this.deps;
    const rejection = new ValidationError([
      {
        path: 'body.currentPassword',
        message: 'La contraseña actual es obligatoria y debe ser correcta',
      },
    ]);
    if (candidate === undefined) throw rejection;

    const now = this.now();
    const lockUntil = new Date(now.getTime() + lockout.lockoutMinutes * 60_000);
    const attempt = await repository.reserveLoginAttempt(user.id, now);
    if (attempt === null || attempt > lockout.maxFailedLogins) {
      if (attempt !== null) await repository.lockAccount(user.id, lockUntil);
      logger.warn({ event: 'user.password_check.locked', userId: user.id }, 'Cuenta bloqueada');
      throw rejection;
    }
    if (!(await hasher.verify(candidate, user.passwordHash))) {
      const locked = attempt >= lockout.maxFailedLogins;
      if (locked) await repository.lockAccount(user.id, lockUntil);
      logger.warn(
        { event: locked ? 'auth.account.locked' : 'user.password_check.failed', userId: user.id },
        locked ? 'Cuenta bloqueada por intentos fallidos' : 'Contraseña actual incorrecta',
      );
      throw rejection;
    }
    await repository.resetFailedLogins(user.id, now);
  }

  /**
   * Exige que el actor sea ADMIN o el propio usuario.
   *
   * @param actor - Usuario autenticado.
   * @param id - Id del usuario afectado.
   * @throws {ForbiddenError} Si no se cumple.
   */
  private assertAdminOrSelf(actor: Actor, id: string): void {
    if (actor.rol !== 'ADMIN' && actor.id !== id) {
      throw new ForbiddenError('Sólo puedes acceder a tu propio usuario');
    }
  }
}

/**
 * Normaliza un id de usuario a minúsculas, la forma en que se emite en tokens y respuestas.
 *
 * @param id - Id recibido.
 * @returns El id en minúsculas.
 */
function normalizeId(id: string): string {
  return id.toLowerCase();
}

/**
 * Quita las propiedades `undefined` para no guardar campos vacíos en el documento.
 *
 * @param record - Registro a limpiar.
 * @returns El mismo registro sin propiedades `undefined`.
 */
function stripUndefined<T extends object>(record: T): T {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as T;
}
