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
        example: [{ path: 'body.email', message: 'Debe ser un email válido' }],
      }),
  })
  .meta({ id: 'Problem', description: 'Error en formato RFC 9457 (application/problem+json)' });

/** Cabecera de entrada con el correlation id, común a todas las rutas. */
const correlationHeader = z.object({
  'x-correlation-id': z
    .string()
    .optional()
    .meta({ description: 'Id de correlación; si no se envía o no es válido, se genera uno' }),
});

/** Cabecera de respuesta con el correlation id, presente en todas las respuestas. */
const correlationResponseHeader = z.object({
  'x-correlation-id': z
    .string()
    .meta({ description: 'Id de correlación de la petición, para buscarla en los logs' }),
});

/**
 * Respuesta de error con su descripción.
 *
 * @param description - Cuándo ocurre.
 * @returns La configuración de respuesta para OpenAPI.
 */
const problem = (description: string): ResponseConfig => ({
  description,
  headers: correlationResponseHeader,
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
  headers: correlationResponseHeader,
  content: { 'application/json': { schema } },
});

/**
 * Respuesta exitosa sin cuerpo.
 *
 * @param description - Qué significa.
 * @returns La configuración de respuesta para OpenAPI.
 */
const noContent = (description: string): ResponseConfig => ({
  description,
  headers: correlationResponseHeader,
});

/**
 * Respuesta 401 con su desafío `WWW-Authenticate` (RFC 6750).
 *
 * @param description - Cuándo ocurre.
 * @returns La configuración de respuesta para OpenAPI.
 */
const unauthorized = (description: string): ResponseConfig => ({
  ...problem(description),
  headers: correlationResponseHeader.extend({
    'WWW-Authenticate': z.string().meta({
      description:
        'Desafío Bearer; con un token inválido, expirado o revocado incluye `error="invalid_token"`',
      example: 'Bearer realm="users-api", error="invalid_token"',
    }),
  }),
});

/** Respuesta 429 con las cabeceras del límite (draft IETF RateLimit). */
const tooManyRequests: ResponseConfig = {
  ...problem('Límite de peticiones excedido'),
  headers: correlationResponseHeader.extend({
    'Retry-After': z.string().meta({ description: 'Segundos que faltan para reintentar' }),
    RateLimit: z.string().meta({
      description: 'Estado del límite: restantes (`r`) y segundos para reiniciar (`t`)',
      example: '"100-in-1min"; r=0; t=42',
    }),
    'RateLimit-Policy': z.string().meta({
      description: 'Política aplicada: cuota (`q`) y ventana en segundos (`w`)',
      example: '"100-in-1min"; q=100; w=60',
    }),
  }),
};

/** Respuestas posibles en cualquier ruta del API. */
const common = {
  429: tooManyRequests,
  500: problem('Error interno'),
};
/** Respuestas de las rutas que reciben parámetros, query o cuerpo. */
const validated = { ...common, 400: problem('Datos de entrada inválidos') };
/** Respuestas de las rutas con cuerpo JSON. */
const withBody = {
  ...validated,
  413: problem('El cuerpo supera el tamaño máximo (10 kB por defecto)'),
  415: problem('El cuerpo no es application/json'),
};
/** 401 de las rutas autenticadas. */
const invalidToken = unauthorized('Token ausente, inválido, expirado o revocado');
/** Respuestas de las rutas exclusivas de ADMIN. */
const adminOnly = { 401: invalidToken, 403: problem('El usuario autenticado no es ADMIN') };
/** Respuestas de las rutas que admiten al ADMIN o al propio usuario. */
const adminOrSelf = {
  401: invalidToken,
  403: problem('Un USER intenta acceder a otro usuario'),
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
    operationId: 'login',
    security: [],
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
      ...withBody,
      401: unauthorized('Email o contraseña incorrectos, o cuenta bloqueada o inactiva'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/auth/refresh',
    operationId: 'refreshTokens',
    security: [],
    tags: ['Auth'],
    summary: 'Renovar tokens',
    description:
      'Cambia un refresh token por un par nuevo. Cada refresh token sirve una vez. Si uno ya rotado vuelve a presentarse se asume robo: en los 10 s siguientes a la rotación se revoca su sesión y, después, todas las sesiones del usuario junto con sus JWT.',
    request: {
      headers: correlationHeader,
      body: { content: { 'application/json': { schema: refreshBody } } },
    },
    responses: {
      200: ok('Tokens renovados', tokensResponse),
      ...withBody,
      401: unauthorized('Refresh token inválido, vencido o reutilizado'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/auth/logout',
    operationId: 'logout',
    security: [],
    tags: ['Auth'],
    summary: 'Cerrar sesión',
    description:
      'Revoca la sesión del refresh token. Con `allSessions: true` cierra todas las sesiones del usuario e invalida los JWT ya emitidos.',
    request: {
      headers: correlationHeader,
      body: { content: { 'application/json': { schema: logoutBody } } },
    },
    responses: { 204: noContent('Sesión cerrada (también si el token no existe)'), ...withBody },
  });
  registry.registerPath({
    method: 'get',
    path: '/auth/me',
    operationId: 'getCurrentUser',
    tags: ['Auth'],
    summary: 'Usuario autenticado',
    security,
    request: { headers: correlationHeader },
    responses: {
      200: ok('Usuario autenticado', userResponse),
      ...common,
      401: invalidToken,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/users',
    operationId: 'createUser',
    tags: ['Users'],
    summary: 'Alta de usuario (ADMIN)',
    description:
      'Crea un usuario. Email, teléfono y CURP se guardan cifrados con AES-256-GCM; la contraseña con bcrypt. El código postal se valida contra una API pública.',
    security,
    request: {
      headers: correlationHeader,
      body: { content: { 'application/json': { schema: createUserBody } } },
    },
    responses: {
      201: {
        ...ok('Usuario creado (sin contraseña)', userResponse),
        headers: correlationResponseHeader.extend({
          Location: z.string().meta({ description: 'Ruta del usuario creado' }),
        }),
      },
      ...withBody,
      ...adminOnly,
      409: problem('El email ya está registrado'),
      503: problem('La API de códigos postales no está disponible (modo strict)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/users',
    operationId: 'listUsers',
    tags: ['Users'],
    summary: 'Listado paginado (ADMIN)',
    security,
    request: { headers: correlationHeader, query: listUsersQuery },
    responses: { 200: ok('Página de usuarios', userPageResponse), ...validated, ...adminOnly },
  });
  registry.registerPath({
    method: 'get',
    path: '/users/{id}',
    operationId: 'getUser',
    tags: ['Users'],
    summary: 'Consulta por id (ADMIN o el propio usuario)',
    security,
    request: { headers: correlationHeader, params: userIdParams },
    responses: {
      200: ok('Usuario con datos descifrados', userResponse),
      ...validated,
      ...adminOrSelf,
      404: problem('Usuario no encontrado'),
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/users/{id}',
    operationId: 'updateUser',
    tags: ['Users'],
    summary: 'Actualización parcial (ADMIN o el propio usuario)',
    description:
      'Un USER sólo se modifica a sí mismo y no puede cambiar su rol ni su estatus. Quien cambia su propia contraseña o su email debe enviar `currentPassword`; si falta o no coincide responde 400 (`body.currentPassword`) y el fallo cuenta para el bloqueo de cuenta. `null` en `telefono`, `curp` o `codigoPostal` elimina el dato. Cambiar contraseña, rol o estatus invalida las sesiones del usuario.',
    security,
    request: {
      headers: correlationHeader,
      params: userIdParams,
      body: { content: { 'application/json': { schema: updateUserBody } } },
    },
    responses: {
      200: ok('Usuario actualizado', userResponse),
      ...withBody,
      ...adminOrSelf,
      403: problem('Un USER intenta modificar a otro usuario o cambiar su rol o estatus'),
      404: problem('Usuario no encontrado'),
      409: problem('Email duplicado o un ADMIN intenta cambiar su propio rol o estatus'),
      503: problem('La API de códigos postales no está disponible (modo strict)'),
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/users/{id}',
    operationId: 'deleteUser',
    tags: ['Users'],
    summary: 'Baja lógica (ADMIN)',
    description:
      'Marca al usuario como INACTIVO, registra la fecha de baja y revoca sus sesiones. Es idempotente.',
    security,
    request: { headers: correlationHeader, params: userIdParams },
    responses: {
      204: noContent('Usuario dado de baja'),
      ...validated,
      ...adminOnly,
      404: problem('Usuario no encontrado'),
      409: problem('Un ADMIN no puede darse de baja a sí mismo'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/health',
    operationId: 'getLiveness',
    security: [],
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
    operationId: 'getReadiness',
    security: [],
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
 * out" funciona igual en local, en la URL de execute-api con su prefijo de etapa
 * (`/<stage>`) y en un dominio propio, que no lleva prefijo.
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
