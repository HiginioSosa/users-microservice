/**
 * @file Middleware que asigna el correlation id de cada petición.
 */
import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { runWithContext } from '../../shared/request-context.js';

/** Cabecera por la que entra y sale el correlation id. */
export const CORRELATION_HEADER = 'x-correlation-id';

/**
 * Formato aceptado para un correlation id recibido. Limitar caracteres y longitud evita
 * inyectar saltos de línea o textos enormes en los logs.
 */
const SAFE_ID = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * Reutiliza el `x-correlation-id` entrante si es seguro o genera uno nuevo, lo devuelve en
 * la respuesta y ejecuta el resto de la cadena dentro del contexto de la petición.
 *
 * En Lambda, `serverless-http` copia el id de la invocación a `x-request-id`; se guarda
 * aparte para poder cruzar el log con CloudWatch.
 *
 * @returns El middleware de Express.
 */
export function correlationId(): RequestHandler {
  return (req, res, next) => {
    const incoming = req.get(CORRELATION_HEADER);
    const id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
    const awsRequestId = req.get('x-request-id');
    req.correlationId = id;
    res.setHeader(CORRELATION_HEADER, id);
    runWithContext(
      {
        correlationId: id,
        awsRequestId: awsRequestId && SAFE_ID.test(awsRequestId) ? awsRequestId : undefined,
      },
      next,
    );
  };
}
