/**
 * @file Manejo centralizado de errores con respuestas RFC 9457 (`application/problem+json`).
 *
 * Es el único lugar que decide qué ve el cliente cuando algo falla: los errores esperados
 * conservan su mensaje y los inesperados se reducen a un 500 genérico. Ninguna respuesta
 * incluye trazas, mensajes internos ni datos personales.
 */
import type { ErrorRequestHandler, Request, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError, NotFoundError, type FieldIssue } from '../../shared/errors.js';
import { describeError, type Logger } from '../../shared/logger.js';
import { zodIssues } from './validate.js';

/** Cuerpo de una respuesta de error. */
export interface ProblemDetails {
  /** URI que identifica el tipo de problema. */
  type: string;
  /** Resumen del tipo de problema según el estado HTTP. */
  title: string;
  /** Estado HTTP. */
  status: number;
  /** Explicación para el cliente. */
  detail: string;
  /** Ruta de la petición que falló (sin query string). */
  instance: string;
  /** Código estable del error. */
  code: string;
  /** Correlation id para buscar la petición en los logs. */
  correlationId?: string | undefined;
  /** Campos inválidos, en errores 400. */
  errors?: FieldIssue[] | undefined;
}

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

/** Error que lanza `body-parser` (lo usa `express.json`). */
interface BodyParserError {
  type?: string;
  status?: number;
}

/**
 * Traduce cualquier error a estado, código y mensaje seguros.
 *
 * @param error - Error capturado.
 * @returns Estado HTTP, código, mensaje y campos inválidos si los hay.
 */
function classify(error: unknown): {
  status: number;
  code: string;
  detail: string;
  issues?: FieldIssue[];
} {
  if (error instanceof AppError) {
    return { status: error.status, code: error.code, detail: error.message, issues: error.issues };
  }
  if (error instanceof ZodError) {
    return {
      status: 400,
      code: 'validation_error',
      detail: 'La petición contiene datos inválidos',
      issues: zodIssues(error),
    };
  }
  const bodyError = error as BodyParserError;
  switch (bodyError.type) {
    case 'entity.parse.failed':
      return { status: 400, code: 'invalid_json', detail: 'El cuerpo no es JSON válido' };
    case 'entity.too.large':
      return {
        status: 413,
        code: 'payload_too_large',
        detail: 'El cuerpo excede el tamaño permitido',
      };
    case 'encoding.unsupported':
    case 'charset.unsupported':
      return { status: 415, code: 'unsupported_encoding', detail: 'Codificación no soportada' };
    default:
      return { status: 500, code: 'internal_error', detail: 'Ocurrió un error inesperado' };
  }
}

/**
 * Arma el cuerpo de error para una petición.
 *
 * @param req - Petición que falló.
 * @param status - Estado HTTP.
 * @param code - Código estable.
 * @param detail - Mensaje para el cliente.
 * @param issues - Campos inválidos.
 * @returns El documento `problem+json`.
 */
export function buildProblem(
  req: Request,
  status: number,
  code: string,
  detail: string,
  issues?: FieldIssue[],
): ProblemDetails {
  return {
    type: `urn:users-microservice:problem:${code}`,
    title: TITLES[status] ?? 'Error',
    status,
    detail,
    instance: req.path,
    code,
    correlationId: req.correlationId,
    errors: issues && issues.length > 0 ? issues : undefined,
  };
}

/** Códigos de error que indican un token de acceso presente pero inutilizable. */
const INVALID_TOKEN_CODES = new Set(['invalid_token', 'token_expired', 'token_revoked']);

/**
 * Arma la cabecera `WWW-Authenticate` de un 401 según RFC 6750 §3.
 *
 * Sin token sólo se anuncia el esquema; con un token inválido, expirado o revocado se
 * añade `error="invalid_token"`, que indica al cliente que debe renovarlo.
 *
 * @param code - Código de error de la respuesta.
 * @returns El valor de la cabecera.
 */
function wwwAuthenticate(code: string): string {
  const challenge = 'Bearer realm="users-api"';
  return INVALID_TOKEN_CODES.has(code) ? `${challenge}, error="invalid_token"` : challenge;
}

/**
 * Crea el manejador central de errores.
 *
 * Los 5xx se registran como `error` con nombre, código y mensaje (sin traza); los 4xx
 * quedan en el log de la petición, que ya incluye el estado.
 *
 * @param logger - Logger del servicio.
 * @returns El middleware de error de Express.
 */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const { status, code, detail, issues } = classify(error);
    if (status >= 500) {
      logger.error(
        { err: describeError(error), path: req.path, method: req.method },
        'Error no controlado',
      );
    } else if (status === 401 || status === 403) {
      logger.warn({ code, path: req.path, method: req.method }, 'Acceso rechazado');
    }
    if (status === 401) res.setHeader('WWW-Authenticate', wwwAuthenticate(code));
    res
      .status(status)
      .type('application/problem+json')
      .json(buildProblem(req, status, code, detail, issues));
  };
}

/**
 * Responde 404 a cualquier ruta que no exista.
 *
 * @returns El middleware de Express.
 */
export function notFoundHandler(): RequestHandler {
  return (_req, _res, next) => {
    next(new NotFoundError('La ruta solicitada no existe'));
  };
}
