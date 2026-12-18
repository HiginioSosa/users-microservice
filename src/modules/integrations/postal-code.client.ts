/**
 * @file Validación de códigos postales de México contra una API pública.
 *
 * Por defecto consulta Zippopotam.us (`GET /mx/{cp}`), que no requiere llave. Cada
 * intento tiene un tiempo máximo y los fallos transitorios (red, tiempo agotado, 5xx) se
 * reintentan con espera creciente. Un 404 significa que el código no existe.
 */
import { z } from '../../shared/zod.js';
import type { PostalCodeValidationMode } from '../../config/env.js';
import { ServiceUnavailableError, ValidationError } from '../../shared/errors.js';
import { describeError, type Logger } from '../../shared/logger.js';

/** Datos del código postal que se agregan al usuario. */
export interface PostalCodeInfo {
  /** Estado de la República, o `undefined` si no se pudo consultar. */
  estado?: string | undefined;
}

/** Resultado de consultar la API externa. */
export type PostalCodeLookup =
  { status: 'found'; estado: string } | { status: 'not_found' } | { status: 'unavailable' };

/** Contrato que usa el servicio de usuarios; permite sustituir la integración en pruebas. */
export interface PostalCodeValidator {
  /**
   * Valida un código postal y devuelve sus datos.
   *
   * @param codigoPostal - Código de 5 dígitos, ya validado en formato.
   * @returns Los datos del código; vacío si no se consultó o la API no respondió en modo `lenient`.
   */
  validate(codigoPostal: string): Promise<PostalCodeInfo>;
}

/** Opciones del cliente. */
export interface PostalCodeClientOptions {
  /** Política ante fallos de la API. */
  mode: PostalCodeValidationMode;
  /** URL base; se le concatena `/{cp}`. */
  baseUrl: string;
  /** Tiempo máximo por intento, en milisegundos. */
  timeoutMs: number;
  /** Reintentos ante fallos transitorios. */
  retries: number;
  /** Logger del servicio. */
  logger: Logger;
  /** Implementación de `fetch`; se sustituye en pruebas. */
  fetchFn?: typeof fetch;
  /** Espera base entre reintentos, en milisegundos. */
  backoffMs?: number;
}

/** Forma mínima de la respuesta de Zippopotam.us que se necesita. */
const responseSchema = z.object({
  places: z.array(z.object({ state: z.string().min(1) })).min(1),
});

/** Códigos postales de México: 5 dígitos. Se valida antes de construir la URL. */
const POSTAL_CODE = /^\d{5}$/;

/**
 * Espera el tiempo indicado.
 *
 * @param ms - Milisegundos de espera.
 * @returns Una promesa que se cumple al terminar la espera.
 */
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Cliente de la API de códigos postales con timeout, reintentos y política de fallo. */
export class PostalCodeClient implements PostalCodeValidator {
  private readonly fetchFn: typeof fetch;
  private readonly backoffMs: number;

  /**
   * Crea el cliente.
   *
   * @param options - Configuración del cliente.
   */
  constructor(private readonly options: PostalCodeClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.backoffMs = options.backoffMs ?? 150;
  }

  /**
   * Consulta la API, reintentando los fallos transitorios.
   *
   * @param codigoPostal - Código de 5 dígitos.
   * @returns `found` con el estado, `not_found` si la API responde 404, o `unavailable`.
   * @throws {RangeError} Si el código no tiene 5 dígitos; así nunca se arma una URL con texto libre.
   */
  async lookup(codigoPostal: string): Promise<PostalCodeLookup> {
    if (!POSTAL_CODE.test(codigoPostal)) {
      throw new RangeError('El código postal debe tener 5 dígitos');
    }
    const url = `${this.options.baseUrl}/${codigoPostal}`;
    for (let attempt = 0; attempt <= this.options.retries; attempt += 1) {
      if (attempt > 0) await sleep(this.backoffMs * attempt);
      try {
        const response = await this.fetchFn(url, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(this.options.timeoutMs),
        });
        if (response.status === 404) return { status: 'not_found' };
        if (response.status >= 500) {
          this.options.logger.warn(
            { status: response.status, attempt },
            'API de códigos postales respondió con error',
          );
          continue;
        }
        if (!response.ok) {
          this.options.logger.warn(
            { status: response.status },
            'Respuesta inesperada de la API de códigos postales',
          );
          return { status: 'unavailable' };
        }
        const parsed = responseSchema.safeParse(await response.json());
        if (!parsed.success) {
          this.options.logger.warn('La API de códigos postales devolvió un formato inesperado');
          return { status: 'unavailable' };
        }
        return { status: 'found', estado: parsed.data.places[0]?.state ?? '' };
      } catch (error) {
        this.options.logger.warn(
          { err: describeError(error), attempt },
          'Falló la consulta de código postal',
        );
      }
    }
    return { status: 'unavailable' };
  }

  /**
   * Valida un código postal aplicando la política configurada.
   *
   * - `off`: no consulta; acepta el código sólo por formato.
   * - `lenient`: si la API no responde, acepta el código sin estado y lo registra.
   * - `strict`: si la API no responde, rechaza la operación con 503.
   *
   * En todos los modos, un código que la API reporta como inexistente es un 400.
   *
   * @param codigoPostal - Código de 5 dígitos.
   * @returns Los datos del código postal.
   * @throws {ValidationError} Si el código no existe.
   * @throws {ServiceUnavailableError} En modo `strict`, si la API no está disponible.
   */
  async validate(codigoPostal: string): Promise<PostalCodeInfo> {
    if (this.options.mode === 'off') return {};
    const result = await this.lookup(codigoPostal);
    switch (result.status) {
      case 'found':
        return { estado: result.estado };
      case 'not_found':
        throw new ValidationError([
          { path: 'body.codigoPostal', message: 'El código postal no existe' },
        ]);
      case 'unavailable':
        if (this.options.mode === 'strict') {
          throw new ServiceUnavailableError(
            'No se pudo validar el código postal; intenta más tarde',
          );
        }
        this.options.logger.warn('Código postal aceptado sin validar: la API no está disponible');
        return {};
    }
  }
}
