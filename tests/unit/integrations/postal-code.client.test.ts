import { describe, expect, it, vi } from 'vitest';
import { PostalCodeClient } from '../../../src/modules/integrations/postal-code.client.js';
import { ServiceUnavailableError, ValidationError } from '../../../src/shared/errors.js';
import { createLogger } from '../../../src/shared/logger.js';

const logger = createLogger({ logLevel: 'silent', serviceName: 's', stage: 't', version: '1' });
const found = () =>
  new Response(JSON.stringify({ places: [{ state: 'Distrito Federal' }] }), { status: 200 });

/** Crea un cliente con un `fetch` simulado. */
const clientWith = (fetchFn: typeof fetch, mode: 'strict' | 'lenient' | 'off' = 'lenient') =>
  new PostalCodeClient({
    mode,
    baseUrl: 'https://api.example.com/mx',
    timeoutMs: 50,
    retries: 1,
    backoffMs: 1,
    logger,
    fetchFn,
  });

describe('PostalCodeClient', () => {
  it('devuelve el estado de un código existente y consulta la URL esperada', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(found());

    await expect(clientWith(fetchFn).validate('06600')).resolves.toEqual({
      estado: 'Distrito Federal',
    });
    expect(fetchFn).toHaveBeenCalledWith('https://api.example.com/mx/06600', expect.any(Object));
  });

  it('rechaza con 400 un código que no existe', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 404 }));

    await expect(clientWith(fetchFn, 'strict').validate('00000')).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('reintenta un 5xx y luego tiene éxito', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(found());

    await expect(clientWith(fetchFn).validate('06600')).resolves.toEqual({
      estado: 'Distrito Federal',
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('corta por timeout y, en modo lenient, acepta sin estado', async () => {
    const slow: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('timeout', 'TimeoutError'));
        });
      });
    const fetchFn = vi.fn(slow);

    await expect(clientWith(fetchFn, 'lenient').validate('06600')).resolves.toEqual({});
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('en modo strict responde 503 si la API no está disponible', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));

    await expect(clientWith(fetchFn, 'strict').validate('06600')).rejects.toBeInstanceOf(
      ServiceUnavailableError,
    );
  });

  it('trata una respuesta con formato inesperado como no disponible', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ places: [] }), { status: 200 }));

    await expect(clientWith(fetchFn, 'lenient').validate('06600')).resolves.toEqual({});
  });

  it('en modo off no consulta la API', async () => {
    const fetchFn = vi.fn<typeof fetch>();

    await expect(clientWith(fetchFn, 'off').validate('06600')).resolves.toEqual({});
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('no construye URLs con valores que no sean 5 dígitos', async () => {
    const fetchFn = vi.fn<typeof fetch>();

    await expect(clientWith(fetchFn).lookup('../../admin')).rejects.toThrow(RangeError);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
