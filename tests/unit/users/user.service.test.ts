import { beforeEach, describe, expect, it } from 'vitest';
import type { UserService } from '../../../src/modules/users/user.service.js';
import type { Actor, PublicUser } from '../../../src/modules/users/user.types.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../src/shared/errors.js';
import type { InMemoryUserRepository } from '../../helpers/in-memory-user-repository.js';
import { buildUserService } from '../../helpers/user-service.js';

type Deps = ReturnType<typeof buildUserService>;

const baseInput = {
  nombre: 'Ana López',
  email: 'ana@example.com',
  telefono: '5512345678',
  curp: 'HEGG560427MVZRRL04',
  codigoPostal: '06600',
  password: 'S3guraYLarga!',
  rol: 'USER' as const,
  estatus: 'ACTIVO' as const,
};

describe('UserService', () => {
  let deps: Deps;
  let service: UserService;
  let repository: InMemoryUserRepository;
  let admin: Actor;
  let ana: PublicUser;

  beforeEach(async () => {
    deps = buildUserService();
    service = deps.service;
    repository = deps.repository;
    const created = await service.create({
      ...baseInput,
      nombre: 'Admin',
      email: 'admin@example.com',
      rol: 'ADMIN',
    });
    admin = { id: created.id, rol: 'ADMIN' };
    ana = await service.create(baseInput);
  });

  describe('create', () => {
    it('guarda email, teléfono y CURP cifrados y nunca la contraseña en claro', () => {
      const stored = repository.records.get(ana.id)!;
      const serialized = JSON.stringify(stored);

      expect(serialized).not.toContain('ana@example.com');
      expect(serialized).not.toContain('5512345678');
      expect(serialized).not.toContain('HEGG560427MVZRRL04');
      expect(serialized).not.toContain('S3guraYLarga!');
      expect(stored.emailEnc).toMatch(/^v1\.k1\./);
      expect(stored.passwordHash).toMatch(/^\$2[aby]\$/);
    });

    it('devuelve los datos descifrados, el estado del código postal y sin contraseña', () => {
      expect(ana).toMatchObject({
        nombre: 'Ana López',
        email: 'ana@example.com',
        telefono: '5512345678',
        curp: 'HEGG560427MVZRRL04',
        codigoPostal: '06600',
        estado: 'Distrito Federal',
        rol: 'USER',
        estatus: 'ACTIVO',
      });
      expect(ana).not.toHaveProperty('password');
      expect(ana).not.toHaveProperty('passwordHash');
    });

    it('rechaza un email duplicado aunque cambie la capitalización', async () => {
      await expect(
        service.create({ ...baseInput, email: 'ANA@example.com' }),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it('no consulta la API de códigos postales si no se envía el código', async () => {
      const { codigoPostal: _omit, ...withoutPostal } = baseInput;
      const user = await service.create({ ...withoutPostal, email: 'sin-cp@example.com' });

      expect(deps.postalCodes.validate).toHaveBeenCalledTimes(2);
      expect(user.codigoPostal).toBeUndefined();
      expect(repository.records.get(user.id)).not.toHaveProperty('codigoPostal');
    });
  });

  describe('getById', () => {
    it('permite al ADMIN y al propio usuario, y prohíbe a otro USER', async () => {
      const other = await service.create({ ...baseInput, email: 'otro@example.com' });

      await expect(service.getById(admin, ana.id)).resolves.toMatchObject({ id: ana.id });
      await expect(service.getById({ id: ana.id, rol: 'USER' }, ana.id)).resolves.toMatchObject({
        email: 'ana@example.com',
      });
      await expect(service.getById({ id: other.id, rol: 'USER' }, ana.id)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    });

    it('responde 404 si el usuario no existe', async () => {
      await expect(service.getById(admin, 'f'.repeat(24))).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe('list', () => {
    it('pagina del más reciente al más antiguo y filtra por estatus', async () => {
      for (let i = 0; i < 3; i += 1) {
        await service.create({ ...baseInput, email: `u${i}@example.com`, estatus: 'INACTIVO' });
      }

      const firstPage = await service.list({ page: 1, limit: 2 });
      const inactive = await service.list({ page: 1, limit: 10, estatus: 'INACTIVO' });

      expect(firstPage.meta).toEqual({ page: 1, limit: 2, total: 5, totalPages: 3 });
      expect(firstPage.data.map((u) => u.email)).toEqual(['u2@example.com', 'u1@example.com']);
      expect(inactive.meta.total).toBe(3);
      expect(inactive.data.every((u) => u.estatus === 'INACTIVO')).toBe(true);
    });

    it('devuelve una página vacía con totalPages 0 cuando no hay resultados', async () => {
      const page = await service.list({ page: 1, limit: 10, estatus: 'INACTIVO' });

      expect(page).toEqual({ data: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0 } });
    });
  });

  describe('update', () => {
    const self = (): Actor => ({ id: ana.id, rol: 'USER' });

    it('permite al usuario cambiar sus datos y re-cifra el email nuevo', async () => {
      const updated = await service.update(self(), ana.id, {
        nombre: 'Ana María',
        email: 'ana.maria@example.com',
        currentPassword: 'S3guraYLarga!',
      });

      expect(updated).toMatchObject({ nombre: 'Ana María', email: 'ana.maria@example.com' });
      const stored = repository.records.get(ana.id)!;
      expect(stored.emailHash).toBe(deps.codec.emailHash('ana.maria@example.com'));
      expect(JSON.stringify(stored)).not.toContain('ana.maria@example.com');
    });

    it('prohíbe que un USER cambie su propio rol o su estatus', async () => {
      await expect(service.update(self(), ana.id, { rol: 'ADMIN' })).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(service.update(self(), ana.id, { estatus: 'INACTIVO' })).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    });

    it('acepta que un USER envíe su mismo rol sin cambiarlo', async () => {
      await expect(
        service.update(self(), ana.id, { rol: 'USER', nombre: 'Ana' }),
      ).resolves.toMatchObject({ rol: 'USER', nombre: 'Ana' });
    });

    it('prohíbe que un USER modifique a otro usuario', async () => {
      await expect(
        service.update({ id: ana.id, rol: 'USER' }, admin.id, { nombre: 'Hack' }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });

    it('permite al ADMIN cambiar rol y estatus de otro e invalida sus sesiones', async () => {
      const before = repository.records.get(ana.id)!.tokenVersion;

      const updated = await service.update(admin, ana.id, { rol: 'ADMIN', estatus: 'INACTIVO' });

      expect(updated).toMatchObject({ rol: 'ADMIN', estatus: 'INACTIVO' });
      expect(repository.records.get(ana.id)!.tokenVersion).toBe(before + 1);
      expect(repository.records.get(ana.id)!.deletedAt).toBeInstanceOf(Date);
      expect(deps.sessions.revokeAllForUser).toHaveBeenCalledWith(ana.id);
    });

    it('impide que un ADMIN cambie su propio rol o estatus', async () => {
      await expect(service.update(admin, admin.id, { rol: 'USER' })).rejects.toBeInstanceOf(
        ConflictError,
      );
    });

    it('exige la contraseña actual cuando el propio usuario cambia la suya', async () => {
      await expect(
        service.update(self(), ana.id, { password: 'NuevaClave123' }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        service.update(self(), ana.id, { password: 'NuevaClave123', currentPassword: 'mala' }),
      ).rejects.toBeInstanceOf(ValidationError);

      await service.update(self(), ana.id, {
        password: 'NuevaClave123',
        currentPassword: 'S3guraYLarga!',
      });

      const stored = repository.records.get(ana.id)!;
      await expect(deps.hasher.verify('NuevaClave123', stored.passwordHash)).resolves.toBe(true);
      expect(stored.tokenVersion).toBe(1);
    });

    it('aplica las reglas sobre sí mismo aunque el id llegue en mayúsculas', async () => {
      const upper = admin.id.toUpperCase();

      await expect(service.update(admin, upper, { rol: 'USER' })).rejects.toBeInstanceOf(
        ConflictError,
      );
      await expect(
        service.update(admin, upper, { password: 'NuevaClave123' }),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(service.remove(admin, upper)).rejects.toBeInstanceOf(ConflictError);
      await expect(
        service.update(self(), ana.id.toUpperCase(), { nombre: 'Ana' }),
      ).resolves.toMatchObject({ nombre: 'Ana' });
    });

    it('cuenta los fallos de la contraseña actual y bloquea la cuenta al llegar al máximo', async () => {
      for (let i = 0; i < 3; i += 1) {
        await expect(
          service.update(self(), ana.id, { password: 'NuevaClave123', currentPassword: 'mala' }),
        ).rejects.toBeInstanceOf(ValidationError);
      }
      expect(repository.records.get(ana.id)!.lockUntil).toBeInstanceOf(Date);

      await expect(
        service.update(self(), ana.id, {
          password: 'NuevaClave123',
          currentPassword: 'S3guraYLarga!',
        }),
      ).rejects.toBeInstanceOf(ValidationError);
    });

    it('exige la contraseña actual cuando el propio usuario cambia su email', async () => {
      await expect(
        service.update(self(), ana.id, { email: 'otra@example.com' }),
      ).rejects.toBeInstanceOf(ValidationError);

      await expect(
        service.update(self(), ana.id, {
          email: 'otra@example.com',
          currentPassword: 'S3guraYLarga!',
        }),
      ).resolves.toMatchObject({ email: 'otra@example.com' });
      await expect(
        service.update(admin, ana.id, { email: 'ana@example.com' }),
      ).resolves.toMatchObject({ email: 'ana@example.com' });
    });

    it('permite al ADMIN restablecer la contraseña de otro sin la actual', async () => {
      await service.update(admin, ana.id, { password: 'Restablecida1' });

      const stored = repository.records.get(ana.id)!;
      await expect(deps.hasher.verify('Restablecida1', stored.passwordHash)).resolves.toBe(true);
    });

    it('elimina teléfono, CURP y código postal cuando se envían como null', async () => {
      const updated = await service.update(self(), ana.id, {
        telefono: null,
        curp: null,
        codigoPostal: null,
      });

      expect(updated.telefono).toBeUndefined();
      expect(updated.curp).toBeUndefined();
      expect(updated.codigoPostal).toBeUndefined();
      expect(updated.estado).toBeUndefined();
    });

    it('rechaza cambiar al email de otro usuario', async () => {
      await expect(
        service.update(self(), ana.id, {
          email: 'admin@example.com',
          currentPassword: 'S3guraYLarga!',
        }),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it('responde 404 si el usuario no existe', async () => {
      await expect(
        service.update(admin, 'a'.repeat(24), { nombre: 'Nadie' }),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe('remove', () => {
    it('hace baja lógica, invalida tokens y revoca sesiones', async () => {
      await service.remove(admin, ana.id);

      const stored = repository.records.get(ana.id)!;
      expect(stored.estatus).toBe('INACTIVO');
      expect(stored.deletedAt).toBeInstanceOf(Date);
      expect(stored.tokenVersion).toBe(1);
      expect(deps.sessions.revokeAllForUser).toHaveBeenCalledWith(ana.id);
    });

    it('es idempotente sobre un usuario ya dado de baja', async () => {
      await service.remove(admin, ana.id);
      await service.remove(admin, ana.id);

      expect(repository.records.get(ana.id)!.tokenVersion).toBe(1);
    });

    it('sólo la ejecuta un ADMIN y nunca sobre sí mismo', async () => {
      await expect(service.remove({ id: ana.id, rol: 'USER' }, admin.id)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(service.remove(admin, admin.id)).rejects.toBeInstanceOf(ConflictError);
      await expect(service.remove(admin, 'b'.repeat(24))).rejects.toBeInstanceOf(NotFoundError);
    });
  });
});
