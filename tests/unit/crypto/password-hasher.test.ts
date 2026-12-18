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

  it('completa la verificación señuelo sin lanzar', async () => {
    await expect(hasher.verifyDummy('cualquier-clave')).resolves.toBeUndefined();
  });
});
