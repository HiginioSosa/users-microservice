/**
 * @file Propiedades que los middlewares del servicio agregan a `Request` de Express.
 */
import type { Actor } from '../modules/users/user.types.js';
import type { RequestPart } from '../http/middlewares/validate.js';

declare global {
  namespace Express {
    /** Petición de Express con los datos que agregan los middlewares del servicio. */
    interface Request {
      /** Id de la invocación de Lambda, asignado por el handler de `src/lambda/api.ts`. */
      awsRequestId?: string;
      /** Correlation id de la petición, asignado por `correlationId()`. */
      correlationId?: string;
      /** Usuario autenticado, asignado por `authenticate()`. */
      auth?: Actor;
      /** Entrada validada y transformada, asignada por `validate()`. */
      validated?: Partial<Record<RequestPart, unknown>>;
    }
  }
}

export {};
