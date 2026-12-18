import { describe, expect, it } from 'vitest';
import { curpCheckDigit, isValidCurp } from '../../../src/modules/integrations/curp.js';

describe('isValidCurp', () => {
  it.each(['HEGG560427MVZRRL04', 'MAAR790213HMNRLF03', 'LOOA531113HTCPBN07', 'PEMJ000229MDFRRNA6'])(
    'acepta la CURP válida %s',
    (curp) => {
      expect(isValidCurp(curp)).toBe(true);
    },
  );

  it('rechaza un dígito verificador incorrecto', () => {
    expect(isValidCurp('HEGG560427MVZRRL05')).toBe(false);
  });

  it('rechaza estructura, entidad o sexo inválidos', () => {
    expect(isValidCurp('HEGG560427MVZRRL0')).toBe(false);
    expect(isValidCurp('HEGG560427MXXRRL04')).toBe(false);
    expect(isValidCurp('HEGG560427ZVZRRL04')).toBe(false);
    expect(isValidCurp('hegg560427mvzrrl04')).toBe(false);
  });

  it('rechaza fechas que no existen y respeta los años bisiestos', () => {
    expect(isValidCurp(`PEMJ010229MDFRRNA${curpCheckDigit('PEMJ010229MDFRRNA') ?? 0}`)).toBe(false);
    expect(isValidCurp(`PEMJ000230MDFRRNA${curpCheckDigit('PEMJ000230MDFRRNA') ?? 0}`)).toBe(false);
  });

  it('devuelve null si hay caracteres fuera del alfabeto', () => {
    expect(curpCheckDigit('HEGG560427MVZRRL*')).toBeNull();
  });
});
