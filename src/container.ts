/**
 * @file Composición de dependencias (composition root).
 *
 * Es el único lugar que decide qué implementación concreta usa cada pieza. El servidor
 * local, la Lambda, los scripts y las pruebas de integración arman el servicio desde aquí.
 */
import type { Db } from 'mongodb';
import type { Express } from 'express';
import { createApp } from './app.js';
import { loadConfig, type AppConfig } from './config/env.js';
import { ensureIndexes } from './db/collections.js';
import { getMongoClient } from './db/mongo.js';
import { AuthService } from './modules/auth/auth.service.js';
import { MongoRefreshTokenRepository } from './modules/auth/refresh-token.repository.js';
import { TokenService } from './modules/auth/token.service.js';
import { PostalCodeClient } from './modules/integrations/postal-code.client.js';
import { UserCodec } from './modules/users/user.codec.js';
import { MongoUserRepository } from './modules/users/user.repository.js';
import { UserService } from './modules/users/user.service.js';
import { BlindIndex } from './shared/crypto/blind-index.js';
import { FieldCipher } from './shared/crypto/field-cipher.js';
import { BcryptPasswordHasher } from './shared/crypto/password-hasher.js';
import { createLogger, type Logger } from './shared/logger.js';

/** Servicios del dominio ya conectados a sus dependencias. */
export interface Services {
  /** Configuración validada. */
  config: AppConfig;
  /** Logger raíz del servicio. */
  logger: Logger;
  /** Base de datos conectada. */
  db: Db;
  /** Cifrado e índice ciego de datos personales. */
  codec: UserCodec;
  /** Persistencia de usuarios. */
  userRepository: MongoUserRepository;
  /** Persistencia de refresh tokens. */
  refreshTokenRepository: MongoRefreshTokenRepository;
  /** Emisión y verificación de tokens. */
  tokenService: TokenService;
  /** Casos de uso de usuarios. */
  userService: UserService;
  /** Casos de uso de autenticación. */
  authService: AuthService;
}

/** Opciones para sustituir piezas externas (sólo pruebas). */
export interface ServiceOverrides {
  /** `fetch` que usa el cliente de códigos postales. */
  fetchFn?: typeof fetch;
}

/**
 * Construye los servicios sobre una base de datos ya conectada.
 *
 * @param config - Configuración validada.
 * @param db - Base de datos del servicio.
 * @param logger - Logger del servicio.
 * @param overrides - Sustitutos de dependencias externas.
 * @returns Los servicios listos para usar.
 */
export function buildServices(
  config: AppConfig,
  db: Db,
  logger: Logger,
  overrides: ServiceOverrides = {},
): Services {
  const codec = new UserCodec(
    new FieldCipher(config.crypto.keys, config.crypto.activeKeyId),
    new BlindIndex(config.crypto.blindIndexKey),
  );
  const hasher = new BcryptPasswordHasher(config.security.bcryptRounds);
  const userRepository = new MongoUserRepository(db);
  const refreshTokenRepository = new MongoRefreshTokenRepository(db);
  const tokenService = new TokenService(config.jwt);
  const postalCodes = new PostalCodeClient({
    ...config.postalCode,
    logger,
    ...(overrides.fetchFn ? { fetchFn: overrides.fetchFn } : {}),
  });
  const userService = new UserService({
    repository: userRepository,
    codec,
    hasher,
    postalCodes,
    sessions: refreshTokenRepository,
    logger,
    lockout: config.security,
  });
  const authService = new AuthService({
    users: userRepository,
    codec,
    hasher,
    tokens: tokenService,
    refreshTokens: refreshTokenRepository,
    lockout: config.security,
    logger,
  });
  return {
    config,
    logger,
    db,
    codec,
    userRepository,
    refreshTokenRepository,
    tokenService,
    userService,
    authService,
  };
}

/**
 * Crea la aplicación HTTP a partir de los servicios.
 *
 * @param services - Servicios construidos con {@link buildServices}.
 * @returns La aplicación Express.
 */
export function buildApp(services: Services): Express {
  return createApp({
    config: services.config,
    logger: services.logger,
    userService: services.userService,
    authService: services.authService,
    tokenService: services.tokenService,
    userRepository: services.userRepository,
    isReady: async () => {
      await services.db.command({ ping: 1 });
      return true;
    },
  });
}

/**
 * Arranca el servicio completo: configuración, conexión, índices y servicios.
 *
 * @param env - Variables de entorno (ya con los secretos de AWS resueltos, si aplica).
 * @returns Los servicios conectados.
 * @throws {ConfigError} Si la configuración es inválida.
 * @throws {MongoError} Si no se puede conectar a la base o crear los índices.
 */
export async function bootstrap(env: NodeJS.ProcessEnv = process.env): Promise<Services> {
  const config = loadConfig(env);
  const logger = createLogger(config);
  const client = await getMongoClient(config);
  const db = client.db(config.db.name);
  if (config.db.ensureIndexes) {
    await ensureIndexes(db);
  }
  logger.info({ event: 'service.started', db: config.db.name }, 'Servicio inicializado');
  return buildServices(config, db, logger);
}
