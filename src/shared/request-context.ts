/**
 * @file Contexto por petición propagado con `AsyncLocalStorage`.
 *
 * Permite que cualquier log emitido durante una petición (en el controlador, el servicio
 * o el repositorio) lleve el mismo correlation id sin pasarlo como parámetro.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** Datos que identifican la petición en curso. */
export interface RequestContext {
  /** Identificador de correlación entre servicios; viaja en `x-correlation-id`. */
  correlationId: string;
  /** Id de la invocación de Lambda, cuando corre en AWS. */
  awsRequestId?: string | undefined;
}

const storage = new AsyncLocalStorage<RequestContext>();

/**
 * Ejecuta una función dentro de un contexto de petición.
 *
 * @param context - Contexto de la petición.
 * @param fn - Función que se ejecuta con el contexto activo.
 * @returns Lo que devuelva `fn`.
 */
export function runWithContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

/**
 * Devuelve el contexto de la petición en curso.
 *
 * @returns El contexto, o `undefined` fuera de una petición (arranque, scripts).
 */
export function currentContext(): RequestContext | undefined {
  return storage.getStore();
}
