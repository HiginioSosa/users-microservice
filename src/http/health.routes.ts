/**
 * @file Sondas de salud del servicio.
 */
import { Router } from 'express';

/**
 * Crea el router de salud.
 *
 * - `GET /health`: el proceso responde (liveness); no toca la base de datos.
 * - `GET /health/ready`: la base de datos responde (readiness); 503 si no.
 *
 * @param info - Datos públicos del servicio.
 * @param info.service - Nombre del servicio.
 * @param info.version - Versión desplegada.
 * @param isReady - Comprueba las dependencias; `true` si están disponibles.
 * @returns El router para montar en `/health`.
 */
export function createHealthRouter(
  info: { service: string; version: string },
  isReady: () => Promise<boolean>,
): Router {
  const router = Router();
  router.get('/', (_req, res) => {
    res.json({ status: 'ok', service: info.service, version: info.version });
  });
  router.get('/ready', async (_req, res) => {
    const ready = await isReady().catch(() => false);
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'unavailable' });
  });
  return router;
}
