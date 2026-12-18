import { randomBytes } from 'node:crypto';
import { ConflictError } from '../../src/shared/errors.js';
import type { UserChanges, UserRepository } from '../../src/modules/users/user.repository.js';
import type { Estatus, UserRecord } from '../../src/modules/users/user.types.js';

/** Repositorio en memoria con el mismo contrato que el de MongoDB. */
export class InMemoryUserRepository implements UserRepository {
  readonly records = new Map<string, UserRecord>();

  newId(): string {
    return randomBytes(12).toString('hex');
  }

  insert(record: UserRecord): Promise<void> {
    if ([...this.records.values()].some((r) => r.emailHash === record.emailHash)) {
      return Promise.reject(new ConflictError('El email ya está registrado', 'email_taken'));
    }
    this.records.set(record.id, structuredClone(record));
    return Promise.resolve();
  }

  findById(id: string): Promise<UserRecord | null> {
    const record = this.records.get(id);
    return Promise.resolve(record ? structuredClone(record) : null);
  }

  findByEmailHash(emailHash: string): Promise<UserRecord | null> {
    const record = [...this.records.values()].find((r) => r.emailHash === emailHash);
    return Promise.resolve(record ? structuredClone(record) : null);
  }

  list(filter: { estatus?: Estatus }, skip: number, limit: number) {
    const all = [...this.records.values()]
      .filter((r) => !filter.estatus || r.estatus === filter.estatus)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
    return Promise.resolve({
      items: all.slice(skip, skip + limit).map((r) => structuredClone(r)),
      total: all.length,
    });
  }

  update(id: string, changes: UserChanges): Promise<UserRecord | null> {
    const record = this.records.get(id);
    if (!record) return Promise.resolve(null);
    const next: UserRecord = { ...record, ...changes.set };
    for (const field of changes.unset ?? []) next[field] = undefined;
    if (changes.bumpTokenVersion) next.tokenVersion += 1;
    this.records.set(id, next);
    return Promise.resolve(structuredClone(next));
  }

  reserveLoginAttempt(id: string, now: Date): Promise<number | null> {
    const record = this.records.get(id);
    if (!record || (record.lockUntil && record.lockUntil > now)) return Promise.resolve(null);
    record.failedLoginAttempts += 1;
    return Promise.resolve(record.failedLoginAttempts);
  }

  lockAccount(id: string, lockUntil: Date): Promise<void> {
    const record = this.records.get(id);
    if (record) {
      record.lockUntil = lockUntil;
      record.failedLoginAttempts = 0;
    }
    return Promise.resolve();
  }

  resetFailedLogins(id: string, now: Date): Promise<void> {
    const record = this.records.get(id);
    if (record && !(record.lockUntil && record.lockUntil > now)) {
      record.failedLoginAttempts = 0;
      record.lockUntil = null;
    }
    return Promise.resolve();
  }

  async *findAll(): AsyncIterable<UserRecord> {
    for (const record of [...this.records.values()]) {
      await Promise.resolve();
      yield structuredClone(record);
    }
  }
}
