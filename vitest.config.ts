/**
 * @file Configuración de Vitest: proyectos `unit` e `integration` (con tiempos mayores por
 * MongoDB en memoria) y umbrales mínimos de cobertura que exige el CI.
 */
import { defineConfig } from 'vitest/config';

/**
 * Configuración de Vitest con dos proyectos.
 *
 * `unit` corre en paralelo sin infraestructura; `integration` levanta un MongoDB en
 * memoria por archivo y por eso necesita un tiempo de espera mayor.
 */
export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/server.ts', 'src/lambda/**', 'src/**/*.types.ts'],
      reporter: ['text', 'html', 'lcov'],
      thresholds: { lines: 85, functions: 85, statements: 85, branches: 75 },
    },
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          testTimeout: 60_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
