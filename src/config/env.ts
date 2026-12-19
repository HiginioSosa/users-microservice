/**
 * @file Carga y valida la configuración del servicio a partir de variables de entorno.
 *
 * Toda la configuración entra por aquí: el resto del código recibe un {@link AppConfig}
 * ya validado y nunca lee `process.env` directamente. Así un valor faltante o mal formado
 * detiene el arranque con un mensaje claro en lugar de fallar a mitad de una petición.
 */
import { z } from '../shared/zod.js';

/** Longitud exigida, en bytes, para las llaves de AES-256 y del índice ciego. */
export const KEY_LENGTH_BYTES = 32;

/** Formato válido de un identificador de llave: se incrusta en el dato cifrado. */
const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

/** Prefijo de los valores de ejemplo de `.env.example`. */
const PLACEHOLDER_PREFIX = 'REEMPLAZA_';

/**
 * Indica si un secreto ya no es el valor de ejemplo de `.env.example`.
 *
 * Copiar el archivo sin editarlo no debe arrancar con un secreto conocido por cualquiera
 * que lea el repositorio.
 *
 * @param value - Valor de la variable.
 * @returns `true` si no empieza con `REEMPLAZA_`.
 */
export const isNotPlaceholder = (value: string): boolean => !value.startsWith(PLACEHOLDER_PREFIX);

/**
 * Error de configuración. Enumera las variables inválidas sin incluir sus valores,
 * porque varias de ellas son secretos.
 */
export class ConfigError extends Error {
  /**
   * Crea el error con la lista de variables que fallaron.
   *
   * @param issues - Lista de problemas en formato `VARIABLE: motivo`.
   */
  constructor(readonly issues: string[]) {
    super(`Configuración inválida:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigError';
  }
}

/** Ambiente de ejecución reconocido por el servicio. */
export type NodeEnv = 'development' | 'test' | 'production';

/** Política ante la validación del código postal contra la API externa. */
export type PostalCodeValidationMode = 'strict' | 'lenient' | 'off';

/** Configuración tipada y validada del servicio. */
export interface AppConfig {
  /** Ambiente de Node (`NODE_ENV`). */
  nodeEnv: NodeEnv;
  /** Etapa de despliegue (`dev`, `qa`, `prod`…); se incluye en los logs. */
  stage: string;
  /** Nombre del servicio en logs y en el documento OpenAPI. */
  serviceName: string;
  /** Versión publicada en `/health` y en OpenAPI. */
  version: string;
  /** Puerto HTTP del servidor local. */
  port: number;
  /** Nivel mínimo de log de pino. */
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  /** Conexión a MongoDB / Amazon DocumentDB. */
  db: {
    /** Cadena de conexión completa. */
    uri: string;
    /** Base de datos que usa el servicio. */
    name: string;
    /** Ruta del certificado de la CA (DocumentDB exige TLS con su bundle). */
    tlsCAFile: string | undefined;
    /** Tamaño máximo del pool; en Lambda conviene un valor pequeño. */
    maxPoolSize: number;
    /** Tiempo máximo para encontrar un servidor disponible, en milisegundos. */
    serverSelectionTimeoutMS: number;
    /** Crea los índices al iniciar (operación idempotente). */
    ensureIndexes: boolean;
  };
  /** Material criptográfico para los datos personales. */
  crypto: {
    /** Llaves AES-256 por identificador; permite descifrar datos de llaves anteriores. */
    keys: ReadonlyMap<string, Buffer>;
    /** Identificador de la llave con la que se cifra todo dato nuevo. */
    activeKeyId: string;
    /** Llave HMAC del índice ciego del email; es distinta de las llaves de cifrado. */
    blindIndexKey: Buffer;
  };
  /** Emisión y verificación de tokens. */
  jwt: {
    /** Secreto HMAC del JWT de acceso (HS256). */
    secret: Uint8Array;
    /** Claim `iss` que se emite y se exige. */
    issuer: string;
    /** Claim `aud` que se emite y se exige. */
    audience: string;
    /** Vigencia del JWT de acceso, en segundos. */
    accessTtlSeconds: number;
    /** Vigencia del refresh token, en segundos. */
    refreshTtlSeconds: number;
  };
  /** Controles de seguridad HTTP y de autenticación. */
  security: {
    /** Costo de bcrypt (log2 de las rondas). */
    bcryptRounds: number;
    /** Orígenes permitidos por CORS; vacío desactiva CORS. */
    corsOrigins: string[];
    /** Valor de `trust proxy` de Express (saltos de proxy confiables). */
    trustProxy: number | boolean;
    /** Ventana del limitador de peticiones, en milisegundos. */
    rateLimitWindowMs: number;
    /** Peticiones permitidas por IP y ventana en toda la API. */
    rateLimitMax: number;
    /** Peticiones permitidas por IP y ventana en `/auth/*`. */
    authRateLimitMax: number;
    /** Intentos fallidos de login antes de bloquear la cuenta. */
    maxFailedLogins: number;
    /** Duración del bloqueo de cuenta, en minutos. */
    lockoutMinutes: number;
    /** Tamaño máximo del cuerpo JSON (formato de `bytes`, p. ej. `10kb`). */
    bodyLimit: string;
  };
  /** Publicación de la documentación interactiva. */
  docs: {
    /** Sirve Swagger UI en `/docs` y el JSON en `/docs/openapi.json`. */
    enabled: boolean;
  };
  /** Integración con la API pública de códigos postales. */
  postalCode: {
    /** Qué hacer si la API no responde: rechazar, aceptar o no consultar. */
    mode: PostalCodeValidationMode;
    /** URL base; se le concatena el código postal. */
    baseUrl: string;
    /** Tiempo máximo por intento, en milisegundos. */
    timeoutMs: number;
    /** Reintentos ante errores de red, tiempo agotado o respuestas 5xx. */
    retries: number;
  };
}

/** Booleano de una variable de entorno: acepta `true`/`false` y `1`/`0`. */
const booleanFromEnv = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

/**
 * Esquema de una llave de 32 bytes en base64 que se entrega ya decodificada.
 *
 * @param variable - Nombre de la variable, para el mensaje de error.
 * @returns Un esquema que transforma el texto en un `Buffer` de 32 bytes.
 */
const base64Key = (variable: string) =>
  z
    .string()
    .min(1)
    .transform((value, ctx) => {
      const key = Buffer.from(value, 'base64');
      if (key.length !== KEY_LENGTH_BYTES) {
        ctx.addIssue({
          code: 'custom',
          message: `${variable} debe decodificar a ${KEY_LENGTH_BYTES} bytes en base64`,
        });
        return z.NEVER;
      }
      return key;
    });

/**
 * Llavero de cifrado: un objeto JSON `{"kid":"llaveBase64"}` que se entrega como mapa de
 * identificador a llave de 32 bytes. Reporta cada llave inválida por separado.
 */
const keyRing = z
  .string()
  .min(1)
  .transform((value, ctx) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'debe ser un objeto JSON {"kid":"llaveBase64"}' });
      return z.NEVER;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      ctx.addIssue({ code: 'custom', message: 'debe ser un objeto JSON {"kid":"llaveBase64"}' });
      return z.NEVER;
    }
    const keys = new Map<string, Buffer>();
    for (const [kid, material] of Object.entries(parsed)) {
      if (!KEY_ID_PATTERN.test(kid)) {
        ctx.addIssue({ code: 'custom', message: `identificador de llave inválido: ${kid}` });
        continue;
      }
      const key = typeof material === 'string' ? Buffer.from(material, 'base64') : null;
      if (key?.length !== KEY_LENGTH_BYTES) {
        ctx.addIssue({
          code: 'custom',
          message: `la llave ${kid} debe decodificar a ${KEY_LENGTH_BYTES} bytes en base64`,
        });
        continue;
      }
      keys.set(kid, key);
    }
    if (keys.size === 0) {
      ctx.addIssue({ code: 'custom', message: 'debe contener al menos una llave' });
    }
    return keys;
  });

/**
 * Valor de `trust proxy` de Express: `true`, `false` o el número de saltos de proxy
 * confiables (`1` detrás de API Gateway).
 */
const trustProxy = z
  .string()
  .regex(/^(true|false|\d{1,2})$/, 'debe ser true, false o un número de saltos')
  .transform((value) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return Number(value);
  });

/**
 * Variables de entorno que acepta el servicio, con sus valores por defecto. Las reglas que
 * dependen de varias variables (llave activa en el llavero, costo de bcrypt en producción)
 * se validan al final con `superRefine`.
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    STAGE: z.string().min(1).default('local'),
    SERVICE_NAME: z.string().min(1).default('users-microservice'),
    SERVICE_VERSION: z.string().min(1).default('1.0.0'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, 'debe iniciar con mongodb:// o mongodb+srv://'),
    MONGODB_DB_NAME: z.string().min(1).default('users'),
    MONGODB_TLS_CA_FILE: z.string().min(1).optional(),
    MONGODB_MAX_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(5),
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().min(500).default(5_000),
    DB_ENSURE_INDEXES: booleanFromEnv.default(true),

    ENCRYPTION_KEYS: keyRing,
    ENCRYPTION_ACTIVE_KEY_ID: z.string().regex(KEY_ID_PATTERN),
    BLIND_INDEX_KEY: base64Key('BLIND_INDEX_KEY'),

    JWT_SECRET: z
      .string()
      .min(32, 'debe tener al menos 32 caracteres')
      .refine(isNotPlaceholder, 'sigue con el valor de ejemplo de .env.example'),
    JWT_ISSUER: z.string().min(1).default('users-microservice'),
    JWT_AUDIENCE: z.string().min(1).default('users-api'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
    REFRESH_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(300)
      .max(60 * 60 * 24 * 90)
      .default(60 * 60 * 24 * 7),

    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.url())),
    TRUST_PROXY: trustProxy.default(false),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).default(60_000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(100),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
    MAX_FAILED_LOGINS: z.coerce.number().int().min(1).max(100).default(5),
    LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1_440).default(15),
    BODY_LIMIT: z
      .string()
      .regex(/^\d+(b|kb|mb)$/i)
      .default('10kb'),

    SWAGGER_ENABLED: booleanFromEnv.default(true),

    POSTAL_CODE_VALIDATION: z.enum(['strict', 'lenient', 'off']).default('lenient'),
    POSTAL_CODE_API_URL: z.url({ protocol: /^https?$/ }).default('https://api.zippopotam.us/mx'),
    POSTAL_CODE_TIMEOUT_MS: z.coerce.number().int().min(100).max(10_000).default(2_000),
    POSTAL_CODE_RETRIES: z.coerce.number().int().min(0).max(3).default(1),
  })
  .superRefine((env, ctx) => {
    if (!env.ENCRYPTION_KEYS.has(env.ENCRYPTION_ACTIVE_KEY_ID)) {
      ctx.addIssue({
        code: 'custom',
        path: ['ENCRYPTION_ACTIVE_KEY_ID'],
        message: 'no existe en ENCRYPTION_KEYS',
      });
    }
    if (env.NODE_ENV === 'production' && env.BCRYPT_ROUNDS < 10) {
      ctx.addIssue({
        code: 'custom',
        path: ['BCRYPT_ROUNDS'],
        message: 'en producción debe ser al menos 10',
      });
    }
  });

/**
 * Construye la configuración del servicio validando cada variable.
 *
 * @param source - Variables de entorno de donde se lee (normalmente `process.env`).
 * @returns La configuración tipada, con llaves ya decodificadas a `Buffer`.
 * @throws {ConfigError} Si falta una variable obligatoria o alguna tiene un formato inválido.
 */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`),
    );
  }
  const env = result.data;
  return {
    nodeEnv: env.NODE_ENV,
    stage: env.STAGE,
    serviceName: env.SERVICE_NAME,
    version: env.SERVICE_VERSION,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    db: {
      uri: env.MONGODB_URI,
      name: env.MONGODB_DB_NAME,
      tlsCAFile: env.MONGODB_TLS_CA_FILE,
      maxPoolSize: env.MONGODB_MAX_POOL_SIZE,
      serverSelectionTimeoutMS: env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
      ensureIndexes: env.DB_ENSURE_INDEXES,
    },
    crypto: {
      keys: env.ENCRYPTION_KEYS,
      activeKeyId: env.ENCRYPTION_ACTIVE_KEY_ID,
      blindIndexKey: env.BLIND_INDEX_KEY,
    },
    jwt: {
      secret: new TextEncoder().encode(env.JWT_SECRET),
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      accessTtlSeconds: env.JWT_ACCESS_TTL_SECONDS,
      refreshTtlSeconds: env.REFRESH_TOKEN_TTL_SECONDS,
    },
    security: {
      bcryptRounds: env.BCRYPT_ROUNDS,
      corsOrigins: env.CORS_ORIGINS,
      trustProxy: env.TRUST_PROXY,
      rateLimitWindowMs: env.RATE_LIMIT_WINDOW_MS,
      rateLimitMax: env.RATE_LIMIT_MAX,
      authRateLimitMax: env.AUTH_RATE_LIMIT_MAX,
      maxFailedLogins: env.MAX_FAILED_LOGINS,
      lockoutMinutes: env.LOCKOUT_MINUTES,
      bodyLimit: env.BODY_LIMIT,
    },
    docs: { enabled: env.SWAGGER_ENABLED },
    postalCode: {
      mode: env.POSTAL_CODE_VALIDATION,
      baseUrl: env.POSTAL_CODE_API_URL.replace(/\/+$/, ''),
      timeoutMs: env.POSTAL_CODE_TIMEOUT_MS,
      retries: env.POSTAL_CODE_RETRIES,
    },
  };
}
