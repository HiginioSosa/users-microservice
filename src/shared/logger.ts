/**
 * @file Logger estructurado en JSON con pino.
 *
 * Cada línea lleva servicio, etapa y el correlation id de la petición en curso. Los campos
 * que pueden contener secretos o datos personales se reemplazan por `[REDACTED]` antes de
 * escribirse, aunque algún código los pase por error.
 */
import { pino, type Logger } from 'pino';
import type { AppConfig } from '../config/env.js';
import { currentContext } from './request-context.js';

export type { Logger } from 'pino';

/**
 * Rutas que pino censura en cualquier log. Cubren cabeceras de credenciales y los campos
 * personales del modelo de usuario, en raíz y anidados un nivel.
 */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'currentPassword',
  'passwordHash',
  'accessToken',
  'refreshToken',
  'token',
  'email',
  'telefono',
  'curp',
  '*.password',
  '*.currentPassword',
  '*.passwordHash',
  '*.accessToken',
  '*.refreshToken',
  '*.token',
  '*.email',
  '*.telefono',
  '*.curp',
];

/**
 * Crea el logger raíz del servicio.
 *
 * @param config - Configuración con nivel, servicio y etapa.
 * @param destination - Destino opcional de las líneas (por defecto, stdout).
 * @returns Un logger de pino que agrega el contexto de la petición a cada línea.
 */
export function createLogger(
  config: Pick<AppConfig, 'logLevel' | 'serviceName' | 'stage' | 'version'>,
  destination?: pino.DestinationStream,
): Logger {
  const options: pino.LoggerOptions = {
    level: config.logLevel,
    base: { service: config.serviceName, stage: config.stage, version: config.version },
    timestamp: pino.stdTimeFunctions.isoTime,
    messageKey: 'message',
    formatters: {
      level: (label) => ({ level: label }),
    },
    redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' },
    // Reemplaza el serializador estándar de pino, que agrega la traza del error.
    serializers: { err: describeError },
    mixin: () => {
      const context = currentContext();
      return context
        ? { correlationId: context.correlationId, awsRequestId: context.awsRequestId }
        : {};
    },
  };
  return destination ? pino(options, destination) : pino(options);
}

/**
 * Reduce un error desconocido a datos seguros para el log: nombre, código y mensaje.
 *
 * La traza (stack) se omite a propósito; el requisito es no escribir trazas en los logs.
 * Es idempotente: un objeto ya resumido conserva sus datos, porque pino vuelve a aplicar
 * este serializador a la clave `err`.
 *
 * @param error - Valor capturado en un `catch` o ya resumido.
 * @returns Un objeto serializable sin stack.
 */
export function describeError(error: unknown): { name: string; code?: unknown; message: string } {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const { name, code, message } = error as { name?: unknown; code?: unknown; message: unknown };
    const described = {
      name: typeof name === 'string' ? name : 'Error',
      message: String(message),
    };
    return code === undefined ? described : { ...described, code };
  }
  return { name: 'UnknownError', message: String(error) };
}
