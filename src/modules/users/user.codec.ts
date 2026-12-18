/**
 * @file Traducción entre el usuario persistido (cifrado) y el usuario público (en claro).
 */
import type { BlindIndex } from '../../shared/crypto/blind-index.js';
import type { FieldCipher } from '../../shared/crypto/field-cipher.js';
import type { PublicUser, UserRecord } from './user.types.js';

/** Campos personales que se guardan cifrados. */
export type EncryptedField = 'email' | 'telefono' | 'curp';

/**
 * Cifra, descifra e indexa los datos personales de un usuario.
 *
 * El contexto autenticado de cada campo es `users.<campo>:<id>`: un cifrado no se puede
 * copiar a otro campo ni a otro usuario sin que la verificación falle.
 */
export class UserCodec {
  /**
   * Crea el codec.
   *
   * @param cipher - Cifrador AES-256-GCM.
   * @param blindIndex - Calculador del índice ciego del email.
   */
  constructor(
    private readonly cipher: FieldCipher,
    private readonly blindIndex: BlindIndex,
  ) {}

  /**
   * Calcula el índice ciego de un email.
   *
   * @param email - Email en cualquier capitalización.
   * @returns El HMAC con el que se busca y se garantiza la unicidad.
   */
  emailHash(email: string): string {
    return this.blindIndex.forEmail(email);
  }

  /**
   * Cifra un campo personal de un usuario.
   *
   * @param field - Campo que se cifra.
   * @param userId - Id del dueño del dato.
   * @param value - Valor en claro.
   * @returns El dato cifrado.
   */
  encrypt(field: EncryptedField, userId: string, value: string): string {
    return this.cipher.encrypt(value, this.context(field, userId));
  }

  /**
   * Convierte un usuario persistido en su representación pública.
   *
   * @param record - Usuario tal como está en la base.
   * @returns El usuario con datos descifrados y sin hash de contraseña ni datos internos.
   * @throws {DecryptionError} Si algún dato cifrado fue alterado o su llave ya no existe.
   */
  toPublic(record: UserRecord): PublicUser {
    return {
      id: record.id,
      nombre: record.nombre,
      email: this.cipher.decrypt(record.emailEnc, this.context('email', record.id)),
      telefono: record.telefonoEnc
        ? this.cipher.decrypt(record.telefonoEnc, this.context('telefono', record.id))
        : undefined,
      curp: record.curpEnc
        ? this.cipher.decrypt(record.curpEnc, this.context('curp', record.id))
        : undefined,
      codigoPostal: record.codigoPostal,
      estado: record.estado,
      rol: record.rol,
      estatus: record.estatus,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  /**
   * Re-cifra con la llave activa los campos que usan una llave anterior.
   *
   * @param record - Usuario persistido.
   * @returns Los campos cifrados nuevos, o `null` si todos ya usan la llave activa.
   * @throws {DecryptionError} Si algún dato no se puede descifrar.
   */
  reencrypt(
    record: UserRecord,
  ): Partial<Pick<UserRecord, 'emailEnc' | 'telefonoEnc' | 'curpEnc'>> | null {
    const changes: Partial<Pick<UserRecord, 'emailEnc' | 'telefonoEnc' | 'curpEnc'>> = {};
    const fields = [
      ['email', 'emailEnc'],
      ['telefono', 'telefonoEnc'],
      ['curp', 'curpEnc'],
    ] as const;
    for (const [field, column] of fields) {
      const payload = record[column];
      if (payload && this.cipher.needsReencryption(payload)) {
        const context = this.context(field, record.id);
        changes[column] = this.cipher.encrypt(this.cipher.decrypt(payload, context), context);
      }
    }
    return Object.keys(changes).length > 0 ? changes : null;
  }

  /**
   * Arma el contexto autenticado de un campo.
   *
   * @param field - Campo cifrado.
   * @param userId - Id del dueño.
   * @returns El contexto `users.<campo>:<id>`.
   */
  private context(field: EncryptedField, userId: string): string {
    return `users.${field}:${userId}`;
  }
}
