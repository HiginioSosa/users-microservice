/**
 * @file Utilidad común de los scripts de operación: arranca el servicio, ejecuta la tarea
 * y cierra la conexión, terminando con código 1 si algo falla.
 */
import { bootstrap, type Services } from '../src/container.js';
import { closeMongoClient } from '../src/db/mongo.js';
import { describeError } from '../src/shared/logger.js';

/**
 * Ejecuta una tarea con los servicios conectados.
 *
 * @param task - Tarea a ejecutar; su resultado se imprime como JSON.
 * @returns Una promesa que se cumple al terminar y cerrar la conexión.
 */
export async function runTask(task: (services: Services) => Promise<unknown>): Promise<void> {
  try {
    const services = await bootstrap();
    const result = await task(services);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`Error: ${describeError(error).message}`);
    process.exitCode = 1;
  } finally {
    await closeMongoClient();
  }
}
