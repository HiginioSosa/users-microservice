/**
 * @file Índice ciego (blind index) para buscar por un valor cifrado.
 *
 * AES-GCM usa un IV aleatorio, así que el mismo email produce cifrados distintos y no
 * se puede buscar ni indexar por el cifrado. Se guarda además un HMAC-SHA256 del valor
 * normalizado: es determinista (permite búsqueda exacta y un índice único) y, sin la
 * llave, no permite recuperar el valor ni probar diccionarios de emails.
 */
import { createHmac } from 'node:crypto';

/**
 * Normaliza un email para compararlo: forma Unicode NFC, sin espacios y en minúsculas.
 *
 * @param email - Email tal como llega del cliente.
 * @returns El email normalizado.
 * @example normalizeEmail('  Ana@Example.COM ') // 'ana@example.com'
 */
export function normalizeEmail(email: string): string {
  return email.normalize('NFC').trim().toLowerCase();
}

/** Calcula el índice ciego de un valor con una llave HMAC dedicada. */
export class BlindIndex {
  /**
   * Crea el calculador de índices.
   *
   * @param key - Llave HMAC de 32 bytes, distinta de las llaves de cifrado.
   * @throws {Error} Si la llave no mide 32 bytes.
   */
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) {
      throw new Error('La llave del índice ciego debe medir 32 bytes');
    }
  }

  /**
   * Calcula el índice de un email.
   *
   * @param email - Email en cualquier capitalización; se normaliza antes del HMAC.
   * @returns HMAC-SHA256 en base64url (43 caracteres).
   */
  forEmail(email: string): string {
    return createHmac('sha256', this.key).update(normalizeEmail(email), 'utf8').digest('base64url');
  }
}
