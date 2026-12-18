import { describe, expect, it } from 'vitest';
import { BlindIndex, normalizeEmail } from '../../../src/shared/crypto/blind-index.js';

const index = new BlindIndex(Buffer.alloc(32, 7));

describe('BlindIndex', () => {
  it('es determinista e insensible a mayúsculas y espacios', () => {
    expect(index.forEmail('  Ana@Example.COM ')).toBe(index.forEmail('ana@example.com'));
  });

  it('distingue emails diferentes y no contiene el valor en claro', () => {
    const hash = index.forEmail('ana@example.com');

    expect(hash).not.toBe(index.forEmail('ana2@example.com'));
    expect(hash).toMatch(/^[\w-]{43}$/);
    expect(hash).not.toContain('ana');
  });

  it('cambia con la llave: sin ella no se puede reproducir', () => {
    const other = new BlindIndex(Buffer.alloc(32, 8));

    expect(other.forEmail('ana@example.com')).not.toBe(index.forEmail('ana@example.com'));
  });

  it('exige una llave de 32 bytes', () => {
    expect(() => new BlindIndex(Buffer.alloc(8))).toThrow(/32 bytes/);
  });

  it('normaliza Unicode a NFC', () => {
    expect(normalizeEmail('jose\u0301@x.mx')).toBe('jos\u00e9@x.mx');
  });
});
