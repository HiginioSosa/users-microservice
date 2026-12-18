import { describe, expect, it } from 'vitest';
import { createLogger, describeError } from '../../../src/shared/logger.js';
import { runWithContext } from '../../../src/shared/request-context.js';
import { captureLogs } from '../../helpers/log-capture.js';

const config = { logLevel: 'info', serviceName: 'svc', stage: 'test', version: '1.0.0' } as const;

describe('createLogger', () => {
  it('escribe JSON con servicio, etapa y correlation id del contexto', () => {
    const { stream, lines } = captureLogs();
    const logger = createLogger(config, stream);

    runWithContext({ correlationId: 'corr-12345678' }, () => {
      logger.info('hola');
    });

    expect(lines[0]).toMatchObject({
      level: 'info',
      message: 'hola',
      service: 'svc',
      stage: 'test',
      correlationId: 'corr-12345678',
    });
  });

  it('censura contraseñas, tokens y datos personales', () => {
    const { stream, lines } = captureLogs();
    const logger = createLogger(config, stream);

    logger.info(
      { password: 'x', email: 'a@b.mx', body: { curp: 'C', telefono: 'T', refreshToken: 'r' } },
      'datos',
    );

    const serialized = JSON.stringify(lines[0]);
    expect(serialized).not.toMatch(/a@b\.mx|"x"|"C"|"T"|"r"/);
    expect(lines[0]).toMatchObject({ password: '[REDACTED]', email: '[REDACTED]' });
  });
});

describe('describeError', () => {
  it('registra un error ya resumido sin perder su mensaje', () => {
    const { stream, lines } = captureLogs();
    const logger = createLogger(config, stream);

    logger.warn({ err: describeError(new TypeError('fetch failed')) }, 'falló');

    expect(lines[0]?.err).toEqual({ name: 'TypeError', message: 'fetch failed' });
  });

  it('conserva nombre, código y mensaje pero nunca la traza', () => {
    const error = Object.assign(new Error('falló'), { code: 11000 });

    const described = describeError(error);

    expect(described).toEqual({ name: 'Error', code: 11000, message: 'falló' });
    expect(described).not.toHaveProperty('stack');
    expect(describeError('texto')).toEqual({ name: 'UnknownError', message: 'texto' });
    expect(describeError(described)).toEqual(described);
  });
});
