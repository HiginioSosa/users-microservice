/**
 * @file Handler de AWS Lambda para API Gateway.
 *
 * El arranque (secretos, configuración, conexión, índices y app) ocurre una vez por
 * contenedor y se guarda a nivel de módulo; las invocaciones siguientes reutilizan la
 * misma conexión a la base de datos.
 */
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';
import serverless from 'serverless-http';
import { loadSecretsIntoEnv } from '../config/secrets.js';
import { bootstrap, buildApp } from '../container.js';

/** Firma del handler de Lambda para un proxy de API Gateway REST. */
type Handler = (event: APIGatewayProxyEvent, context: Context) => Promise<APIGatewayProxyResult>;

let ready: Promise<serverless.Handler> | undefined;

/**
 * Inicializa la app la primera vez y la envuelve con `serverless-http`.
 *
 * Si el arranque falla, la promesa se descarta para reintentar en la siguiente invocación.
 *
 * @returns El handler de `serverless-http`.
 */
function init(): Promise<serverless.Handler> {
  ready ??= (async () => {
    await loadSecretsIntoEnv();
    const services = await bootstrap();
    return serverless(buildApp(services), { requestId: 'x-request-id' });
  })().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

/**
 * Handler de la Lambda.
 *
 * `callbackWaitsForEmptyEventLoop = false` permite responder sin esperar a que se cierren
 * los sockets del pool de MongoDB, que deben seguir abiertos para la próxima invocación.
 *
 * @param event - Evento de API Gateway (REST, payload 1.0).
 * @param context - Contexto de la invocación.
 * @returns La respuesta HTTP para API Gateway.
 */
export const handler: Handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  const app = await init();
  return (await app(event, context)) as APIGatewayProxyResult;
};
