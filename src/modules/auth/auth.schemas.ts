/**
 * @file Esquemas Zod de las rutas de autenticación.
 */
import { z } from '../../shared/zod.js';
import { emailSchema } from '../users/user.schemas.js';

/** Refresh token: 32 bytes en base64url (43 caracteres). */
const refreshTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'Formato de refresh token inválido')
  .meta({
    description: 'Refresh token de un solo uso',
    example: 'q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c',
  });

/** Cuerpo de `POST /auth/login`. */
export const loginBody = z
  .strictObject({
    email: emailSchema.meta({
      description: 'Email de la cuenta, en cualquier capitalización',
      example: 'admin@example.com',
      format: 'email',
    }),
    password: z.string().min(1).max(1024).meta({ example: 'CambiaEstaClave123!' }),
  })
  .meta({ id: 'LoginRequest', description: 'Credenciales de acceso' });

/** Cuerpo de `POST /auth/refresh`. */
export const refreshBody = z
  .strictObject({ refreshToken: refreshTokenSchema })
  .meta({ id: 'RefreshRequest', description: 'Refresh token vigente' });

/** Cuerpo de `POST /auth/logout`. */
export const logoutBody = z
  .strictObject({
    refreshToken: refreshTokenSchema,
    allSessions: z
      .boolean()
      .default(false)
      .meta({ description: 'Cierra todas las sesiones e invalida todos los JWT emitidos' }),
  })
  .meta({ id: 'LogoutRequest', description: 'Cierre de sesión' });

/** Respuesta de login y refresh. */
export const tokensResponse = z
  .object({
    accessToken: z.string().meta({ example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' }),
    tokenType: z.literal('Bearer'),
    expiresIn: z.number().int().meta({ description: 'Segundos de vigencia', example: 900 }),
    refreshToken: refreshTokenSchema,
    refreshExpiresIn: z.number().int().meta({ example: 604_800 }),
  })
  .meta({ id: 'AuthTokens', description: 'Tokens de acceso y renovación' });
