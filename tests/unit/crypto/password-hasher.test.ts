import { describe, expect, it } from 'vitest';
import { BcryptPasswordHasher } from '../../../src/shared/crypto/password-hasher.js';

const hasher = new BcryptPasswordHasher(4);

describe('BcryptPasswordHasher', () => {
  it('genera un hash bcrypt que no contiene la contraseña y lo verifica', async () => {
    const hash = await hasher.hash('Sup3rSecreta!');

    expect(hash).toMatch(/^\$2[aby]\$04\$/);
    expect(hash).not.toContain('Sup3rSecreta!');
    await expect(hasher.verify('Sup3rSecreta!', hash)).resolves.toBe(true);
    await expect(hasher.verify('otra-clave', hash)).resolves.toBe(false);
  });

  it('usa una sal distinta en cada hash', async () => {
    expect(await hasher.hash('misma-clave')).not.toBe(await hasher.hash('misma-clave'));
  });

  it('rechaza contraseñas de más de 72 bytes en lugar de truncarlas', async () => {
    const long = 'ñ'.repeat(37); // 74 bytes en UTF-8
    const hash = await hasher.hash('a'.repeat(72));

    await expect(hasher.hash(long)).rejects.toThrow(RangeError);
    await expect(hasher.verify(`${'a'.repeat(72)}extra`, hash)).resolves.toBe(false);
  });

  it('completa la verificación señuelo sin lanzar', async () => {
    await expect(hasher.verifyDummy('cualquier-clave')).resolves.toBeUndefined();
  });
});
