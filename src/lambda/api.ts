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
import { describeError } from '../shared/logger.js';

/** Firma del handler de Lambda para un proxy de API Gateway REST. */
type Handler = (event: APIGatewayProxyEvent, context: Context) => Promise<APIGatewayProxyResult>;

let ready: Promise<serverless.Handler> | undefined;

/**
 * Inicializa la app la primera vez y la envuelve con `serverless-http`.
 *
 * Si el arranque falla, la causa se registra sin traza, la promesa se descarta para
 * reintentar en la siguiente invocación y la invocación falla con un error genérico.
 *
 * @returns El handler de `serverless-http`.
 * @throws {Error} Con un mensaje genérico si no se pudieron cargar los secretos, validar
 *   la configuración o conectar a la base.
 */
function init(): Promise<serverless.Handler> {
  ready ??= (async () => {
    await loadSecretsIntoEnv();
    const services = await bootstrap();
    return serverless(buildApp(services), {
      // El id de la invocación viaja como propiedad, no como cabecera, para que un cliente
      // no pueda falsearlo en los logs.
      request: (request: Express.Request, _event: unknown, context: Context) => {
        request.awsRequestId = context.awsRequestId;
      },
    });
  })().catch((error: unknown) => {
    ready = undefined;
    console.error(
      JSON.stringify({
        level: 'fatal',
        message: 'No se pudo iniciar',
        error: describeError(error),
      }),
    );
    throw new Error('No se pudo iniciar el servicio');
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
