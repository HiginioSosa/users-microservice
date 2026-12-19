import type { Context } from 'aws-lambda';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handler } from '../../../src/lambda/ops.js';
import { UserCodec } from '../../../src/modules/users/user.codec.js';
import { reencryptAllUsers } from '../../../src/modules/users/reencrypt.js';
import { readSeedAdminInput, seedAdmin } from '../../../src/modules/users/seed-admin.js';
import { BlindIndex } from '../../../src/shared/crypto/blind-index.js';
import { FieldCipher } from '../../../src/shared/crypto/field-cipher.js';
import { buildUserService } from '../../helpers/user-service.js';

describe('seedAdmin', () => {
  it('crea el ADMIN una sola vez aunque se ejecute varias veces', async () => {
    const { service, repository, codec } = buildUserService();
    const input = { email: 'root@example.com', password: 'ClaveInicial123', nombre: 'Root' };

    const first = await seedAdmin({ users: service, repository, codec }, input);
    const second = await seedAdmin({ users: service, repository, codec }, input);

    expect(first.status).toBe('created');
    expect(second).toEqual({ status: 'exists', userId: first.userId });
    expect(repository.records.get(first.userId)?.rol).toBe('ADMIN');
    expect(repository.records.size).toBe(1);
  });

  it('avisa sin modificar nada si el email es de un usuario que no es ADMIN activo', async () => {
    const { service, repository, codec } = buildUserService();
    const user = await service.create({
      nombre: 'Ana',
      email: 'root@example.com',
      password: 'ClaveInicial123',
      rol: 'USER',
      estatus: 'ACTIVO',
    });
    const input = { email: 'root@example.com', password: 'OtraClave12345', nombre: 'Root' };

    const outcome = await seedAdmin({ users: service, repository, codec }, input);

    expect(outcome).toEqual({ status: 'exists_not_admin', userId: user.id });
    expect(repository.records.get(user.id)?.rol).toBe('USER');
  });

  it('valida las variables y no incluye sus valores en el error', () => {
    expect(
      readSeedAdminInput({
        SEED_ADMIN_EMAIL: ' Root@Example.com ',
        SEED_ADMIN_PASSWORD: 'x'.repeat(12),
      }),
    ).toEqual({ email: 'root@example.com', password: 'x'.repeat(12), nombre: 'Administrador' });

    const run = () =>
      readSeedAdminInput({ SEED_ADMIN_EMAIL: 'no-email', SEED_ADMIN_PASSWORD: 'corta' });
    expect(run).toThrow(/SEED_ADMIN_EMAIL/);
    expect(run).toThrow(/SEED_ADMIN_PASSWORD/);
    expect(run).not.toThrow(/corta/);
  });

  it('rechaza la contraseña de ejemplo de .env.example', () => {
    expect(() =>
      readSeedAdminInput({
        SEED_ADMIN_EMAIL: 'admin@example.com',
        SEED_ADMIN_PASSWORD: 'REEMPLAZA_CON_UNA_CLAVE_SEGURA',
      }),
    ).toThrow(/SEED_ADMIN_PASSWORD/);
  });
});

describe('reencryptAllUsers', () => {
  it('re-cifra con la llave nueva y es idempotente', async () => {
    const { service, repository, logger } = buildUserService();
    const ana = await service.create({
      nombre: 'Ana',
      email: 'ana@example.com',
      telefono: '5512345678',
      password: 'S3guraYLarga!',
      rol: 'USER',
      estatus: 'ACTIVO',
    });
    const rotated = new UserCodec(
      new FieldCipher(
        new Map([
          ['k1', Buffer.alloc(32, 1)],
          ['k2', Buffer.alloc(32, 2)],
        ]),
        'k2',
      ),
      new BlindIndex(Buffer.alloc(32, 9)),
    );

    const first = await reencryptAllUsers({ repository, codec: rotated, logger });
    const second = await reencryptAllUsers({ repository, codec: rotated, logger });

    expect(first).toEqual({ scanned: 1, updated: 1, skipped: 0 });
    expect(second).toEqual({ scanned: 1, updated: 0, skipped: 0 });
    const stored = repository.records.get(ana.id)!;
    expect(stored.emailEnc).toMatch(/^v1\.k2\./);
    expect(rotated.toPublic(stored)).toMatchObject({
      email: 'ana@example.com',
      telefono: '5512345678',
    });
  });
});

describe('reencryptAllUsers con cambios concurrentes', () => {
  const rotatedCodec = () =>
    new UserCodec(
      new FieldCipher(
        new Map([
          ['k1', Buffer.alloc(32, 1)],
          ['k2', Buffer.alloc(32, 2)],
        ]),
        'k2',
      ),
      new BlindIndex(Buffer.alloc(32, 9)),
    );

  it('no pisa un cambio que llega entre la lectura y la escritura', async () => {
    const { service, repository, logger } = buildUserService();
    const ana = await service.create({
      nombre: 'Ana',
      email: 'ana@example.com',
      telefono: '5512345678',
      password: 'S3guraYLarga!',
      rol: 'USER',
      estatus: 'ACTIVO',
    });
    const replace = repository.replaceEncryptedFields.bind(repository);
    let interfered = false;
    repository.replaceEncryptedFields = async (id, expected, next) => {
      if (!interfered) {
        interfered = true;
        await service.update({ id: 'admin', rol: 'ADMIN' }, ana.id, { telefono: '5598765432' });
      }
      return replace(id, expected, next);
    };
    const rotated = rotatedCodec();

    const result = await reencryptAllUsers({ repository, codec: rotated, logger });

    expect(result).toEqual({ scanned: 1, updated: 1, skipped: 0 });
    const stored = repository.records.get(ana.id)!;
    expect(stored.telefonoEnc).toMatch(/^v1\.k2\./);
    expect(rotated.toPublic(stored).telefono).toBe('5598765432');
  });

  it('omite al usuario si cambia en cada intento', async () => {
    const { service, repository, logger } = buildUserService();
    await service.create({
      nombre: 'Ana',
      email: 'ana@example.com',
      password: 'S3guraYLarga!',
      rol: 'USER',
      estatus: 'ACTIVO',
    });
    repository.replaceEncryptedFields = () => Promise.resolve(false);

    const result = await reencryptAllUsers({ repository, codec: rotatedCodec(), logger });

    expect(result).toEqual({ scanned: 1, updated: 0, skipped: 1 });
  });
});

describe('Lambda de operaciones', () => {
  const context = {} as Context;
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rechaza una acción desconocida sin arrancar nada', async () => {
    await expect(handler({ action: 'drop' as never }, context)).resolves.toMatchObject({
      ok: false,
    });
  });

  it('devuelve ok false sin traza si el arranque falla por configuración', async () => {
    vi.stubEnv('MONGODB_URI', '');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const result = await handler({ action: 'ensure-indexes' }, context);

    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(/\bat \S+:\d+/);
    expect(errors).toHaveBeenCalledOnce();
    expect(String(errors.mock.calls[0]?.[0])).not.toContain('stack');
    errors.mockRestore();
  });
});
