/**
 * @file Punto de entrada local: levanta Express directo sobre un puerto.
 */
import { bootstrap, buildApp } from './container.js';
import { closeMongoClient } from './db/mongo.js';

const services = await bootstrap();
const { config, logger } = services;
const server = buildApp(services).listen(config.port, () => {
  logger.info({ port: config.port }, `API escuchando en http://localhost:${config.port}`);
  if (config.docs.enabled) logger.info(`Swagger UI en http://localhost:${config.port}/docs`);
});

/**
 * Cierra el servidor y la conexión a la base de datos al recibir una señal de apagado.
 *
 * @param signal - Señal recibida.
 */
function shutdown(signal: string): void {
  logger.info({ signal }, 'Apagando el servicio');
  server.close(() => {
    void closeMongoClient().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
