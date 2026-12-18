import { describe, expect, it } from 'vitest';
import { DecryptionError, FieldCipher } from '../../../src/shared/crypto/field-cipher.js';

const key1 = Buffer.alloc(32, 1);
const key2 = Buffer.alloc(32, 2);
const cipherK1 = new FieldCipher(new Map([['k1', key1]]), 'k1');
const context = 'users.email:65f0c0ffee0000000000abcd';

/** Reemplaza el segmento `index` del dato cifrado por `value`. */
const withSegment = (payload: string, index: number, value: string) => {
  const parts = payload.split('.');
  parts[index] = value;
  return parts.join('.');
};

describe('FieldCipher', () => {
  it('cifra y descifra preservando el texto, incluidos caracteres no ASCII', () => {
    const plaintext = 'josé.peña@ejemplo.mx';

    const payload = cipherK1.encrypt(plaintext, context);

    expect(payload).toMatch(/^v1\.k1\.[\w-]{16}\.[\w-]{22}\.[\w-]+$/);
    expect(payload).not.toContain('peña');
    expect(cipherK1.decrypt(payload, context)).toBe(plaintext);
  });

  it('usa un IV distinto en cada cifrado del mismo valor', () => {
    const a = cipherK1.encrypt('5512345678', context);
    const b = cipherK1.encrypt('5512345678', context);

    expect(a).not.toBe(b);
    expect(a.split('.')[2]).not.toBe(b.split('.')[2]);
  });

  it('detecta un texto cifrado alterado', () => {
    const payload = cipherK1.encrypt('secreto', context);
    const ciphertext = Buffer.from(payload.split('.')[4]!, 'base64url');
    ciphertext[0] = ciphertext[0]! ^ 0xff;

    expect(() =>
      cipherK1.decrypt(withSegment(payload, 4, ciphertext.toString('base64url')), context),
    ).toThrow(DecryptionError);
  });

  it('detecta una etiqueta de autenticación alterada', () => {
    const payload = cipherK1.encrypt('secreto', context);
    const tampered = withSegment(payload, 3, Buffer.alloc(16).toString('base64url'));

    expect(() => cipherK1.decrypt(tampered, context)).toThrow(/integridad/);
  });

  it('rechaza un cifrado movido a otro campo u otro usuario (AAD distinto)', () => {
    const payload = cipherK1.encrypt('secreto', context);

    expect(() => cipherK1.decrypt(payload, 'users.telefono:65f0c0ffee0000000000abcd')).toThrow(
      DecryptionError,
    );
    expect(() => cipherK1.decrypt(payload, 'users.email:65f0c0ffee0000000000ffff')).toThrow(
      DecryptionError,
    );
  });

  it('rechaza que se cambie el identificador de llave del dato', () => {
    const both = new FieldCipher(
      new Map([
        ['k1', key1],
        ['k2', key1],
      ]),
      'k1',
    );
    const payload = both.encrypt('secreto', context);

    expect(() => both.decrypt(withSegment(payload, 1, 'k2'), context)).toThrow(DecryptionError);
  });

  it('rechaza formatos desconocidos, llaves inexistentes y tamaños inválidos', () => {
    const payload = cipherK1.encrypt('secreto', context);

    expect(() => cipherK1.decrypt('texto-plano', context)).toThrow(/formato/);
    expect(() => cipherK1.decrypt(withSegment(payload, 0, 'v2'), context)).toThrow(/formato/);
    expect(() => cipherK1.decrypt(withSegment(payload, 1, 'k9'), context)).toThrow(/llave/);
    expect(() => cipherK1.decrypt(withSegment(payload, 2, 'AAAA'), context)).toThrow(/IV/);
  });

  it('descifra datos de una llave anterior y marca su re-cifrado (rotación)', () => {
    const legacy = cipherK1.encrypt('5512345678', context);
    const rotated = new FieldCipher(
      new Map([
        ['k1', key1],
        ['k2', key2],
      ]),
      'k2',
    );

    expect(rotated.decrypt(legacy, context)).toBe('5512345678');
    expect(rotated.needsReencryption(legacy)).toBe(true);

    const fresh = rotated.encrypt('5512345678', context);
    expect(fresh.startsWith('v1.k2.')).toBe(true);
    expect(rotated.needsReencryption(fresh)).toBe(false);
  });

  it('valida el llavero al construirse', () => {
    expect(() => new FieldCipher(new Map([['k1', key1]]), 'k2')).toThrow(/activa/);
    expect(() => new FieldCipher(new Map([['k1', Buffer.alloc(16)]]), 'k1')).toThrow(/32 bytes/);
  });
});
