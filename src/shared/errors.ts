/**
 * @file Errores de aplicación con su estado HTTP.
 *
 * Los servicios lanzan estas clases sin conocer Express; el manejador central de errores
 * las traduce a respuestas `application/problem+json` (RFC 9457). Cualquier otro error se
 * trata como interno y nunca expone su mensaje al cliente.
 */

/** Detalle de un campo inválido en una respuesta 400. */
export interface FieldIssue {
  /** Ruta del campo, p. ej. `body.email` o `query.limit`. */
  path: string;
  /** Mensaje legible para el cliente. */
  message: string;
}

/** Error esperado del negocio, con estado HTTP y código estable para el cliente. */
export class AppError extends Error {
  /**
   * Crea el error.
   *
   * @param status - Estado HTTP que corresponde al error.
   * @param code - Código estable en `snake_case` que el cliente puede interpretar.
   * @param message - Mensaje seguro para mostrar al cliente.
   * @param issues - Campos inválidos, sólo en errores de validación.
   */
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues?: FieldIssue[],
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** 400: la petición no cumple el contrato de entrada. */
export class ValidationError extends AppError {
  /**
   * Crea el error de validación.
   *
   * @param issues - Campos inválidos.
   * @param message - Resumen para el cliente.
   */
  constructor(issues: FieldIssue[], message = 'La petición contiene datos inválidos') {
    super(400, 'validation_error', message, issues);
  }
}

/** 401: falta autenticación o las credenciales/token no son válidos. */
export class UnauthorizedError extends AppError {
  /**
   * Crea el error de autenticación.
   *
   * @param message - Mensaje para el cliente; nunca indica qué dato falló.
   * @param code - Código estable (`invalid_credentials`, `token_expired`…).
   */
  constructor(message = 'Autenticación requerida', code = 'unauthorized') {
    super(401, code, message);
  }
}

/** 403: el usuario está autenticado pero no tiene permiso. */
export class ForbiddenError extends AppError {
  /**
   * Crea el error de autorización.
   *
   * @param message - Mensaje para el cliente.
   */
  constructor(message = 'No tienes permiso para realizar esta acción') {
    super(403, 'forbidden', message);
  }
}

/** 404: el recurso no existe. */
export class NotFoundError extends AppError {
  /**
   * Crea el error de recurso inexistente.
   *
   * @param message - Mensaje para el cliente.
   */
  constructor(message = 'Recurso no encontrado') {
    super(404, 'not_found', message);
  }
}

/** 409: la operación choca con el estado actual (email duplicado, autobaja…). */
export class ConflictError extends AppError {
  /**
   * Crea el error de conflicto.
   *
   * @param message - Mensaje para el cliente.
   * @param code - Código estable del conflicto.
   */
  constructor(message: string, code = 'conflict') {
    super(409, code, message);
  }
}

/** 503: una dependencia externa necesaria no está disponible. */
export class ServiceUnavailableError extends AppError {
  /**
   * Crea el error de dependencia no disponible.
   *
   * @param message - Mensaje para el cliente.
   */
  constructor(message = 'Servicio no disponible temporalmente') {
    super(503, 'service_unavailable', message);
  }
}

/** 429: el cliente superó el límite de peticiones. */
export class TooManyRequestsError extends AppError {
  /**
   * Crea el error de límite de peticiones.
   *
   * @param message - Mensaje para el cliente.
   */
  constructor(message = 'Demasiadas peticiones; intenta de nuevo más tarde') {
    super(429, 'too_many_requests', message);
  }
}
