/**
 * @file Conexión a MongoDB / Amazon DocumentDB compartida entre invocaciones.
 *
 * En Lambda, el código fuera del handler sobrevive entre invocaciones del mismo
 * contenedor. La promesa de conexión se guarda a nivel de módulo: la primera invocación
 * conecta y las siguientes reutilizan el mismo `MongoClient` y su pool.
 */
import { MongoClient, type MongoClientOptions } from 'mongodb';
import type { AppConfig } from '../config/env.js';

let clientPromise: Promise<MongoClient> | undefined;

/**
 * Arma las opciones del driver a partir de la configuración.
 *
 * Sólo se usan opciones estándar que DocumentDB soporta. `retryWrites` no se fija aquí:
 * la URI de DocumentDB ya trae `retryWrites=false`.
 *
 * @param config - Configuración de base de datos y nombre del servicio.
 * @returns Opciones para `MongoClient`.
 */
export function buildClientOptions(
  config: Pick<AppConfig, 'db' | 'serviceName'>,
): MongoClientOptions {
  const options: MongoClientOptions = {
    appName: config.serviceName,
    maxPoolSize: config.db.maxPoolSize,
    minPoolSize: 0,
    maxIdleTimeMS: 60_000,
    serverSelectionTimeoutMS: config.db.serverSelectionTimeoutMS,
    connectTimeoutMS: 10_000,
  };
  if (config.db.tlsCAFile) {
    options.tls = true;
    options.tlsCAFile = config.db.tlsCAFile;
  }
  return options;
}

/**
 * Devuelve el cliente conectado, creándolo en la primera llamada.
 *
 * Si la conexión falla, la promesa se descarta para que la siguiente invocación lo
 * reintente en lugar de quedarse con un error en caché.
 *
 * @param config - Configuración de base de datos y nombre del servicio.
 * @returns El cliente conectado.
 */
export function getMongoClient(
  config: Pick<AppConfig, 'db' | 'serviceName'>,
): Promise<MongoClient> {
  clientPromise ??= new MongoClient(config.db.uri, buildClientOptions(config))
    .connect()
    .catch((error: unknown) => {
      clientPromise = undefined;
      throw error;
    });
  return clientPromise;
}

/**
 * Cierra la conexión compartida (scripts, pruebas y apagado del servidor local).
 *
 * @returns Una promesa que se cumple al cerrar el pool.
 */
export async function closeMongoClient(): Promise<void> {
  const pending = clientPromise;
  clientPromise = undefined;
  if (pending) {
    await (await pending).close();
  }
}
