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
 * Si el arranque falla, la causa se registra sin traza y la promesa se descarta para
 * reintentar en la siguiente invocación.
 *
 * @returns El handler de `serverless-http`.
 * @throws {Error} Con un mensaje genérico si no se pudieron cargar los secretos, validar
 *   la configuración o conectar a la base; {@link handler} lo convierte en un 503.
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
 * Respuesta RFC 9457 para cuando el servicio no pudo arrancar.
 *
 * Se arma aquí y no con el manejador de errores de Express porque la app todavía no
 * existe. No relanza el error: si la Lambda fallara, el runtime registraría su traza y
 * API Gateway respondería un 502 sin formato.
 *
 * @param event - Evento de API Gateway; aporta la ruta para `instance`.
 * @param context - Contexto de la invocación; su id sirve de `correlationId`.
 * @returns Un 503 `application/problem+json` con `Retry-After`.
 */
function startupFailure(event: APIGatewayProxyEvent, context: Context): APIGatewayProxyResult {
  return {
    statusCode: 503,
    headers: {
      'content-type': 'application/problem+json',
      'cache-control': 'no-store',
      'retry-after': '5',
    },
    body: JSON.stringify({
      type: 'urn:users-microservice:problem:service_unavailable',
      title: 'Service Unavailable',
      status: 503,
      detail: 'El servicio no está disponible; intenta de nuevo en unos segundos',
      instance: event.path,
      code: 'service_unavailable',
      correlationId: context.awsRequestId,
    }),
  };
}

/**
 * Handler de la Lambda.
 *
 * `callbackWaitsForEmptyEventLoop = false` permite responder sin esperar a que se cierren
 * los sockets del pool de MongoDB, que deben seguir abiertos para la próxima invocación.
 * Si el arranque falla responde un 503 en vez de lanzar el error.
 *
 * @param event - Evento de API Gateway (REST, payload 1.0).
 * @param context - Contexto de la invocación.
 * @returns La respuesta HTTP para API Gateway.
 */
export const handler: Handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  let app: serverless.Handler;
  try {
    app = await init();
  } catch {
    return startupFailure(event, context);
  }
  return (await app(event, context)) as APIGatewayProxyResult;
};
