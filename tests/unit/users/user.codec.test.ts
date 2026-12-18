import { describe, expect, it } from 'vitest';
import { UserCodec } from '../../../src/modules/users/user.codec.js';
import type { UserRecord } from '../../../src/modules/users/user.types.js';
import { BlindIndex } from '../../../src/shared/crypto/blind-index.js';
import { DecryptionError, FieldCipher } from '../../../src/shared/crypto/field-cipher.js';

const k1 = Buffer.alloc(32, 1);
const k2 = Buffer.alloc(32, 2);
const blind = new BlindIndex(Buffer.alloc(32, 9));
const oldCodec = new UserCodec(new FieldCipher(new Map([['k1', k1]]), 'k1'), blind);
const newCodec = new UserCodec(
  new FieldCipher(
    new Map([
      ['k1', k1],
      ['k2', k2],
    ]),
    'k2',
  ),
  blind,
);

/** Construye un registro cifrado con el codec indicado. */
const recordWith = (codec: UserCodec, id = 'a'.repeat(24)): UserRecord => ({
  id,
  nombre: 'Ana',
  emailEnc: codec.encrypt('email', id, 'ana@example.com'),
  emailHash: codec.emailHash('ana@example.com'),
  telefonoEnc: codec.encrypt('telefono', id, '5512345678'),
  passwordHash: 'x',
  rol: 'USER',
  estatus: 'ACTIVO',
  tokenVersion: 0,
  failedLoginAttempts: 0,
  lockUntil: null,
  deletedAt: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

describe('UserCodec', () => {
  it('re-cifra con la llave activa sólo los campos de llaves anteriores', () => {
    const legacy = recordWith(oldCodec);

    const changes = newCodec.reencrypt(legacy);

    expect(changes?.emailEnc).toMatch(/^v1\.k2\./);
    expect(changes?.telefonoEnc).toMatch(/^v1\.k2\./);
    expect(changes).not.toHaveProperty('curpEnc');
    expect(newCodec.toPublic({ ...legacy, ...changes })).toMatchObject({
      email: 'ana@example.com',
      telefono: '5512345678',
    });
    expect(newCodec.reencrypt({ ...legacy, ...changes })).toBeNull();
  });

  it('falla al descifrar un dato copiado de otro usuario', () => {
    const a = recordWith(oldCodec, 'a'.repeat(24));
    const b = recordWith(oldCodec, 'b'.repeat(24));

    expect(() => oldCodec.toPublic({ ...b, emailEnc: a.emailEnc })).toThrow(DecryptionError);
  });
});
