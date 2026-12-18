/**
 * @file Persistencia de refresh tokens: contrato e implementación en MongoDB.
 */
import { ObjectId, type Collection, type Db } from 'mongodb';
import { COLLECTIONS } from '../../db/collections.js';

/**
 * Motivo por el que un refresh token dejó de estar vigente.
 *
 * - `rotated`: se cambió por uno nuevo. Si vuelve a aparecer, alguien más tiene una copia.
 * - `logout`: el cliente cerró esa sesión.
 * - `revoked`: se revocó desde el servidor (familia, logout global, baja o cambio de sesión).
 */
export type RevocationReason = 'rotated' | 'logout' | 'revoked';

/** Refresh token persistido. Sólo se guarda su hash. */
export interface RefreshTokenRecord {
  /** SHA-256 del token. */
  tokenHash: string;
  /** Dueño del token. */
  userId: string;
  /** Familia: todos los tokens que salen de un mismo login por rotación. */
  familyId: string;
  /**
   * `tokenVersion` del usuario al emitir el token. Si el usuario cambia de versión
   * (contraseña, rol, estatus o logout global), el token deja de servir aunque su
   * revocación haya llegado tarde por una carrera.
   */
  tokenVersion: number;
  /** Vencimiento; un índice TTL borra el documento después de esta fecha. */
  expiresAt: Date;
  /** Emisión. */
  createdAt: Date;
  /** Momento en que se usó o revocó; `null` mientras siga vigente. */
  revokedAt: Date | null;
  /** Motivo de la revocación; ausente mientras siga vigente. */
  revokedReason?: RevocationReason;
  /**
   * Momento en que se revocó la familia completa. Se marca en todos sus tokens, también
   * en los ya usados, para que un sucesor insertado después de la revocación pueda
   * detectarla.
   */
  familyRevokedAt?: Date;
}

/** Contrato de acceso a los refresh tokens. */
export interface RefreshTokenRepository {
  /**
   * Guarda un token nuevo.
   *
   * @param record - Token a guardar.
   * @returns Una promesa que se cumple al guardar.
   */
  insert(record: RefreshTokenRecord): Promise<void>;
  /**
   * Marca un token vigente, no vencido y de una familia no revocada como usado, de forma
   * atómica.
   *
   * @param tokenHash - Hash del token presentado.
   * @param now - Momento del uso.
   * @param reason - Para qué se usa: rotarlo o cerrar su sesión.
   * @returns El token tal como estaba antes de marcarlo, o `null` si no existía, venció o ya se había usado.
   */
  consume(
    tokenHash: string,
    now: Date,
    reason: Extract<RevocationReason, 'rotated' | 'logout'>,
  ): Promise<RefreshTokenRecord | null>;
  /**
   * Busca un token sin importar si está vigente.
   *
   * @param tokenHash - Hash del token.
   * @returns El token, o `null` si no existe.
   */
  findByHash(tokenHash: string): Promise<RefreshTokenRecord | null>;
  /**
   * Revoca todos los tokens vigentes de una familia y marca la familia como revocada.
   *
   * @param familyId - Familia a revocar.
   * @returns Una promesa que se cumple al revocar.
   */
  revokeFamily(familyId: string): Promise<void>;
  /**
   * Indica si la familia se revocó completa.
   *
   * @param familyId - Familia a consultar.
   * @returns `true` si alguno de sus tokens tiene la marca de familia revocada.
   */
  isFamilyRevoked(familyId: string): Promise<boolean>;
  /**
   * Revoca todos los tokens vigentes de un usuario.
   *
   * @param userId - Usuario cuyas sesiones se cierran.
   * @returns Una promesa que se cumple al revocar.
   */
  revokeAllForUser(userId: string): Promise<void>;
}

/** Documento de refresh token en MongoDB. */
type RefreshTokenDocument = RefreshTokenRecord & { _id: ObjectId };

/**
 * Quita el `_id` de MongoDB del documento.
 *
 * @param doc - Documento leído.
 * @returns El registro de dominio.
 */
function toRecord(doc: RefreshTokenDocument): RefreshTokenRecord {
  const { _id, ...record } = doc;
  return record;
}

/** Repositorio de refresh tokens sobre MongoDB / Amazon DocumentDB. */
export class MongoRefreshTokenRepository implements RefreshTokenRepository {
  private readonly collection: Collection<RefreshTokenDocument>;

  /**
   * Crea el repositorio.
   *
   * @param db - Base de datos del servicio.
   */
  constructor(db: Db) {
    this.collection = db.collection<RefreshTokenDocument>(COLLECTIONS.refreshTokens);
  }

  /**
   * Guarda un token nuevo.
   *
   * @param record - Token a guardar.
   * @returns Una promesa que se cumple al guardar.
   */
  async insert(record: RefreshTokenRecord): Promise<void> {
    await this.collection.insertOne({ ...record, _id: new ObjectId() });
  }

  /**
   * Marca un token vigente como usado con `findOneAndUpdate`, de modo que dos peticiones
   * simultáneas con el mismo token no puedan rotarlo dos veces.
   *
   * @param tokenHash - Hash del token presentado.
   * @param now - Momento del uso.
   * @param reason - Para qué se usa: rotarlo o cerrar su sesión.
   * @returns El token antes de marcarlo, o `null` si no existía, venció o ya se había usado.
   */
  async consume(
    tokenHash: string,
    now: Date,
    reason: Extract<RevocationReason, 'rotated' | 'logout'>,
  ): Promise<RefreshTokenRecord | null> {
    const doc = await this.collection.findOneAndUpdate(
      { tokenHash, revokedAt: null, expiresAt: { $gt: now }, familyRevokedAt: { $exists: false } },
      { $set: { revokedAt: now, revokedReason: reason } },
      { returnDocument: 'before' },
    );
    return doc ? toRecord(doc) : null;
  }

  /**
   * Busca un token sin importar si está vigente.
   *
   * @param tokenHash - Hash del token.
   * @returns El token, o `null` si no existe.
   */
  async findByHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const doc = await this.collection.findOne({ tokenHash });
    return doc ? toRecord(doc) : null;
  }

  /**
   * Revoca todos los tokens vigentes de una familia y marca la familia como revocada.
   *
   * @param familyId - Familia a revocar.
   * @returns Una promesa que se cumple al revocar.
   */
  async revokeFamily(familyId: string): Promise<void> {
    const now = new Date();
    // La marca va primero: un sucesor insertado entre ambos pasos ya la ve al comprobarla,
    // y `consume` no acepta ningún token marcado.
    await this.collection.updateMany({ familyId }, { $set: { familyRevokedAt: now } });
    await this.collection.updateMany(
      { familyId, revokedAt: null },
      { $set: { revokedAt: now, revokedReason: 'revoked' } },
    );
  }

  /**
   * Indica si la familia se revocó completa.
   *
   * @param familyId - Familia a consultar.
   * @returns `true` si alguno de sus tokens tiene la marca de familia revocada.
   */
  async isFamilyRevoked(familyId: string): Promise<boolean> {
    const doc = await this.collection.findOne(
      { familyId, familyRevokedAt: { $exists: true } },
      { projection: { _id: 1 } },
    );
    return doc !== null;
  }

  /**
   * Revoca todos los tokens vigentes de un usuario.
   *
   * @param userId - Usuario cuyas sesiones se cierran.
   * @returns Una promesa que se cumple al revocar.
   */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.collection.updateMany(
      { userId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: 'revoked' } },
    );
  }
}
