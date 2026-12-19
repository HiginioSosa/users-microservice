/**
 * @file Creación idempotente del primer usuario ADMIN.
 */
import { isNotPlaceholder } from '../../config/env.js';
import { z } from '../../shared/zod.js';
import type { UserCodec } from './user.codec.js';
import type { UserRepository } from './user.repository.js';
import { emailSchema, nombreSchema, passwordSchema } from './user.schemas.js';
import type { UserService } from './user.service.js';

/** Variables de entorno del ADMIN inicial. */
const seedEnvSchema = z.object({
  SEED_ADMIN_EMAIL: emailSchema,
  SEED_ADMIN_PASSWORD: passwordSchema
    .refine(
      (value) => value.length >= 12,
      'La contraseña del ADMIN inicial debe tener al menos 12 caracteres',
    )
    .refine(isNotPlaceholder, 'Sigue con el valor de ejemplo de .env.example'),
  SEED_ADMIN_NOMBRE: nombreSchema.default('Administrador'),
});

/** Datos del ADMIN inicial. */
export interface SeedAdminInput {
  /** Email del ADMIN, ya normalizado. */
  email: string;
  /** Contraseña inicial (mínimo 12 caracteres). */
  password: string;
  /** Nombre visible del ADMIN. */
  nombre: string;
}

/** Resultado del seed: nunca incluye el email ni la contraseña. */
export interface SeedAdminResult {
  /**
   * `created` si se creó; `exists` si el email ya es un ADMIN activo; `exists_not_admin`
   * si el email pertenece a un usuario que no es ADMIN o está inactivo, que no se modifica.
   */
  status: 'created' | 'exists' | 'exists_not_admin';
  /** Id del usuario creado o existente. */
  userId: string;
}

/**
 * Lee y valida los datos del ADMIN inicial desde variables de entorno.
 *
 * @param env - Variables con `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` y opcionalmente `SEED_ADMIN_NOMBRE`.
 * @returns Los datos validados.
 * @throws {Error} Si falta alguna variable o no cumple el formato; el mensaje no incluye valores.
 */
export function readSeedAdminInput(env: NodeJS.ProcessEnv): SeedAdminInput {
  const result = seedEnvSchema.safeParse(env);
  if (!result.success) {
    const fields = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Datos del ADMIN inicial inválidos (${fields})`);
  }
  return {
    email: result.data.SEED_ADMIN_EMAIL,
    password: result.data.SEED_ADMIN_PASSWORD,
    nombre: result.data.SEED_ADMIN_NOMBRE,
  };
}

/**
 * Crea el ADMIN inicial si su email no existe. Ejecutarlo varias veces es seguro: si el
 * email ya está registrado no cambia nada (ni la contraseña ni el rol). Si ese usuario no
 * es un ADMIN activo se informa con `exists_not_admin`, para que quien opera no crea que
 * ya hay un administrador.
 *
 * @param deps - Servicio y repositorio de usuarios, y codec para el índice ciego.
 * @param deps.users - Servicio de usuarios.
 * @param deps.repository - Repositorio de usuarios.
 * @param deps.codec - Codec con el índice ciego del email.
 * @param input - Datos del ADMIN.
 * @returns Si se creó o ya existía, con el id del usuario.
 * @throws {ConflictError} Si otro proceso registra el mismo email entre la búsqueda y el
 *   alta.
 */
export async function seedAdmin(
  deps: { users: UserService; repository: UserRepository; codec: UserCodec },
  input: SeedAdminInput,
): Promise<SeedAdminResult> {
  const existing = await deps.repository.findByEmailHash(deps.codec.emailHash(input.email));
  if (existing) {
    const isActiveAdmin = existing.rol === 'ADMIN' && existing.estatus === 'ACTIVO';
    return { status: isActiveAdmin ? 'exists' : 'exists_not_admin', userId: existing.id };
  }
  const created = await deps.users.create({
    nombre: input.nombre,
    email: input.email,
    password: input.password,
    rol: 'ADMIN',
    estatus: 'ACTIVO',
  });
  return { status: 'created', userId: created.id };
}
