/**
 * @file Cifrado autenticado de campos individuales con AES-256-GCM.
 *
 * Cada valor cifrado es autocontenido: lleva la versión del formato, el identificador
 * de la llave, el IV y la etiqueta de autenticación. Con eso basta para descifrarlo y
 * verificar su integridad aunque la llave activa ya sea otra.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** Versión del formato del dato cifrado; forma parte de los datos autenticados. */
const FORMAT_VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
/** IV de 96 bits: el tamaño que recomienda NIST SP 800-38D para GCM. */
const IV_LENGTH = 12;
/** Etiqueta de autenticación completa de 128 bits. */
const AUTH_TAG_LENGTH = 16;

/** Error al descifrar: dato con formato inválido, llave desconocida o integridad rota. */
export class DecryptionError extends Error {
  /**
   * Crea el error con un motivo que no incluye el dato cifrado.
   *
   * @param reason - Motivo técnico del fallo.
   */
  constructor(reason: string) {
    super(`No se pudo descifrar el dato: ${reason}`);
    this.name = 'DecryptionError';
  }
}

/** Partes de un valor cifrado con el formato `v1.<kid>.<iv>.<tag>.<ciphertext>`. */
interface EncryptedParts {
  keyId: string;
  iv: Buffer;
  authTag: Buffer;
  ciphertext: Buffer;
}

/**
 * Cifra y descifra campos con AES-256-GCM usando un llavero versionado.
 *
 * Los datos nuevos siempre se cifran con la llave activa; para descifrar se usa la
 * llave que indica el propio dato. El contexto (p. ej. `users.email:<id>`) entra como
 * AAD: un cifrado copiado a otro campo u otro usuario deja de verificar.
 */
export class FieldCipher {
  /**
   * Crea el cifrador.
   *
   * @param keys - Llaves de 32 bytes indexadas por identificador.
   * @param activeKeyId - Llave con la que se cifra todo dato nuevo.
   * @throws {Error} Si la llave activa no está en el llavero o alguna llave no mide 32 bytes.
   */
  constructor(
    private readonly keys: ReadonlyMap<string, Buffer>,
    private readonly activeKeyId: string,
  ) {
    if (!keys.has(activeKeyId)) {
      throw new Error('La llave activa no existe en el llavero');
    }
    for (const key of keys.values()) {
      if (key.length !== 32) {
        throw new Error('Las llaves de AES-256 deben medir 32 bytes');
      }
    }
  }

  /**
   * Cifra un texto con la llave activa.
   *
   * @param plaintext - Valor en claro.
   * @param context - Contexto que se autentica junto con el dato (campo e id del dueño).
   * @returns El dato cifrado en formato `v1.<kid>.<iv>.<tag>.<ciphertext>` (base64url).
   * @throws {Error} Si la llave activa no está en el llavero; el constructor ya lo impide,
   *   así que sólo protege contra un llavero alterado después de crearlo.
   */
  encrypt(plaintext: string, context: string): string {
    const key = this.keys.get(this.activeKeyId);
    if (!key) {
      throw new Error('La llave activa no existe en el llavero');
    }
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    cipher.setAAD(this.aad(this.activeKeyId, context));
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return [
      FORMAT_VERSION,
      this.activeKeyId,
      iv.toString('base64url'),
      authTag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  }

  /**
   * Descifra un dato y verifica su integridad.
   *
   * @param payload - Dato cifrado producido por {@link FieldCipher.encrypt}.
   * @param context - El mismo contexto con el que se cifró.
   * @returns El valor en claro.
   * @throws {DecryptionError} Si el formato es inválido, la llave no existe o la etiqueta no coincide.
   */
  decrypt(payload: string, context: string): string {
    const parts = this.parse(payload);
    const key = this.keys.get(parts.keyId);
    if (!key) {
      throw new DecryptionError('llave desconocida');
    }
    try {
      const decipher = createDecipheriv(ALGORITHM, key, parts.iv, {
        authTagLength: AUTH_TAG_LENGTH,
      });
      decipher.setAAD(this.aad(parts.keyId, context));
      decipher.setAuthTag(parts.authTag);
      return Buffer.concat([decipher.update(parts.ciphertext), decipher.final()]).toString('utf8');
    } catch {
      throw new DecryptionError('la verificación de integridad falló');
    }
  }

  /**
   * Indica si un dato está cifrado con una llave distinta de la activa.
   *
   * @param payload - Dato cifrado.
   * @returns `true` si conviene re-cifrarlo con la llave activa.
   * @throws {DecryptionError} Si el dato no tiene el formato esperado.
   */
  needsReencryption(payload: string): boolean {
    return this.parse(payload).keyId !== this.activeKeyId;
  }

  /**
   * Arma los datos autenticados adicionales: versión, llave y contexto.
   *
   * @param keyId - Identificador de la llave usada.
   * @param context - Contexto del campo.
   * @returns El AAD en bytes.
   */
  private aad(keyId: string, context: string): Buffer {
    return Buffer.from(`${FORMAT_VERSION}|${keyId}|${context}`, 'utf8');
  }

  /**
   * Separa y valida las partes de un dato cifrado.
   *
   * @param payload - Dato cifrado.
   * @returns Sus partes decodificadas.
   * @throws {DecryptionError} Si el formato o los tamaños no son los esperados.
   */
  private parse(payload: string): EncryptedParts {
    const segments = payload.split('.');
    if (segments.length !== 5 || segments[0] !== FORMAT_VERSION) {
      throw new DecryptionError('formato desconocido');
    }
    const [, keyId = '', iv = '', authTag = '', ciphertext = ''] = segments;
    const parts: EncryptedParts = {
      keyId,
      iv: Buffer.from(iv, 'base64url'),
      authTag: Buffer.from(authTag, 'base64url'),
      ciphertext: Buffer.from(ciphertext, 'base64url'),
    };
    if (parts.iv.length !== IV_LENGTH || parts.authTag.length !== AUTH_TAG_LENGTH) {
      throw new DecryptionError('IV o etiqueta con tamaño inválido');
    }
    return parts;
  }
}
