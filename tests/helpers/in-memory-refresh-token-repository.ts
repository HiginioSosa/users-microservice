import type {
  RefreshTokenRecord,
  RefreshTokenRepository,
} from '../../src/modules/auth/refresh-token.repository.js';

/** Repositorio de refresh tokens en memoria con el mismo contrato que el de MongoDB. */
export class InMemoryRefreshTokenRepository implements RefreshTokenRepository {
  readonly records: RefreshTokenRecord[] = [];

  insert(record: RefreshTokenRecord): Promise<void> {
    this.records.push({ ...record });
    return Promise.resolve();
  }

  consume(tokenHash: string, now: Date): Promise<RefreshTokenRecord | null> {
    const record = this.records.find((r) => r.tokenHash === tokenHash && r.revokedAt === null);
    if (!record) return Promise.resolve(null);
    const before = { ...record };
    record.revokedAt = now;
    return Promise.resolve(before);
  }

  findByHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const record = this.records.find((r) => r.tokenHash === tokenHash);
    return Promise.resolve(record ? { ...record } : null);
  }

  revokeFamily(familyId: string): Promise<void> {
    for (const r of this.records) if (r.familyId === familyId) r.revokedAt ??= new Date();
    return Promise.resolve();
  }

  revokeAllForUser(userId: string): Promise<void> {
    for (const r of this.records) if (r.userId === userId) r.revokedAt ??= new Date();
    return Promise.resolve();
  }
}
