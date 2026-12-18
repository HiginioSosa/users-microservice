/**
 * @file Punto único de importación de Zod para el servicio.
 *
 * Activa los mensajes de error en español una sola vez, antes de que se defina cualquier
 * esquema, para que todas las respuestas 400 hablen el mismo idioma que la API.
 */
import { z } from 'zod';

z.config(z.locales.es());

export { z };
