/**
 * @file Fábrica del servicio de usuarios con dependencias en memoria.
 */
import { vi } from 'vitest';
import type { PostalCodeValidator } from '../../src/modules/integrations/postal-code.client.js';
import { UserCodec } from '../../src/modules/users/user.codec.js';
import { UserService, type SessionRevoker } from '../../src/modules/users/user.service.js';
import { BlindIndex } from '../../src/shared/crypto/blind-index.js';
import { FieldCipher } from '../../src/shared/crypto/field-cipher.js';
import { BcryptPasswordHasher } from '../../src/shared/crypto/password-hasher.js';
import { createLogger } from '../../src/shared/logger.js';
import { InMemoryUserRepository } from './in-memory-user-repository.js';

/**
 * Arma un {@link UserService} con dependencias en memoria y dobles observables.
 *
 * El reloj avanza un segundo en cada lectura para que `createdAt` y `updatedAt` sean
 * distintos y el orden del listado sea determinista.
 *
 * @returns El servicio y cada una de sus dependencias, para inspeccionarlas.
 */
export function buildUserService() {
  const repository = new InMemoryUserRepository();
  const cipher = new FieldCipher(new Map([['k1', Buffer.alloc(32, 1)]]), 'k1');
  const codec = new UserCodec(cipher, new BlindIndex(Buffer.alloc(32, 9)));
  const hasher = new BcryptPasswordHasher(4);
  const postalCodes: PostalCodeValidator = {
    validate: vi.fn(() => Promise.resolve({ estado: 'Distrito Federal' })),
  };
  const sessions: SessionRevoker = { revokeAllForUser: vi.fn(() => Promise.resolve()) };
  const logger = createLogger({ logLevel: 'silent', serviceName: 's', stage: 't', version: '1' });
  let clock = new Date('2026-01-01T00:00:00.000Z');
  const service = new UserService({
    repository,
    codec,
    hasher,
    postalCodes,
    sessions,
    logger,
    lockout: { maxFailedLogins: 3, lockoutMinutes: 15 },
    now: () => {
      clock = new Date(clock.getTime() + 1_000);
      return clock;
    },
  });
  return { service, repository, codec, cipher, hasher, postalCodes, sessions, logger };
}
