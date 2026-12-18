/**
 * @file Log de acceso por petición con `pino-http`.
 */
import type { RequestHandler } from 'express';
import { pinoHttp } from 'pino-http';
import { describeError, type Logger } from '../../shared/logger.js';

/**
 * Crea el middleware que escribe una línea JSON al terminar cada petición.
 *
 * Sólo se registran método, ruta, estado y duración: ni cabeceras ni cuerpos, para que
 * tokens y datos personales no lleguen a los logs. Las sondas de `/health` no se
 * registran para no llenar CloudWatch.
 *
 * @param logger - Logger del servicio.
 * @returns El middleware de Express.
 */
export function requestLogger(logger: Logger): RequestHandler {
  return pinoHttp({
    logger,
    genReqId: (req) => req.correlationId ?? 'sin-correlation-id',
    autoLogging: { ignore: (req) => req.url.startsWith('/health') },
    customLogLevel: (_req, res, error) => {
      if (error || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    customSuccessMessage: (req, res) => `${req.method} ${req.url} ${res.statusCode}`,
    customErrorMessage: (req, res) => `${req.method} ${req.url} ${res.statusCode}`,
    serializers: {
      req: (req: { method?: string; url?: string }) => ({ method: req.method, url: req.url }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      err: describeError,
    },
    wrapSerializers: false,
    quietReqLogger: true,
  });
}
