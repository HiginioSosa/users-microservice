/**
 * @file Nombres de colección y creación de índices.
 *
 * Los índices son estándar (simples, compuestos, únicos y TTL) para que funcionen igual
 * en MongoDB y en Amazon DocumentDB.
 */
import type { Db } from 'mongodb';

/** Nombres de las colecciones del servicio. */
export const COLLECTIONS = {
  users: 'users',
  refreshTokens: 'refresh_tokens',
} as const;

/**
 * Crea los índices que necesita el servicio. Es idempotente: si ya existen, no hace nada.
 *
 * - `users.emailHash` único: garantiza un email por usuario sin guardarlo en claro.
 * - `users.{estatus, createdAt, _id}`: listado paginado filtrado por estatus.
 * - `users.{createdAt, _id}`: listado paginado sin filtro.
 * - `refresh_tokens.tokenHash` único: búsqueda del token presentado.
 * - `refresh_tokens.{userId}` y `{familyId}`: revocación masiva.
 * - `refresh_tokens.expiresAt` TTL: la base borra sola los tokens vencidos.
 *
 * @param db - Base de datos del servicio.
 * @returns Una promesa que se cumple cuando los índices existen.
 */
export async function ensureIndexes(db: Db): Promise<void> {
  await db.collection(COLLECTIONS.users).createIndexes([
    { key: { emailHash: 1 }, name: 'uniq_emailHash', unique: true },
    { key: { estatus: 1, createdAt: -1, _id: -1 }, name: 'idx_estatus_createdAt' },
    { key: { createdAt: -1, _id: -1 }, name: 'idx_createdAt' },
  ]);
  await db.collection(COLLECTIONS.refreshTokens).createIndexes([
    { key: { tokenHash: 1 }, name: 'uniq_tokenHash', unique: true },
    { key: { userId: 1 }, name: 'idx_userId' },
    { key: { familyId: 1 }, name: 'idx_familyId' },
    { key: { expiresAt: 1 }, name: 'ttl_expiresAt', expireAfterSeconds: 0 },
  ]);
}
