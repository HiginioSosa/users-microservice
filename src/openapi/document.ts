/**
 * @file Documento OpenAPI 3.1 del servicio, generado desde los esquemas Zod.
 *
 * Como las rutas validan con los mismos esquemas, la documentación no puede desviarse del
 * comportamiento real: un cambio en un esquema cambia a la vez la validación y Swagger.
 */
import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  type ResponseConfig,
} from '@asteasolutions/zod-to-openapi';
import type { AppConfig } from '../config/env.js';
import { z } from '../shared/zod.js';
import {
  loginBody,
  logoutBody,
  refreshBody,
  tokensResponse,
} from '../modules/auth/auth.schemas.js';
import {
  createUserBody,
  listUsersQuery,
  updateUserBody,
  userIdParams,
  userPageResponse,
  userResponse,
} from '../modules/users/user.schemas.js';

/** Cuerpo de error RFC 9457. */
const problemSchema = z
  .object({
    type: z.string().meta({ example: 'urn:users-microservice:problem:validation_error' }),
    title: z.string().meta({ example: 'Bad Request' }),
    status: z.number().int().meta({ example: 400 }),
    detail: z.string().meta({ example: 'La petición contiene datos inválidos' }),
    instance: z.string().meta({ example: '/users' }),
    code: z.string().meta({ example: 'validation_error' }),
    correlationId: z.string().optional().meta({ example: '0b7c5a8e-3f0e-4c1d-9b0a-1e2f3a4b5c6d' }),
    errors: z
      .array(z.object({ path: z.string(), message: z.string() }))
      .optional()
      .meta({
        example: [{ path: 'body.email', message: 'Inválido dirección de correo electrónico' }],
      }),
  })
  .meta({ id: 'Problem', description: 'Error en formato RFC 9457 (application/problem+json)' });

/**
 * Respuesta de error con su descripción.
 *
 * @param description - Cuándo ocurre.
 * @returns La configuración de respuesta para OpenAPI.
 */
const problem = (description: string): ResponseConfig => ({
  description,
  content: { 'application/problem+json': { schema: problemSchema } },
});

/**
 * Respuesta JSON exitosa.
 *
 * @param description - Qué contiene.
 * @param schema - Esquema del cuerpo.
 * @returns La configuración de respuesta para OpenAPI.
 */
const ok = (description: string, schema: z.ZodType): ResponseConfig => ({
  description,
  content: { 'application/json': { schema } },
});

const correlationHeader = z.object({
  'x-correlation-id': z
    .string()
    .optional()
    .meta({ description: 'Id de correlación; si no se envía, el servicio genera uno' }),
});

const common = {
  400: problem('Datos de entrada inválidos'),
  429: problem('Límite de peticiones excedido'),
  500: problem('Error interno'),
};
const secured = {
  ...common,
  401: problem('Token ausente, inválido, expirado o revocado'),
  403: problem('El rol del usuario no permite la operación'),
};

/**
 * Registra rutas, esquemas y seguridad en un registro nuevo.
 *
 * @returns El registro con todas las definiciones.
 */
function buildRegistry(): OpenAPIRegistry {
  const registry = new OpenAPIRegistry();
  const bearer = registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description: 'JWT de acceso obtenido en `POST /auth/login`',
  });
  const security = [{ [bearer.name]: [] }];

  registry.registerPath({
    method: 'post',
    path: '/auth/login',
    tags: ['Auth'],
    summary: 'Iniciar sesión',
    description:
      'Recibe email y contraseña y devuelve un JWT de acceso y un refresh token. Tras varios intentos fallidos la cuenta se bloquea temporalmente; la respuesta es siempre la misma para no revelar si el email existe.',
    request: {
      headers: correlationHeader,
      body: { content: { 'application/json': { schema: loginBody } } },
    },
    responses: {
      200: ok('Credenciales válidas', tokensResponse),
      ...common,
      401: problem('Email o contraseña incorrectos'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/auth/refresh',
    tags: ['Auth'],
    summary: 'Renovar tokens',
    description:
      'Cambia un refresh token por un par nuevo. Cada refresh token sirve una vez; reutilizarlo revoca toda la sesión.',
    request: { body: { content: { 'application/json': { schema: refreshBody } } } },
    responses: {
      200: ok('Tokens renovados', tokensResponse),
      ...common,
      401: problem('Refresh token inválido, vencido o reutilizado'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/auth/logout',
    tags: ['Auth'],
    summary: 'Cerrar sesión',
    description:
      'Revoca la sesión del refresh token. Con `allSessions: true` cierra todas las sesiones del usuario e invalida los JWT ya emitidos.',
    request: { body: { content: { 'application/json': { schema: logoutBody } } } },
    responses: { 204: { description: 'Sesión cerrada' }, ...common },
  });
  registry.registerPath({
    method: 'get',
    path: '/auth/me',
    tags: ['Auth'],
    summary: 'Usuario autenticado',
    security,
    responses: { 200: ok('Usuario autenticado', userResponse), ...secured },
  });

  registry.registerPath({
    method: 'post',
    path: '/users',
    tags: ['Users'],
    summary: 'Alta de usuario (ADMIN)',
    description:
      'Crea un usuario. Email, teléfono y CURP se guardan cifrados con AES-256-GCM; la contraseña con bcrypt. El código postal se valida contra una API pública.',
    security,
    request: { body: { content: { 'application/json': { schema: createUserBody } } } },
    responses: {
      201: ok('Usuario creado (sin contraseña)', userResponse),
      ...secured,
      409: problem('El email ya está registrado'),
      503: problem('La API de códigos postales no está disponible (modo strict)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/users',
    tags: ['Users'],
    summary: 'Listado paginado (ADMIN)',
    security,
    request: { query: listUsersQuery },
    responses: { 200: ok('Página de usuarios', userPageResponse), ...secured },
  });
  registry.registerPath({
    method: 'get',
    path: '/users/{id}',
    tags: ['Users'],
    summary: 'Consulta por id (ADMIN o el propio usuario)',
    security,
    request: { params: userIdParams },
    responses: {
      200: ok('Usuario con datos descifrados', userResponse),
      ...secured,
      404: problem('Usuario no encontrado'),
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/users/{id}',
    tags: ['Users'],
    summary: 'Actualización parcial (ADMIN o el propio usuario)',
    description:
      'Un USER no puede cambiar su rol ni su estatus. Quien cambia su propia contraseña debe enviar `currentPassword`. Cambiar contraseña, rol o estatus invalida las sesiones del usuario.',
    security,
    request: {
      params: userIdParams,
      body: { content: { 'application/json': { schema: updateUserBody } } },
    },
    responses: {
      200: ok('Usuario actualizado', userResponse),
      ...secured,
      404: problem('Usuario no encontrado'),
      409: problem('Email duplicado o un ADMIN intenta cambiar su propio rol o estatus'),
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/users/{id}',
    tags: ['Users'],
    summary: 'Baja lógica (ADMIN)',
    description:
      'Marca al usuario como INACTIVO, registra la fecha de baja y revoca sus sesiones. Es idempotente.',
    security,
    request: { params: userIdParams },
    responses: {
      204: { description: 'Usuario dado de baja' },
      ...secured,
      404: problem('Usuario no encontrado'),
      409: problem('Un ADMIN no puede darse de baja a sí mismo'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/health',
    tags: ['Health'],
    summary: 'Liveness',
    responses: {
      200: ok(
        'El proceso responde',
        z.object({ status: z.literal('ok'), service: z.string(), version: z.string() }),
      ),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/health/ready',
    tags: ['Health'],
    summary: 'Readiness (base de datos)',
    responses: {
      200: ok('La base de datos responde', z.object({ status: z.literal('ready') })),
      503: ok('La base de datos no responde', z.object({ status: z.literal('unavailable') })),
    },
  });
  return registry;
}

/** Documento OpenAPI generado. */
export type OpenApiDocument = ReturnType<OpenApiGeneratorV31['generateDocument']>;

/**
 * Genera el documento OpenAPI 3.1.
 *
 * El servidor por defecto es relativo (`..` respecto de `/docs/`), de modo que "Try it
 * out" funciona igual en local que detrás del prefijo de etapa de API Gateway (`/dev`).
 *
 * @param config - Nombre, versión y etapa del servicio.
 * @returns El documento listo para servir como JSON.
 */
export function buildOpenApiDocument(
  config: Pick<AppConfig, 'serviceName' | 'version' | 'stage'>,
): OpenApiDocument {
  return new OpenApiGeneratorV31(buildRegistry().definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Users Microservice API',
      version: config.version,
      description:
        'Microservicio de gestión de usuarios con autenticación JWT y datos personales cifrados con AES-256-GCM. Los errores siguen RFC 9457 y cada respuesta incluye `x-correlation-id`.',
    },
    servers: [{ url: '..', description: `Este despliegue (${config.stage})` }],
    tags: [
      { name: 'Auth', description: 'Autenticación y sesiones' },
      { name: 'Users', description: 'Gestión de usuarios' },
      { name: 'Health', description: 'Sondas de salud' },
    ],
  });
}
