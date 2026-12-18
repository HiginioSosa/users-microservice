/**
 * @file Tipos del dominio de usuarios, independientes de Express y de MongoDB.
 */

/** Roles disponibles. */
export const ROLES = ['ADMIN', 'USER'] as const;
/** Rol de un usuario: `ADMIN` administra a todos; `USER` sólo a sí mismo. */
export type Rol = (typeof ROLES)[number];

/** Estatus disponibles. */
export const ESTATUSES = ['ACTIVO', 'INACTIVO'] as const;
/** Estatus de un usuario; `INACTIVO` no puede autenticarse. */
export type Estatus = (typeof ESTATUSES)[number];

/**
 * Usuario tal como se persiste: los datos personales van cifrados y el email además
 * tiene su índice ciego para búsquedas.
 */
export interface UserRecord {
  /** Identificador (ObjectId en hexadecimal). */
  id: string;
  /** Nombre completo, en claro. */
  nombre: string;
  /** Email cifrado con AES-256-GCM. */
  emailEnc: string;
  /** HMAC-SHA256 del email normalizado; único. */
  emailHash: string;
  /** Teléfono cifrado, si se registró. */
  telefonoEnc?: string | undefined;
  /** CURP cifrada, si se registró. */
  curpEnc?: string | undefined;
  /** Código postal de 5 dígitos, si se registró. */
  codigoPostal?: string | undefined;
  /** Estado de la República que corresponde al código postal, si se pudo consultar. */
  estado?: string | undefined;
  /** Hash bcrypt de la contraseña. */
  passwordHash: string;
  /** Rol del usuario. */
  rol: Rol;
  /** Estatus del usuario. */
  estatus: Estatus;
  /** Versión de sesión: al incrementarla se invalidan todos los JWT emitidos. */
  tokenVersion: number;
  /** Intentos fallidos de login consecutivos. */
  failedLoginAttempts: number;
  /** Fin del bloqueo por intentos fallidos, o `null` si no está bloqueado. */
  lockUntil: Date | null;
  /** Momento de la baja lógica, o `null` si sigue activo. */
  deletedAt: Date | null;
  /** Alta del registro. */
  createdAt: Date;
  /** Última modificación del registro. */
  updatedAt: Date;
}

/** Campos cifrados del usuario, tal como se guardan. */
export type EncryptedColumns = Partial<Pick<UserRecord, 'emailEnc' | 'telefonoEnc' | 'curpEnc'>>;

/** Usuario que se devuelve por la API: datos descifrados y sin secretos. */
export interface PublicUser {
  id: string;
  nombre: string;
  email: string;
  telefono?: string | undefined;
  curp?: string | undefined;
  codigoPostal?: string | undefined;
  estado?: string | undefined;
  rol: Rol;
  estatus: Estatus;
  createdAt: string;
  updatedAt: string;
}

/** Quién ejecuta una operación; lo construye el middleware de autenticación. */
export interface Actor {
  /** Id del usuario autenticado. */
  id: string;
  /** Rol vigente del usuario, leído de la base de datos en cada petición. */
  rol: Rol;
}

/** Resultado de una consulta paginada. */
export interface Page<T> {
  /** Elementos de la página. */
  data: T[];
  /** Datos de paginación. */
  meta: {
    /** Página actual, desde 1. */
    page: number;
    /** Tamaño de página solicitado. */
    limit: number;
    /** Total de elementos que cumplen el filtro. */
    total: number;
    /** Total de páginas; 0 si no hay elementos. */
    totalPages: number;
  };
}
