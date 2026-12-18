/**
 * @file Validación local de la CURP: estructura, fecha y dígito verificador.
 *
 * RENAPO no ofrece una API pública gratuita para confirmar que una CURP existe; lo que sí
 * se puede verificar sin red es que esté bien formada y que su último carácter coincida
 * con el algoritmo oficial del dígito verificador.
 */

/** Claves de entidad federativa válidas; `NE` es "nacido en el extranjero". */
const ENTIDADES =
  'AS|BC|BS|CC|CL|CM|CS|CH|DF|DG|GT|GR|HG|JC|MC|MN|MS|NT|NL|OC|PL|QT|QR|SP|SL|SR|TC|TS|TL|VZ|YN|ZS|NE';

/**
 * Estructura de la CURP: 4 letras, fecha AAMMDD, sexo (H, M o X), entidad, 3 consonantes
 * internas, homoclave (dígito hasta 1999, letra desde 2000) y dígito verificador.
 */
export const CURP_PATTERN = new RegExp(
  `^[A-Z][AEIOUX][A-Z]{2}\\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\\d|3[01])[HMX](${ENTIDADES})[B-DF-HJ-NP-TV-Z]{3}[A-Z\\d]\\d$`,
);

/** Alfabeto del algoritmo de RENAPO: la posición de cada carácter es su valor. */
const ALPHABET = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';

/**
 * Calcula el dígito verificador de los primeros 17 caracteres de una CURP.
 *
 * Cada carácter vale su posición en {@link ALPHABET} y se multiplica por un peso que va
 * de 18 a 2; el dígito es `(10 - suma % 10) % 10`.
 *
 * @param first17 - Los primeros 17 caracteres de la CURP, en mayúsculas.
 * @returns El dígito verificador (0–9), o `null` si hay un carácter fuera del alfabeto.
 */
export function curpCheckDigit(first17: string): number | null {
  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    const value = ALPHABET.indexOf(first17.charAt(i));
    if (value < 0) return null;
    sum += value * (18 - i);
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Indica si la fecha de nacimiento codificada existe en el calendario.
 *
 * El siglo se deduce de la homoclave: un dígito indica nacimiento hasta 1999 y una letra
 * desde 2000. Así, `29 de febrero` sólo es válido en años bisiestos.
 *
 * @param curp - CURP con estructura válida.
 * @returns `true` si la fecha existe.
 */
function hasValidBirthDate(curp: string): boolean {
  const century = /\d/.test(curp.charAt(16)) ? 1900 : 2000;
  const year = century + Number(curp.slice(4, 6));
  const month = Number(curp.slice(6, 8));
  const day = Number(curp.slice(8, 10));
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Valida una CURP completa.
 *
 * @param curp - CURP en mayúsculas, sin espacios.
 * @returns `true` si la estructura, la fecha y el dígito verificador son correctos.
 * @example isValidCurp('HEGG560427MVZRRL04') // true
 */
export function isValidCurp(curp: string): boolean {
  if (!CURP_PATTERN.test(curp) || !hasValidBirthDate(curp)) {
    return false;
  }
  return curpCheckDigit(curp.slice(0, 17)) === Number(curp.charAt(17));
}
