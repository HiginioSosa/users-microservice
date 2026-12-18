/**
 * @file Esquemas Zod de entrada y salida del módulo de usuarios.
 *
 * Son la única definición del contrato: validan las peticiones en el middleware y, con
 * sus metadatos (`.meta`), generan el documento OpenAPI que sirve Swagger UI. Todos los
 * objetos de entrada son estrictos: un campo desconocido es un 400.
 */
import { fitsBcrypt } from '../../shared/crypto/password-hasher.js';
import { z } from '../../shared/zod.js';
import { isValidCurp } from '../integrations/curp.js';
import { ESTATUSES, ROLES } from './user.types.js';

/**
 * Texto sin caracteres de control (categoría Unicode Cc: saltos de línea, tabuladores,
 * nulos…). Se escribe como rango y sin la bandera `u` para que el mismo patrón sea válido
 * en el documento OpenAPI.
 */
// eslint-disable-next-line no-control-regex -- el patrón existe justo para excluirlos.
const NO_CONTROL_CHARS = /^[^\x00-\x1F\x7F-\x9F]*$/;

/** Nombre completo: 2 a 100 caracteres tras recortar espacios. */
export const nombreSchema = z
  .string()
  .trim()
  .min(2, 'Debe tener al menos 2 caracteres')
  .max(100, 'Debe tener como máximo 100 caracteres')
  .regex(NO_CONTROL_CHARS, 'No debe contener caracteres de control')
  .meta({ description: 'Nombre completo (2 a 100 caracteres)', example: 'Ana López Pérez' });

/**
 * Email normalizado (sin espacios y en minúsculas) con formato válido.
 *
 * Se recorta antes de validar el formato (por eso el `pipe`), y `format: email` se declara
 * a mano porque el generador de OpenAPI no lo hereda a través del `pipe`.
 */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Debe tener como máximo 254 caracteres')
  .pipe(z.email('Debe ser un email válido'))
  .meta({
    description: 'Email único; se guarda cifrado y se normaliza a minúsculas',
    example: 'ana.lopez@example.com',
    format: 'email',
  });

/** Teléfono de 10 dígitos, sin espacios ni prefijo internacional. */
export const telefonoSchema = z
  .string()
  .regex(/^\d{10}$/, 'Debe tener exactamente 10 dígitos')
  .meta({ description: 'Teléfono de 10 dígitos; se guarda cifrado', example: '5512345678' });

/** CURP de 18 caracteres con estructura, fecha y dígito verificador válidos. */
export const curpSchema = z
  .string()
  .trim()
  .toUpperCase()
  // `abort` evita sumar el error del dígito verificador a uno de longitud.
  .length(18, { error: 'Debe tener exactamente 18 caracteres', abort: true })
  .refine(isValidCurp, 'CURP inválida: revisa formato, fecha y dígito verificador')
  .meta({ description: 'CURP de 18 caracteres; se guarda cifrada', example: 'HEGG560427MVZRRL04' });

/** Código postal mexicano de 5 dígitos. */
export const codigoPostalSchema = z
  .string()
  .regex(/^\d{5}$/, 'Debe tener exactamente 5 dígitos')
  .meta({
    description: 'Código postal de México; se valida contra una API pública',
    example: '06600',
  });

/** Contraseña nueva: mínimo 8 caracteres y máximo 72 bytes (límite de bcrypt). */
export const passwordSchema = z
  .string()
  .min(8, 'Debe tener al menos 8 caracteres')
  .refine(fitsBcrypt, 'No debe exceder 72 bytes')
  .meta({
    description: 'Mínimo 8 caracteres y máximo 72 bytes; nunca se devuelve',
    example: 'S3guraYLarga!',
  });

/** Rol del usuario. */
export const rolSchema = z
  .enum(ROLES, `Debe ser uno de: ${ROLES.join(', ')}`)
  .meta({ description: 'Rol del usuario', example: 'USER' });

/** Estatus del usuario. */
export const estatusSchema = z
  .enum(ESTATUSES, `Debe ser uno de: ${ESTATUSES.join(', ')}`)
  .meta({ description: 'Estatus del usuario', example: 'ACTIVO' });

/** Cuerpo de `POST /users`. */
export const createUserBody = z
  .strictObject({
    nombre: nombreSchema,
    email: emailSchema,
    telefono: telefonoSchema.optional(),
    curp: curpSchema.optional(),
    codigoPostal: codigoPostalSchema.optional(),
    password: passwordSchema,
    rol: rolSchema.default('USER'),
    estatus: estatusSchema.default('ACTIVO'),
  })
  .meta({ id: 'CreateUserRequest', description: 'Alta de usuario' });

/** Entrada validada del alta. */
export type CreateUserInput = z.output<typeof createUserBody>;

/** Cuerpo de `PATCH /users/:id`: todos los campos opcionales; al menos uno a modificar. */
export const updateUserBody = z
  .strictObject({
    nombre: nombreSchema.optional(),
    email: emailSchema.optional(),
    telefono: telefonoSchema.nullable().optional().meta({
      description: 'Teléfono de 10 dígitos, o `null` para eliminarlo',
    }),
    curp: curpSchema.nullable().optional().meta({ description: 'CURP, o `null` para eliminarla' }),
    codigoPostal: codigoPostalSchema
      .nullable()
      .optional()
      .meta({ description: 'Código postal, o `null` para eliminarlo' }),
    password: passwordSchema.optional(),
    currentPassword: z.string().min(1).max(1024).optional().meta({
      description:
        'Contraseña actual; obligatoria cuando el propio usuario cambia su contraseña o su email. Cada fallo cuenta para el bloqueo de cuenta',
    }),
    rol: rolSchema.optional(),
    estatus: estatusSchema.optional(),
  })
  .refine(
    (body) => Object.keys(body).some((key) => key !== 'currentPassword'),
    'Envía al menos un campo a modificar',
  )
  .meta({ id: 'UpdateUserRequest', description: 'Actualización parcial de usuario' });

/** Entrada validada de la actualización. */
export type UpdateUserInput = z.output<typeof updateUserBody>;

/**
 * Parámetro `:id` de las rutas de usuario: ObjectId en hexadecimal.
 *
 * Acepta cualquier capitalización y se normaliza a minúsculas, la forma en que el id
 * aparece en tokens y respuestas, para que las reglas que comparan "es el mismo usuario"
 * no dependan de ella.
 */
export const userIdParams = z.strictObject({
  id: z
    .string()
    .regex(/^[a-fA-F\d]{24}$/, 'Debe ser un identificador de 24 caracteres hexadecimales')
    .toLowerCase()
    .meta({ description: 'Id del usuario', example: '6650f1a2b3c4d5e6f7a8b9c0' }),
});

/** Query de `GET /users`. */
export const listUsersQuery = z.strictObject({
  page: z.coerce
    .number({ error: 'Debe ser un número entero' })
    .int('Debe ser un número entero')
    .min(1, 'Debe ser al menos 1')
    .max(100_000, 'No puede ser mayor que 100000')
    .default(1)
    .meta({ description: 'Página, desde 1', example: 1 }),
  limit: z.coerce
    .number({ error: 'Debe ser un número entero' })
    .int('Debe ser un número entero')
    .min(1, 'Debe ser al menos 1')
    .max(100, 'No puede ser mayor que 100')
    .default(10)
    .meta({ description: 'Elementos por página (máximo 100)', example: 10 }),
  estatus: estatusSchema.optional().meta({ description: 'Filtra por estatus' }),
});

/** Query validada del listado. */
export type ListUsersQuery = z.output<typeof listUsersQuery>;

/** Usuario en las respuestas: datos descifrados, sin contraseña ni metadatos internos. */
export const userResponse = z
  .object({
    id: z.string().meta({ example: '6650f1a2b3c4d5e6f7a8b9c0' }),
    nombre: z.string().meta({ example: 'Ana López Pérez' }),
    email: z.string().meta({ example: 'ana.lopez@example.com' }),
    telefono: z.string().optional().meta({ example: '5512345678' }),
    curp: z.string().optional().meta({ example: 'HEGG560427MVZRRL04' }),
    codigoPostal: z.string().optional().meta({ example: '06600' }),
    estado: z
      .string()
      .optional()
      .meta({ description: 'Estado según el código postal', example: 'Distrito Federal' }),
    rol: rolSchema,
    estatus: estatusSchema,
    createdAt: z.iso.datetime().meta({ example: '2026-01-15T18:30:00.000Z' }),
    updatedAt: z.iso.datetime().meta({ example: '2026-01-15T18:30:00.000Z' }),
  })
  .meta({ id: 'User', description: 'Usuario (sin contraseña)' });

/** Respuesta de `GET /users`. */
export const userPageResponse = z
  .object({
    data: z.array(userResponse),
    meta: z.object({
      page: z.number().int().meta({ example: 1 }),
      limit: z.number().int().meta({ example: 10 }),
      total: z.number().int().meta({ example: 42 }),
      totalPages: z.number().int().meta({ example: 5 }),
    }),
  })
  .meta({ id: 'UserPage', description: 'Página de usuarios' });
