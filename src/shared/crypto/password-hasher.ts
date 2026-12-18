/**
 * @file Hash de contraseñas con bcrypt.
 *
 * Se usa `bcryptjs` (JavaScript puro): el mismo paquete corre en Windows, en CI y en
 * Lambda arm64 sin binarios nativos que compilar por plataforma.
 */
import bcrypt from 'bcryptjs';

/** Bytes que bcrypt procesa; lo que exceda se ignoraría sin aviso. */
export const BCRYPT_MAX_BYTES = 72;

/**
 * Indica si una contraseña cabe completa en bcrypt.
 *
 * @param password - Contraseña en claro.
 * @returns `true` si su UTF-8 mide como máximo {@link BCRYPT_MAX_BYTES} bytes.
 */
export function fitsBcrypt(password: string): boolean {
  return Buffer.byteLength(password, 'utf8') <= BCRYPT_MAX_BYTES;
}

/** Contrato para generar y verificar hashes de contraseña. */
export interface PasswordHasher {
  /**
   * Genera el hash de una contraseña con sal aleatoria.
   *
   * @param password - Contraseña en claro.
   * @returns El hash en formato modular de bcrypt (`$2b$...`).
   */
  hash(password: string): Promise<string>;
  /**
   * Compara una contraseña contra un hash en tiempo constante.
   *
   * @param password - Contraseña en claro.
   * @param hash - Hash almacenado.
   * @returns `true` si la contraseña corresponde al hash.
   */
  verify(password: string, hash: string): Promise<boolean>;
  /**
   * Hace el mismo trabajo que una verificación real contra un hash señuelo.
   *
   * Se invoca cuando el usuario no existe o no puede iniciar sesión, para que el tiempo
   * de respuesta no revele si el email está registrado.
   *
   * @param password - Contraseña recibida.
   * @returns Una promesa que se cumple al terminar la comparación.
   */
  verifyDummy(password: string): Promise<void>;
}

/** Implementación de {@link PasswordHasher} con bcrypt. */
export class BcryptPasswordHasher implements PasswordHasher {
  private dummyHash: Promise<string> | undefined;

  /**
   * Crea el hasher.
   *
   * @param rounds - Costo de bcrypt (log2 de las iteraciones); 12 en producción.
   */
  constructor(private readonly rounds: number) {}

  /**
   * Genera el hash de una contraseña con sal aleatoria.
   *
   * @param password - Contraseña en claro (máximo 72 bytes, lo que bcrypt procesa).
   * @returns El hash en formato modular de bcrypt.
   * @throws {RangeError} Si la contraseña excede 72 bytes: bcrypt la truncaría en silencio.
   */
  hash(password: string): Promise<string> {
    if (!fitsBcrypt(password)) {
      return Promise.reject(new RangeError('La contraseña excede 72 bytes'));
    }
    return bcrypt.hash(password, this.rounds);
  }

  /**
   * Compara una contraseña contra un hash en tiempo constante.
   *
   * @param password - Contraseña en claro.
   * @param hash - Hash almacenado.
   * @returns `true` si la contraseña corresponde al hash; `false` si excede 72 bytes, porque
   * nunca pudo registrarse así.
   */
  async verify(password: string, hash: string): Promise<boolean> {
    if (!fitsBcrypt(password)) {
      await this.verifyDummy(password.slice(0, BCRYPT_MAX_BYTES));
      return false;
    }
    return bcrypt.compare(password, hash);
  }

  /**
   * Compara contra un hash señuelo con el mismo costo que los hashes reales.
   *
   * @param password - Contraseña recibida.
   * @returns Una promesa que se cumple al terminar la comparación.
   */
  async verifyDummy(password: string): Promise<void> {
    this.dummyHash ??= bcrypt.hash('dummy-password-for-timing', this.rounds);
    await bcrypt.compare(password, await this.dummyHash);
  }
}
