/**
 * @file Zod configurado para el servicio: mensajes de error en español.
 *
 * La configuración es global y se aplica al importar este módulo, así que todo esquema se
 * importa de aquí: así ningún esquema se evalúa antes de que exista. Sobre el locale `es`
 * se redactan a mano los dos mensajes más frecuentes en una API, que el locale genérico
 * deja poco claros: el campo que falta y el campo que no se admite.
 */
import { z } from 'zod';

z.config(z.locales.es());
z.config({
  customError: (issue) => {
    if (issue.code === 'unrecognized_keys') {
      return `Campo no permitido: ${issue.keys.join(', ')}`;
    }
    if (issue.code === 'invalid_type' && issue.input === undefined) return 'Es obligatorio';
    return undefined;
  },
});

export { z };
