import { describe, expect, it } from 'vitest';
import { createUserBody, listUsersQuery } from '../../../src/modules/users/user.schemas.js';

/**
 * Devuelve los mensajes de error de un resultado de Zod, por ruta.
 *
 * @param result - Resultado de `safeParse`.
 * @returns Pares `ruta: mensaje`.
 */
function messages(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}): string[] {
  return (result.error?.issues ?? []).map((i) => `${i.path.join('.')}: ${i.message}`);
}

describe('Esquemas de usuarios', () => {
  it('explica en español los errores de paginación', () => {
    expect(messages(listUsersQuery.safeParse({ page: 'abc' }))).toEqual([
      'page: Debe ser un número entero',
    ]);
    expect(messages(listUsersQuery.safeParse({ limit: '0' }))).toEqual([
      'limit: Debe ser al menos 1',
    ]);
    expect(messages(listUsersQuery.safeParse({ limit: '101' }))).toEqual([
      'limit: No puede ser mayor que 100',
    ]);
    expect(messages(listUsersQuery.safeParse({ page: '1.5' }))).toEqual([
      'page: Debe ser un número entero',
    ]);
  });

  it('reporta un solo error por una CURP de longitud incorrecta', () => {
    const result = createUserBody.safeParse({
      nombre: 'Ana',
      email: 'ana@example.com',
      password: 'S3guraYLarga!',
      curp: 'ABC',
    });

    expect(messages(result)).toEqual(['curp: Debe tener exactamente 18 caracteres']);
  });
});
