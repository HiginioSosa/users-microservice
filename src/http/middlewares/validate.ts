/**
 * @file Middleware de validación de entrada con Zod.
 *
 * Valida `params`, `query` y `body` contra sus esquemas y deja los valores ya
 * transformados en `req.validated`. Los esquemas son estrictos: un campo desconocido o un
 * objeto donde se espera un texto (p. ej. `{"$gt": ""}`) es un 400, lo que cierra la
 * puerta a la inyección de operadores de MongoDB.
 */
import type { Request, RequestHandler } from 'express';
import type { ZodError, ZodType, z } from 'zod';
import { ValidationError, type FieldIssue } from '../../shared/errors.js';

/** Parte de la petición que se valida. */
export type RequestPart = 'params' | 'query' | 'body';

/** Esquemas por parte de la petición; las partes sin esquema no se validan. */
export type RequestSchemas = Partial<Record<RequestPart, ZodType>>;

/**
 * Convierte los problemas de Zod a la lista de campos de la respuesta 400.
 *
 * @param error - Error de Zod.
 * @param part - Parte de la petición donde ocurrió.
 * @returns Un problema por campo, con ruta `parte.campo`.
 */
export function zodIssues(error: ZodError, part?: RequestPart): FieldIssue[] {
  return error.issues.map((issue) => ({
    path: [part, ...issue.path.map(String)].filter(Boolean).join('.') || 'body',
    message: issue.message,
  }));
}

/**
 * Crea el middleware que valida la petición.
 *
 * @param schemas - Esquema de cada parte que se valida.
 * @returns El middleware; lanza {@link ValidationError} con todos los campos inválidos.
 */
export function validate(schemas: RequestSchemas): RequestHandler {
  return (req, _res, next) => {
    const issues: FieldIssue[] = [];
    const validated: Partial<Record<RequestPart, unknown>> = {};
    for (const part of ['params', 'query', 'body'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (result.success) {
        validated[part] = result.data;
      } else {
        issues.push(...zodIssues(result.error, part));
      }
    }
    if (issues.length > 0) {
      throw new ValidationError(issues);
    }
    req.validated = validated;
    next();
  };
}

/**
 * Lee una parte ya validada de la petición con el tipo de salida de su esquema.
 *
 * @param req - Petición que pasó por {@link validate}.
 * @param part - Parte que se lee.
 * @param _schema - Esquema usado al validar; sólo aporta el tipo.
 * @returns El valor validado y transformado.
 * @throws {Error} Si la ruta no montó `validate` para esa parte (error de programación).
 */
export function validated<S extends ZodType>(
  req: Request,
  part: RequestPart,
  _schema: S,
): z.output<S> {
  if (!req.validated || !(part in req.validated)) {
    throw new Error(`La ruta no valida "${part}" antes de leerlo`);
  }
  return req.validated[part] as z.output<S>;
}
