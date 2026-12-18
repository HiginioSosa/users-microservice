/**
 * @file Lambda de operaciones: tareas de mantenimiento que necesitan acceso a la base.
 *
 * DocumentDB vive en subredes privadas, así que las tareas que en local se corren como
 * scripts (seed del ADMIN, índices, re-cifrado) se ejecutan en AWS invocando esta función
 * dentro de la misma VPC:
 *
 * `aws lambda invoke --function-name <OpsFunction> --payload '{"action":"seed-admin"}' out.json`
 */
import type { Context } from 'aws-lambda';
import { loadSecretsIntoEnv } from '../config/secrets.js';
import { bootstrap } from '../container.js';
import { ensureIndexes } from '../db/collections.js';
import { reencryptAllUsers } from '../modules/users/reencrypt.js';
import { readSeedAdminInput, seedAdmin } from '../modules/users/seed-admin.js';
import { describeError } from '../shared/logger.js';

/** Acciones disponibles. */
export const OPS_ACTIONS = ['seed-admin', 'ensure-indexes', 'reencrypt'] as const;

/** Evento de invocación. */
export interface OpsEvent {
  /** Acción a ejecutar. */
  action: (typeof OPS_ACTIONS)[number];
}

/** Resultado de la invocación; nunca incluye datos personales ni secretos. */
export interface OpsResult {
  /** Acción ejecutada. */
  action: string;
  /** `true` si terminó bien. */
  ok: boolean;
  /** Resumen de la acción o del error. */
  result: Record<string, unknown>;
}

/**
 * Ejecuta la acción de mantenimiento solicitada.
 *
 * @param event - Evento con la acción.
 * @param context - Contexto de la invocación.
 * @returns El resumen de la ejecución.
 */
export async function handler(event: Partial<OpsEvent>, context: Context): Promise<OpsResult> {
  context.callbackWaitsForEmptyEventLoop = false;
  const action = event.action;
  if (!action || !OPS_ACTIONS.includes(action)) {
    return {
      action: String(action),
      ok: false,
      result: { error: `Acción desconocida; usa una de: ${OPS_ACTIONS.join(', ')}` },
    };
  }
  await loadSecretsIntoEnv();
  const services = await bootstrap();
  try {
    switch (action) {
      case 'seed-admin': {
        const outcome = await seedAdmin(
          {
            users: services.userService,
            repository: services.userRepository,
            codec: services.codec,
          },
          readSeedAdminInput(process.env),
        );
        return { action, ok: outcome.status !== 'exists_not_admin', result: { ...outcome } };
      }
      case 'ensure-indexes':
        await ensureIndexes(services.db);
        return { action, ok: true, result: { indexes: 'ok' } };
      case 'reencrypt': {
        const outcome = await reencryptAllUsers({
          repository: services.userRepository,
          codec: services.codec,
          logger: services.logger,
        });
        return { action, ok: true, result: { ...outcome } };
      }
    }
  } catch (error) {
    services.logger.error({ err: describeError(error), action }, 'Falló la operación');
    return { action, ok: false, result: { error: describeError(error).message } };
  }
}
