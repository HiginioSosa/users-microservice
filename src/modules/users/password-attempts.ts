/**
 * @file Verificación de contraseñas con bloqueo por intentos fallidos.
 *
 * El login y el cambio de datos sensibles (que pide `currentPassword`) comparten el mismo
 * contador por cuenta: un token robado no sirve para adivinar la contraseña sin bloquear
 * la cuenta, igual que no sirve el formulario de login.
 */
import type { PasswordHasher } from '../../shared/crypto/password-hasher.js';
import type { Logger } from '../../shared/logger.js';
import type { UserRepository } from './user.repository.js';
import type { UserRecord } from './user.types.js';

/** Resultado de verificar una contraseña. */
export type AttemptOutcome = 'ok' | 'invalid' | 'locked';

/** Política de bloqueo. */
export interface LockoutPolicy {
  /** Intentos fallidos que bloquean la cuenta. */
  maxFailedLogins: number;
  /** Duración del bloqueo, en minutos. */
  lockoutMinutes: number;
}

/** Dependencias del verificador. */
export interface PasswordAttemptsDeps {
  /** Contador atómico de intentos y bloqueo. */
  repository: Pick<UserRepository, 'reserveLoginAttempt' | 'lockAccount' | 'resetFailedLogins'>;
  /** Comparación de contraseñas. */
  hasher: PasswordHasher;
  /** Política de bloqueo. */
  lockout: LockoutPolicy;
  /** Logger para los eventos de seguridad. */
  logger: Logger;
}

/**
 * Verifica contraseñas contando cada intento contra el bloqueo de la cuenta.
 *
 * El intento se reserva de forma atómica **antes** de comparar, así que peticiones
 * simultáneas no consiguen más comparaciones que el máximo. Con la cuenta bloqueada se
 * compara contra un hash señuelo, para que el tiempo de respuesta no lo delate.
 */
export class PasswordAttempts {
  /**
   * Crea el verificador.
   *
   * @param deps - Dependencias del verificador.
   */
  constructor(private readonly deps: PasswordAttemptsDeps) {}

  /**
   * Compara `candidate` con la contraseña del usuario y actualiza su contador.
   *
   * @param user - Usuario cuya contraseña se verifica.
   * @param candidate - Contraseña recibida.
   * @param now - Momento del intento.
   * @param source - Prefijo de los eventos de log (`auth.login`, `user.password_check`).
   * @returns `ok` si coincide (y reinicia el contador), `invalid` si no, o `locked` si la
   *   cuenta está bloqueada (aunque la contraseña fuera correcta).
   */
  async verify(
    user: UserRecord,
    candidate: string,
    now: Date,
    source: 'auth.login' | 'user.password_check',
  ): Promise<AttemptOutcome> {
    const { repository, hasher, lockout, logger } = this.deps;
    const lockUntil = new Date(now.getTime() + lockout.lockoutMinutes * 60_000);
    const attempt = await repository.reserveLoginAttempt(user.id, now);

    if (attempt === null || attempt > lockout.maxFailedLogins) {
      if (attempt !== null) await repository.lockAccount(user.id, lockUntil);
      await hasher.verifyDummy(candidate);
      logger.warn({ event: `${source}.locked`, userId: user.id }, 'Intento sobre cuenta bloqueada');
      return 'locked';
    }
    if (!(await hasher.verify(candidate, user.passwordHash))) {
      const locked = attempt >= lockout.maxFailedLogins;
      if (locked) await repository.lockAccount(user.id, lockUntil);
      logger.warn(
        { event: locked ? 'auth.account.locked' : `${source}.failed`, userId: user.id },
        locked ? 'Cuenta bloqueada por intentos fallidos' : 'Contraseña incorrecta',
      );
      return locked ? 'locked' : 'invalid';
    }
    await repository.resetFailedLogins(user.id, now);
    return 'ok';
  }
}
