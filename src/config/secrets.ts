/**
 * @file Lleva los secretos de AWS Secrets Manager a las variables de entorno.
 *
 * En AWS los secretos nunca viajan como variables de la Lambda: la función recibe sólo
 * los ARN (`APP_SECRET_ARN`, `DB_SECRET_ARN`) y aquí se resuelven una vez por arranque
 * en frío. Fuera de AWS no se define ningún ARN y el servicio usa el `.env` local.
 */
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

/** Contrato mínimo del cliente de Secrets Manager; permite sustituirlo en pruebas. */
export interface SecretReader {
  /**
   * Obtiene el valor en texto de un secreto.
   *
   * @param secretId - ARN o nombre del secreto.
   * @returns El `SecretString` del secreto.
   */
  read(secretId: string): Promise<string>;
}

/** Credenciales que AWS genera para el clúster de DocumentDB. */
interface DatabaseCredentials {
  username: string;
  password: string;
}

/**
 * Lector de secretos respaldado por el SDK v3 de AWS.
 *
 * La región y las credenciales salen del entorno de ejecución (el rol de la Lambda).
 */
export class AwsSecretReader implements SecretReader {
  private readonly client = new SecretsManagerClient({});

  /**
   * Obtiene el valor en texto de un secreto.
   *
   * @param secretId - ARN o nombre del secreto.
   * @returns El `SecretString` del secreto.
   * @throws {Error} Si el secreto no existe, no tiene valor de texto o falta permiso.
   */
  async read(secretId: string): Promise<string> {
    const output = await this.client.send(new GetSecretValueCommand({ SecretId: secretId }));
    if (!output.SecretString) {
      throw new Error('El secreto no tiene un valor de texto');
    }
    return output.SecretString;
  }
}

/**
 * Interpreta un secreto como objeto JSON de valores de texto.
 *
 * @param raw - Contenido del secreto.
 * @param label - Nombre del secreto para el mensaje de error (no su contenido).
 * @returns Pares clave/valor del secreto.
 * @throws {Error} Si el contenido no es un objeto JSON.
 */
function parseSecretObject(raw: string, label: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`El secreto ${label} no es JSON válido`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`El secreto ${label} debe ser un objeto JSON`);
  }
  return parsed as Record<string, unknown>;
}

/**
 * Construye la cadena de conexión de Amazon DocumentDB.
 *
 * DocumentDB exige TLS, no admite escrituras reintentables (`retryWrites=false`) y se
 * expone como réplica `rs0`. Las lecturas van a la instancia primaria: la autenticación
 * relee al usuario en cada petición y una réplica atrasada aceptaría por unos instantes un
 * token ya revocado o devolvería 404 justo después de un alta.
 *
 * @param credentials - Usuario y contraseña del clúster.
 * @param host - Endpoint del clúster.
 * @param port - Puerto del clúster.
 * @returns La URI `mongodb://` con las credenciales codificadas.
 */
export function buildDocumentDbUri(
  credentials: DatabaseCredentials,
  host: string,
  port: string,
): string {
  const user = encodeURIComponent(credentials.username);
  const password = encodeURIComponent(credentials.password);
  const params = new URLSearchParams({
    tls: 'true',
    replicaSet: 'rs0',
    readPreference: 'primary',
    retryWrites: 'false',
  });
  return `mongodb://${user}:${password}@${host}:${port}/?${params.toString()}`;
}

/**
 * Copia los secretos de la aplicación y de la base de datos a `env`.
 *
 * Una variable que ya existe en `env` no se sobrescribe, de modo que un valor local
 * explícito siempre gana. Sin `APP_SECRET_ARN` ni `DB_SECRET_ARN` no hace nada.
 *
 * @param env - Variables de entorno que se completan (normalmente `process.env`).
 * @param reader - Lector de secretos; por defecto, Secrets Manager.
 * @returns Una promesa que se cumple cuando `env` ya tiene los valores.
 * @throws {Error} Si un secreto no se puede leer o no tiene el formato esperado.
 */
export async function loadSecretsIntoEnv(
  env: NodeJS.ProcessEnv = process.env,
  reader: SecretReader = new AwsSecretReader(),
): Promise<void> {
  const appSecretArn = env.APP_SECRET_ARN;
  const dbSecretArn = env.DB_SECRET_ARN;

  if (appSecretArn) {
    const values = parseSecretObject(await reader.read(appSecretArn), 'APP_SECRET_ARN');
    for (const [key, value] of Object.entries(values)) {
      if (env[key] === undefined && typeof value === 'string') {
        env[key] = value;
      }
    }
  }

  if (dbSecretArn && env.MONGODB_URI === undefined) {
    const values = parseSecretObject(await reader.read(dbSecretArn), 'DB_SECRET_ARN');
    const { username, password } = values;
    const host = env.DB_HOST;
    if (typeof username !== 'string' || typeof password !== 'string' || !host) {
      throw new Error('DB_SECRET_ARN requiere username/password y la variable DB_HOST');
    }
    env.MONGODB_URI = buildDocumentDbUri({ username, password }, host, env.DB_PORT ?? '27017');
  }
}
