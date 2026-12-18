/**
 * @file Doble en memoria del repositorio de refresh tokens para las pruebas unitarias.
 */
import type {
  RefreshTokenRecord,
  RefreshTokenRepository,
  RevocationReason,
} from '../../src/modules/auth/refresh-token.repository.js';

/** Repositorio de refresh tokens en memoria con el mismo contrato que el de MongoDB. */
export class InMemoryRefreshTokenRepository implements RefreshTokenRepository {
  /** Tokens guardados, expuestos para inspeccionarlos en las pruebas. */
  readonly records: RefreshTokenRecord[] = [];

  /**
   * Guarda una copia del token.
   *
   * @param record - Token que se guarda.
   * @returns Una promesa que se cumple al guardar.
   */
  insert(record: RefreshTokenRecord): Promise<void> {
    this.records.push({ ...record });
    return Promise.resolve();
  }

  /**
   * Marca el token como usado si sigue vigente.
   *
   * @param tokenHash - SHA-256 del token.
   * @param now - Momento del uso.
   * @param reason - Motivo con el que queda revocado.
   * @returns El estado previo del token, o `null` si no existe o ya estaba revocado.
   */
  consume(
    tokenHash: string,
    now: Date,
    reason: Extract<RevocationReason, 'rotated' | 'logout'>,
  ): Promise<RefreshTokenRecord | null> {
    const record = this.records.find(
      (r) =>
        r.tokenHash === tokenHash &&
        r.revokedAt === null &&
        r.expiresAt > now &&
        r.familyRevokedAt === undefined,
    );
    if (!record) return Promise.resolve(null);
    const before = { ...record };
    record.revokedAt = now;
    record.revokedReason = reason;
    return Promise.resolve(before);
  }

  /**
   * Busca un token por su hash, esté vigente o no.
   *
   * @param tokenHash - SHA-256 del token.
   * @returns Una copia del token, o `null` si no existe.
   */
  findByHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const record = this.records.find((r) => r.tokenHash === tokenHash);
    return Promise.resolve(record ? { ...record } : null);
  }

  /**
   * Revoca todos los tokens vigentes de una familia y marca la familia como revocada.
   *
   * @param familyId - Familia de rotación.
   * @returns Una promesa que se cumple al revocar.
   */
  revokeFamily(familyId: string): Promise<void> {
    const now = new Date();
    for (const r of this.records) {
      if (r.familyId !== familyId) continue;
      if (r.revokedAt === null) {
        r.revokedAt = now;
        r.revokedReason = 'revoked';
      }
      r.familyRevokedAt = now;
    }
    return Promise.resolve();
  }

  /**
   * Indica si la familia se revocó completa.
   *
   * @param familyId - Familia de rotación.
   * @returns `true` si algún token tiene la marca de familia revocada.
   */
  isFamilyRevoked(familyId: string): Promise<boolean> {
    return Promise.resolve(
      this.records.some((r) => r.familyId === familyId && r.familyRevokedAt !== undefined),
    );
  }

  /**
   * Revoca todos los tokens vigentes de un usuario.
   *
   * @param userId - Id del usuario.
   * @returns Una promesa que se cumple al revocar.
   */
  revokeAllForUser(userId: string): Promise<void> {
    for (const r of this.records) {
      if (r.userId === userId && r.revokedAt === null) {
        r.revokedAt = new Date();
        r.revokedReason = 'revoked';
      }
    }
    return Promise.resolve();
  }
}
