/**
 * @file Captura las líneas de log de pino para verificar qué se registra y qué se redacta.
 */
import { Writable } from 'node:stream';

/**
 * Crea un destino de pino que guarda cada línea JSON en memoria.
 *
 * @returns El stream y las líneas ya parseadas.
 */
export function captureLogs(): { stream: Writable; lines: Record<string, unknown>[] } {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      for (const line of chunk.toString('utf8').split('\n').filter(Boolean)) {
        lines.push(JSON.parse(line) as Record<string, unknown>);
      }
      callback();
    },
  });
  return { stream, lines };
}
