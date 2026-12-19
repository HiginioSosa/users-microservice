# Users Microservice

Microservicio de gestión de usuarios para una plataforma interna. Permite dar de alta,
consultar, actualizar y dar de baja usuarios, los autentica con JWT y cifra sus datos
personales con **AES-256-GCM** antes de guardarlos.

Corre igual como servidor Express en local y como **AWS Lambda detrás de API Gateway**.
La infraestructura está descrita con **AWS SAM** y es compatible con **Amazon DocumentDB**.

|                 |                                                                             |
| --------------- | --------------------------------------------------------------------------- |
| Lenguaje        | TypeScript 6 (ESM, modo estricto) sobre Node.js 22+                         |
| HTTP            | Express 5 · `serverless-http` para Lambda                                   |
| Datos           | MongoDB 7 / Amazon DocumentDB 5.0 (driver oficial `mongodb`)                |
| Validación      | Zod 4 (los mismos esquemas generan el OpenAPI)                              |
| Seguridad       | AES-256-GCM (`node:crypto`), bcrypt, JWT HS256 (`jose`), helmet, rate limit |
| Documentación   | OpenAPI 3.1 + Swagger UI en `/docs`                                         |
| Pruebas         | Vitest + Supertest + MongoDB en memoria (157 pruebas, ~95 % de cobertura)   |
| Infraestructura | AWS SAM: Lambda, API Gateway, IAM, VPC, DocumentDB, Secrets Manager, WAF    |
| CI/CD           | GitHub Actions (calidad, CodeQL, despliegue con OIDC)                       |
| Demo            | <https://api-kodeit.higiniososa.com> · Swagger UI en `/docs`                |

---

## Contenido

1. [Ejecución en local](#ejecución-en-local)
2. [Variables de entorno](#variables-de-entorno)
3. [Endpoints](#endpoints)
4. [Ejemplos de requests](#ejemplos-de-requests)
5. [Decisiones de diseño](#decisiones-de-diseño)
6. [Seguridad](#seguridad)
7. [Arquitectura y estructura](#arquitectura-y-estructura)
8. [Pruebas y calidad](#pruebas-y-calidad)
9. [Limitaciones conocidas](#limitaciones-conocidas)
10. [Despliegue en AWS](#despliegue-en-aws)
11. [Puntos extra implementados](#puntos-extra-implementados)

---

## Ejecución en local

**Requisitos:** Node.js 22.12 o superior y Docker (o un MongoDB accesible).

```bash
# 1. Dependencias
npm ci

# 2. Configuración: copia el ejemplo y genera secretos nuevos
cp .env.example .env
npm run secrets:generate          # pega la salida en .env (reemplaza los valores de ejemplo)
# Edita SEED_ADMIN_PASSWORD en .env (mínimo 12 caracteres)

# 3. Base de datos
docker compose up -d mongo

# 4. Primer usuario ADMIN (idempotente)
npm run seed:admin

# 5. API en modo desarrollo (recarga al guardar)
npm run dev
```

- API: <http://localhost:3000>
- Swagger UI: <http://localhost:3000/docs>
- OpenAPI JSON: <http://localhost:3000/docs/openapi.json>

Otras formas de ejecutarla:

| Modo           | Comando                                      |
| -------------- | -------------------------------------------- |
| Compilado      | `npm run build && npm start`                 |
| Todo en Docker | `docker compose --profile api up -d --build` |

### Scripts

| Script                                                          | Qué hace                                                                 |
| --------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `npm run dev`                                                   | Servidor con recarga automática (`tsx watch`)                            |
| `npm run check`                                                 | Lint + tipos + todas las pruebas                                         |
| `npm test` / `test:unit` / `test:integration` / `test:coverage` | Pruebas                                                                  |
| `npm run seed:admin`                                            | Crea el primer ADMIN desde `SEED_ADMIN_*`                                |
| `npm run db:indexes`                                            | Crea los índices (también se crean al arrancar)                          |
| `npm run keys:reencrypt`                                        | Re-cifra los datos con la llave activa (rotación)                        |
| `npm run secrets:generate`                                      | Genera llaves y secretos nuevos (`-- --json` para Secrets Manager)       |
| `npm run build:lambda`                                          | Empaqueta las Lambdas en `dist/lambda/` con esbuild                      |
| `npm run smoke:lambda`                                          | Importa cada paquete fuera del repo para detectar dependencias faltantes |
| `npm run certs:docdb`                                           | Descarga el certificado de la CA de DocumentDB                           |
| `npm run openapi:export`                                        | Escribe `dist/openapi.json`                                              |

---

## Variables de entorno

Todas se validan al arrancar (`src/config/env.ts`): si falta una o tiene formato inválido,
el servicio no inicia y el error lista las variables afectadas **sin mostrar sus valores**.
[`.env.example`](.env.example) trae las de uso local con comentarios.

| Variable                                                         | Obligatoria  | Default                            | Descripción                                                             |
| ---------------------------------------------------------------- | :----------: | ---------------------------------- | ----------------------------------------------------------------------- |
| `NODE_ENV` / `STAGE`                                             |              | `development` / `local`            | Ambiente; `production` exige `BCRYPT_ROUNDS` ≥ 10                       |
| `PORT` / `LOG_LEVEL`                                             |              | `3000` / `info`                    | Puerto local y nivel de log                                             |
| `SERVICE_NAME` / `SERVICE_VERSION`                               |              | `users-microservice` / `1.0.0`     | Se incluyen en cada línea de log y en `/health`                         |
| `MONGODB_URI`                                                    |      ✔       | —                                  | Cadena de conexión (`mongodb://` o `mongodb+srv://`)                    |
| `MONGODB_DB_NAME`                                                |              | `users`                            | Base de datos                                                           |
| `MONGODB_TLS_CA_FILE`                                            |              | —                                  | CA de DocumentDB (`certs/global-bundle.pem`)                            |
| `MONGODB_MAX_POOL_SIZE` / `MONGODB_SERVER_SELECTION_TIMEOUT_MS`  |              | `5` / `5000`                       | Pool de conexiones y tiempo para encontrar el servidor                  |
| `DB_ENSURE_INDEXES`                                              |              | `true`                             | Crea los índices al arrancar                                            |
| `ENCRYPTION_KEYS`                                                |      ✔       | —                                  | JSON `{"k1":"<32 bytes base64>"}`; varias llaves para rotar             |
| `ENCRYPTION_ACTIVE_KEY_ID`                                       |      ✔       | —                                  | Llave con la que se cifra lo nuevo                                      |
| `BLIND_INDEX_KEY`                                                |      ✔       | —                                  | Llave HMAC (32 bytes base64) del índice del email                       |
| `JWT_SECRET`                                                     |      ✔       | —                                  | Secreto HS256, mínimo 32 caracteres                                     |
| `JWT_ISSUER` / `JWT_AUDIENCE`                                    |              | `users-microservice` / `users-api` | Claims `iss` y `aud`                                                    |
| `JWT_ACCESS_TTL_SECONDS`                                         |              | `900`                              | Vigencia del JWT de acceso (15 min)                                     |
| `REFRESH_TOKEN_TTL_SECONDS`                                      |              | `604800`                           | Vigencia del refresh token (7 días)                                     |
| `BCRYPT_ROUNDS`                                                  |              | `12`                               | Costo de bcrypt (mínimo 10 en producción)                               |
| `MAX_FAILED_LOGINS` / `LOCKOUT_MINUTES`                          |              | `5` / `15`                         | Bloqueo por intentos fallidos                                           |
| `RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_MAX`                         |              | `100` / `10`                       | Peticiones por IP y ventana (global / `/auth`)                          |
| `RATE_LIMIT_WINDOW_MS` / `BODY_LIMIT`                            |              | `60000` / `10kb`                   | Ventana del rate limit y tamaño máximo del cuerpo                       |
| `CORS_ORIGINS`                                                   |              | vacío                              | Orígenes permitidos, separados por coma                                 |
| `TRUST_PROXY`                                                    |              | `false`                            | Saltos de proxy confiables (`1` en API Gateway)                         |
| `SWAGGER_ENABLED`                                                |              | `true`                             | Publica `/docs`                                                         |
| `POSTAL_CODE_VALIDATION`                                         |              | `lenient`                          | `strict`, `lenient` u `off`                                             |
| `POSTAL_CODE_API_URL`                                            |              | Zippopotam.us                      | API pública de códigos postales                                         |
| `POSTAL_CODE_TIMEOUT_MS` / `POSTAL_CODE_RETRIES`                 |              | `2000` / `1`                       | Timeout por intento y reintentos ante fallas transitorias               |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` / `SEED_ADMIN_NOMBRE` | para el seed | —                                  | Primer ADMIN                                                            |
| `APP_SECRET_ARN` / `DB_SECRET_ARN`                               |    en AWS    | —                                  | Secretos que se cargan de Secrets Manager                               |
| `DB_HOST` / `DB_PORT`                                            |    en AWS    | — / `27017`                        | Endpoint de DocumentDB para armar la URI con `DB_SECRET_ARN`            |
| `REQUIRE_DOCDB_CA`                                               |              | —                                  | Sólo para `build:lambda`: con `true` falla si falta la CA de DocumentDB |

En AWS ninguna llave viaja como variable de la Lambda: la función recibe sólo los ARN y
lee los valores de **Secrets Manager** en el arranque en frío.

---

## Endpoints

| Método   | Ruta                          | Acceso                    | Descripción                                      |
| -------- | ----------------------------- | ------------------------- | ------------------------------------------------ |
| `POST`   | `/auth/login`                 | Pública                   | Email + password → JWT de acceso y refresh token |
| `POST`   | `/users`                      | ADMIN                     | Alta; responde `201` sin password                |
| `GET`    | `/users/:id`                  | ADMIN o el propio usuario | Consulta con datos descifrados                   |
| `GET`    | `/users`                      | ADMIN                     | Paginado (`page`, `limit`) y filtro `estatus`    |
| `PATCH`  | `/users/:id`                  | ADMIN o el propio usuario | Actualización parcial; un USER no cambia su rol  |
| `DELETE` | `/users/:id`                  | ADMIN                     | Baja lógica; responde `204`                      |
| `POST`   | `/auth/refresh`               | Pública                   | Rota el refresh token _(extra)_                  |
| `POST`   | `/auth/logout`                | Pública                   | Cierra una sesión o todas _(extra)_              |
| `GET`    | `/auth/me`                    | Autenticado               | Usuario actual _(extra)_                         |
| `GET`    | `/health`, `/health/ready`    | Pública                   | Liveness y readiness _(extra)_                   |
| `GET`    | `/docs`, `/docs/openapi.json` | Pública                   | Swagger UI y OpenAPI 3.1 _(extra)_               |

### Modelo de usuario

| Campo                     | Tipo   | Reglas                                                                         |
| ------------------------- | ------ | ------------------------------------------------------------------------------ |
| `nombre`                  | string | Requerido, 2–100 caracteres                                                    |
| `email`                   | string | Requerido, formato válido, único; **cifrado**                                  |
| `telefono`                | string | Opcional, 10 dígitos; **cifrado**                                              |
| `curp`                    | string | Opcional, formato y dígito verificador válidos; **cifrada**                    |
| `codigoPostal`            | string | Opcional _(extra)_, 5 dígitos validados contra una API pública                 |
| `password`                | string | Requerido en el alta, mínimo 8 caracteres y máximo 72 bytes; nunca se devuelve |
| `rol`                     | enum   | `ADMIN` \| `USER`; por defecto `USER`                                          |
| `estatus`                 | enum   | `ACTIVO` \| `INACTIVO`; por defecto `ACTIVO`                                   |
| `createdAt` / `updatedAt` | date   | Automáticos                                                                    |

### Formato de errores

Todos los errores siguen **RFC 9457** (`application/problem+json`) e incluyen el
`correlationId` para buscarlos en los logs:

```json
{
  "type": "urn:users-microservice:problem:validation_error",
  "title": "Bad Request",
  "status": 400,
  "detail": "La petición contiene datos inválidos",
  "instance": "/users",
  "code": "validation_error",
  "correlationId": "0b7c5a8e-3f0e-4c1d-9b0a-1e2f3a4b5c6d",
  "errors": [{ "path": "body.telefono", "message": "Debe tener exactamente 10 dígitos" }]
}
```

| Código        | Cuándo                                                                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`         | Entrada inválida, JSON mal formado, id no válido, campo desconocido, `currentPassword` faltante o incorrecto                                  |
| `401`         | Sin token, token inválido, expirado o revocado; credenciales incorrectas                                                                      |
| `403`         | Autenticado pero sin permiso (rol o recurso ajeno). Va antes que la validación: un USER que pide otro id recibe 403 aunque el id sea inválido |
| `404`         | Usuario o ruta inexistente                                                                                                                    |
| `409`         | Email duplicado; un ADMIN cambia su propio rol o estatus o se da de baja                                                                      |
| `413` / `415` | Cuerpo demasiado grande / no es JSON                                                                                                          |
| `429`         | Límite de peticiones                                                                                                                          |
| `503`         | API de códigos postales caída en modo `strict`; `/health/ready` sin base de datos                                                             |

---

## Ejemplos de requests

### Probar con Postman

La colección está en [`postman/`](postman/): 29 peticiones en 5 carpetas (salud, auth,
usuarios, errores y cierre de sesión), cada una con sus pruebas. Hay dos environments:
`local` (`http://localhost:3000`) y `aws` (la demo, `https://api-kodeit.higiniososa.com`).

1. **Importar.** En Postman, _Import_ y arrastra los tres archivos de `postman/`. Sin
   clonar el repositorio, pega estos enlaces en _Import → Link_:
   - `https://raw.githubusercontent.com/HiginioSosa/users-microservice/main/postman/users-microservice.postman_collection.json`
   - `https://raw.githubusercontent.com/HiginioSosa/users-microservice/main/postman/aws.postman_environment.json`
   - `https://raw.githubusercontent.com/HiginioSosa/users-microservice/main/postman/local.postman_environment.json`
2. **Elegir el environment** en el selector de arriba a la derecha: `Users Microservice · AWS`
   o `Users Microservice · local`.
3. **Poner las credenciales del ADMIN.** Abre el environment y escribe `adminEmail` y
   `adminPassword` en la columna _Current value_. Ese valor se queda en tu equipo y no se
   sincroniza ni se exporta. Para la demo, las credenciales se comparten a solicitud; en
   local son las de `SEED_ADMIN_*`.
4. **Ejecutar.** Corre las carpetas en orden: el login guarda los tokens y el alta guarda
   el id del usuario creado. También puedes correr todo con _Run collection_.

Para revisar los contratos sin la colección, importa el OpenAPI desde
`https://api-kodeit.higiniososa.com/docs/openapi.json` (_Import → Link_); Postman genera
una petición por endpoint.

> `/auth` admite 10 peticiones por minuto por IP. Si corres la colección dos veces
> seguidas, la segunda recibirá `429`: espera un minuto entre corridas.

Desde la terminal, con Newman:

```bash
npx newman run postman/users-microservice.postman_collection.json \
  -e postman/aws.postman_environment.json \
  --env-var adminEmail='<email>' --env-var adminPassword='<clave>'
```

Con curl:

```bash
BASE=http://localhost:3000

# Login → JWT
TOKEN=$(curl -s -X POST $BASE/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"<SEED_ADMIN_PASSWORD>"}' | jq -r .accessToken)

# Alta (ADMIN)
curl -s -X POST $BASE/users -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"nombre":"Ana López","email":"ana@example.com","telefono":"5512345678",
       "curp":"HEGG560427MVZRRL04","codigoPostal":"06600","password":"S3guraYLarga!"}'

# Listado paginado filtrado por estatus
curl -s "$BASE/users?page=1&limit=10&estatus=ACTIVO" -H "Authorization: Bearer $TOKEN"

# Consulta por id
curl -s $BASE/users/<id> -H "Authorization: Bearer $TOKEN"

# Actualización parcial (null elimina un dato opcional)
curl -s -X PATCH $BASE/users/<id> -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"telefono":"5598765432","curp":null}'

# Baja lógica
curl -s -X DELETE $BASE/users/<id> -H "Authorization: Bearer $TOKEN" -i

# Renovar tokens y cerrar todas las sesiones
curl -s -X POST $BASE/auth/refresh -H 'Content-Type: application/json' -d '{"refreshToken":"<token>"}'
curl -s -X POST $BASE/auth/logout  -H 'Content-Type: application/json' \
  -d '{"refreshToken":"<token>","allSessions":true}' -i
```

---

## Decisiones de diseño

### Buscar por un email que está cifrado: índice ciego (blind index)

AES-GCM usa un IV aleatorio, así que el mismo email produce un cifrado distinto cada
vez: no se puede buscar ni crear un índice único sobre el cifrado. Por eso cada usuario
guarda dos datos del email:

- `emailEnc`: el email cifrado con AES-256-GCM, para devolverlo descifrado.
- `emailHash`: `HMAC-SHA256(BLIND_INDEX_KEY, email normalizado)`, con un **índice único**.

El login y la validación de unicidad calculan el HMAC del email recibido y buscan por
`emailHash`. El email se normaliza (Unicode NFC, sin espacios, minúsculas) antes del HMAC,
de modo que `Ana@Example.com` y `ana@example.com` son el mismo usuario.

**¿Por qué HMAC y no SHA-256?** Un hash sin llave permitiría a quien tenga una copia de la
base probar listas de emails conocidos. Con HMAC hace falta además la llave, que vive en
Secrets Manager y es **distinta** de las de cifrado.

Alternativas descartadas:

| Opción                                    | Por qué no                                                         |
| ----------------------------------------- | ------------------------------------------------------------------ |
| Cifrado determinista (IV fijo o derivado) | Filtra igualdad entre registros y reutilizar IV en GCM es inseguro |
| Descifrar todos y comparar                | O(n) por cada login; no escala y no garantiza unicidad             |
| MongoDB Queryable Encryption / CSFLE      | No está soportado en Amazon DocumentDB                             |

### Formato del dato cifrado y rotación de llaves

Cada campo cifrado es un texto autocontenido:

```
v1.<kid>.<iv>.<authTag>.<ciphertext>      (base64url)
```

- **IV** de 96 bits aleatorio por cifrado y **etiqueta de autenticación** de 128 bits:
  cualquier alteración se detecta al descifrar.
- **AAD** = `v1|<kid>|users.<campo>:<userId>`. Un cifrado copiado a otro campo u otro
  usuario no verifica, y tampoco se puede cambiar el `kid` del dato.
- **Rotación:** `ENCRYPTION_KEYS` admite varias llaves y se rota en fases, para que
  ninguna instancia encuentre un dato cifrado con una llave que todavía no conoce:
  1. Agregar `k2` sin activarla y desplegar (todas las instancias ya saben leerla).
  2. Activar `k2` (`ENCRYPTION_ACTIVE_KEY_ID=k2`) y desplegar: lo nuevo se cifra con `k2`
     y lo viejo se sigue leyendo con `k1`.
  3. Re-cifrar con `npm run keys:reencrypt` (o la Lambda de operaciones con `reencrypt`).
  4. Retirar `k1` y desplegar.

### Baja lógica

`DELETE /users/:id` marca `estatus = INACTIVO`, registra `deletedAt`, invalida todos los
tokens del usuario y revoca sus refresh tokens. Se eligió **baja lógica** porque:

- Conserva la trazabilidad (quién existió y cuándo se dio de baja) que una plataforma
  interna necesita para auditoría.
- Es reversible: un ADMIN puede reactivar con `PATCH {"estatus":"ACTIVO"}`.
- Evita referencias rotas si otros servicios guardan el id del usuario.

Un usuario inactivo no puede autenticarse y su email sigue reservado. Si se requiriera
borrado físico (derecho de cancelación de la LFPDPPP), bastaría un proceso aparte que
elimine los documentos inactivos con cierta antigüedad. La baja es **idempotente**.

### Autenticación, 401 frente a 403 y revocación

- JWT de acceso **HS256** de 15 minutos con `iss`, `aud`, `sub`, `rol`, `ver` y `jti`. Sólo
  se acepta HS256, lo que impide `alg: none` y la confusión de algoritmos.
- **401**: no hay token, está mal formado, la firma no coincide, expiró o fue revocado.
- **403**: el token es válido pero el rol no alcanza o el recurso es de otro usuario.
- El middleware **recarga al usuario en cada petición** (una lectura por `_id`): si está
  inactivo o su `tokenVersion` cambió, el token deja de servir al instante. El rol que se
  usa para autorizar es el **vigente en la base**, no el que quedó escrito en el token.
- `tokenVersion` se incrementa al cambiar contraseña, rol o estatus, al dar de baja y en
  el logout global.

### Refresh tokens con rotación y detección de robo

El refresh token es un valor aleatorio de 256 bits; en la base sólo se guarda su
SHA-256. Cada uno sirve **una vez**: al usarlo se emite otro de la misma "familia". Si
alguien presenta un token que ya se rotó, se asume que hay una copia robada:

- **En los 10 s siguientes a la rotación** (lo típico de un cliente que reintenta o de dos
  pestañas a la vez) se revoca la familia completa: esa sesión, incluido el sucesor recién
  emitido.
- **Después de esa ventana** se revocan **todas** las sesiones del usuario y se incrementa
  su `tokenVersion`, así que el JWT que haya obtenido el atacante deja de servir en el acto.

Un token cerrado con logout sólo se rechaza. Una rotación y una revocación que se cruzan
no dejan vivo al sucesor: la revocación marca la familia antes de revocar sus tokens,
`consume` no acepta tokens de una familia marcada y la rotación vuelve a mirar la marca
después de insertar el sucesor. Un índice TTL borra los tokens vencidos.

### Reglas de negocio adicionales

- Un `USER` no puede cambiar su rol **ni su estatus** (`403`).
- Un `ADMIN` no puede cambiar su propio rol o estatus ni darse de baja (`409`): evita que
  la plataforma se quede sin administradores por error.
- Quien cambia **su propia** contraseña o su email debe enviar `currentPassword`; cada
  fallo cuenta para el bloqueo de cuenta, igual que en el login, para que un token robado
  no sirva para adivinarla. Un ADMIN puede restablecer la contraseña o el email de otro
  usuario sin ella.
- Los ids se aceptan en cualquier capitalización y se normalizan a minúsculas, de modo
  que las reglas "sobre sí mismo" no se pueden esquivar escribiendo el id en mayúsculas.
- `null` en `telefono`, `curp` o `codigoPostal` elimina el dato.

### Bloqueo por intentos fallidos

Tras `MAX_FAILED_LOGINS` intentos fallidos la cuenta se bloquea `LOCKOUT_MINUTES`. Cada
intento se **reserva de forma atómica antes** de verificar la contraseña, así que varias
peticiones simultáneas no pueden superar el máximo. Email inexistente, contraseña
incorrecta, cuenta bloqueada o inactiva responden el **mismo** `401` y en un tiempo
similar (se compara contra un hash señuelo), para no revelar qué emails existen.

### Compatibilidad con Amazon DocumentDB

- Sólo operaciones e índices estándar: `find`, `countDocuments`, `findOneAndUpdate`,
  `$set`/`$unset`/`$inc`, índices simples, compuestos, únicos y TTL. Sin `$lookup`,
  `$facet`, transacciones, colaciones, índices parciales ni pipelines de actualización.
- TLS obligatorio con el bundle de la CA de AWS y `retryWrites=false` (en la URI que se
  construye a partir del secreto de DocumentDB).
- Lecturas en la instancia primaria (`readPreference=primary`): la autenticación relee al
  usuario en cada petición, y una réplica atrasada aceptaría por unos instantes un token
  ya revocado.
- Localmente se usa MongoDB 7.0, de la misma familia de API que DocumentDB 5.0.

### Reutilización de la conexión en Lambda

El `MongoClient` se crea una vez y se guarda a nivel de módulo; las invocaciones
siguientes del mismo contenedor lo reutilizan. Si la conexión falla, la promesa en caché
se descarta para que la próxima invocación reintente. El pool es pequeño
(`MONGODB_MAX_POOL_SIZE=2` en AWS) y `callbackWaitsForEmptyEventLoop = false` permite
responder sin cerrar los sockets. Medido en local con el bundle real: arranque en frío
≈ 230 ms e invocaciones calientes ≈ 7 ms.

### Integración con APIs externas

- **Código postal:** se valida contra Zippopotam.us (`GET /mx/{cp}`, sin llave) con
  timeout de 2 s, un reintento con espera ante fallos transitorios y validación del
  formato de la respuesta. Si el código no existe → `400`. Si la API falla, la política
  es configurable: `lenient` (acepta y lo registra, por defecto), `strict` (`503`) u `off`.
  El código se valida como 5 dígitos **antes** de construir la URL (sin SSRF).
- **CURP:** RENAPO no ofrece una API pública gratuita, así que se valida localmente la
  estructura, la fecha (incluidos bisiestos), la entidad y el **dígito verificador** con el
  algoritmo oficial.

### Otras decisiones

- **Node 22+ en lugar de 20:** cumple "20 o superior"; Node 20 dejó de tener soporte en
  2026 y las herramientas de prueba actuales lo exigen. En Lambda se usa `nodejs24.x` arm64.
- **bcrypt (`bcryptjs`, costo 12)** en lugar de argon2: es JavaScript puro, así que el
  mismo paquete funciona en Windows, en CI y en Lambda arm64 sin compilar binarios. Las
  contraseñas de más de 72 bytes se rechazan porque bcrypt las truncaría.
- **API Gateway REST** en lugar de HTTP API: admite AWS WAF, throttling por método y logs
  de acceso detallados.
- **Driver nativo de MongoDB** en lugar de Mongoose: control explícito de cada operación
  para garantizar compatibilidad con DocumentDB.

---

## Seguridad

| Riesgo (OWASP Top 10 2025) | Control                                                                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01 Control de acceso      | Deny by default; 401/403 en middleware **y** en el servicio; rol leído de la base en cada petición                                                    |
| A02 Configuración          | Configuración validada al arrancar; helmet (CSP, HSTS, `nosniff`, `frame-ancestors 'none'`); `x-powered-by` oculto; `Cache-Control: no-store`         |
| A03 Cadena de suministro   | `package-lock`, `npm audit` en CI, Dependabot, CodeQL, scripts de instalación aprobados uno a uno                                                     |
| A04 Criptografía           | AES-256-GCM con AAD, llaves versionadas, HMAC para búsqueda, bcrypt, TLS hacia DocumentDB                                                             |
| A05 Inyección              | Zod estricto (sin campos desconocidos ni objetos donde se esperan textos), query parser simple, sin consultas dinámicas                               |
| A06 Diseño inseguro        | Rate limit global y en `/auth`, bloqueo de cuenta atómico, límite de 10 kB por cuerpo                                                                 |
| A07 Autenticación          | JWT corto con allowlist de algoritmo, refresh rotativo con detección de robo, revocación inmediata, mensajes genéricos                                |
| A08 Integridad             | Etiqueta GCM verifica cada dato; refresh tokens guardados como hash                                                                                   |
| A09 Logs                   | JSON con correlation id, eventos de seguridad (`auth.login.failed`, `auth.account.locked`, `auth.refresh.reuse_detected`…), redacción de PII y tokens |
| A10 Excepciones            | Manejador central fail-closed: sin trazas ni mensajes internos en respuestas **ni en logs**                                                           |

En AWS se suman: Lambda y DocumentDB en subredes privadas, DocumentDB sólo accesible
desde el security group de las Lambdas, cifrado en reposo, auditoría de DocumentDB,
endpoint privado de Secrets Manager, IAM de mínimo privilegio, throttling y WAF opcional
(activo por defecto al desplegar `prod` desde Actions). En Lambda el rate limit de Express
vive en cada contenedor, así que el límite por IP efectivo es el del WAF: 1000 peticiones
cada 5 min en general y 100 en `/auth`. Swagger UI se apaga por defecto en AWS
(`SwaggerEnabled=false`) para no publicar el contrato del API sin autenticación; en la
demo está encendido a propósito para que se pueda revisar.

---

## Arquitectura y estructura

```
            ┌───────────────────────── Express app (src/app.ts) ─────────────────────────┐
HTTP ──►  correlation id → log → helmet/CORS → rate limit → JSON → authenticate → authorize → validate
            │                                                                              │
            ▼                                                                              │
   routes ─► controller ─► service (reglas de negocio) ─► repository (MongoDB) ◄───────────┘
                               │            │
                               ▼            ▼
                        UserCodec (AES-GCM + HMAC)   integraciones (CP, CURP)

Entradas: src/server.ts (Express local) · src/lambda/api.ts (API Gateway) · src/lambda/ops.ts (operaciones)
```

```
src/
├── app.ts                  # Express: middlewares y rutas
├── container.ts            # Composición de dependencias y arranque
├── server.ts               # Entrada local
├── lambda/                 # Entradas de Lambda (api, ops)
├── config/                 # Variables de entorno (Zod) y Secrets Manager
├── db/                     # Conexión reutilizable e índices
├── http/                   # Middlewares, salud y Swagger
├── modules/
│   ├── auth/               # Login, refresh, logout, JWT, middlewares 401/403
│   ├── users/              # Esquemas, controlador, servicio, repositorio, codec
│   └── integrations/       # CURP y API de códigos postales
├── openapi/                # Documento OpenAPI 3.1
└── shared/                 # Cifrado, errores, logger, contexto por petición
tests/
├── unit/                   # Cifrado, servicios, middlewares, integraciones
└── integration/            # API completa contra MongoDB en memoria
scripts/                    # Seed, índices, re-cifrado, secretos, build de Lambda
template.yaml               # Infraestructura AWS SAM
postman/                    # Colección y environments
```

La lógica de negocio (`*.service.ts`) no importa Express, Lambda ni el driver de MongoDB:
recibe sus dependencias por constructor, lo que permite probarla con repositorios en
memoria.

---

## Pruebas y calidad

```bash
npm test                  # 157 pruebas (unitarias + integración)
npm run test:coverage     # cobertura ≈ 95 % de líneas de src/ (sin server.ts, src/lambda/ ni *.types.ts); mínimo 85 %
npm run lint              # ESLint con reglas tipadas y JSDoc obligatorio
npm run typecheck
```

- **Unitarias:** cifrado (alteración, AAD, rotación), índice ciego, bcrypt, servicio de
  usuarios, servicio de autenticación (bloqueo concurrente, rotación y reutilización de
  refresh), JWT, CURP, cliente de códigos postales (timeout, reintentos, modos),
  configuración, Secrets Manager, logger y middlewares.
- **Integración:** la API completa con MongoDB real en memoria: CRUD con todos sus códigos,
  datos cifrados en la colección, revocación de tokens, inyección NoSQL, cabeceras de
  seguridad, límites, OpenAPI, reutilización de la conexión e índices.

Todo el código fuente está documentado con **JSDoc** (ESLint lo exige en cada declaración
de función, método, clase, interfaz y tipo) y cada endpoint está descrito en **OpenAPI**
con sus respuestas, cabeceras y códigos de error.

---

## Limitaciones conocidas

Decisiones con un costo aceptado, con su mitigación actual y cómo se cerrarían:

| Limitación                                                                                                                              | Mitigación actual                                                                                                                                                      | Siguiente paso                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| El bloqueo es por cuenta: quien conozca un email puede bloquearla 15 minutos con 5 intentos fallidos                                    | Rate limit de 10/min por IP en `/auth` y, en AWS, el del WAF en `/auth`; el bloqueo vence solo                                                                         | Contar por cuenta + IP, retardo progresivo o CAPTCHA antes del bloqueo y aviso al dueño                                        |
| Con la cuenta bloqueada, una sesión ya abierta sigue activa y no puede cambiar la contraseña hasta que el bloqueo venza                 | Un ADMIN puede restablecerla sin `currentPassword`; `logout` con `allSessions` cierra todo                                                                             | Permitir el cambio desde una sesión con reautenticación fuerte (MFA)                                                           |
| `logout` de una sola sesión no invalida su JWT de acceso hasta que vence (≤ 15 min)                                                     | JWT corto; `allSessions: true` sí lo invalida al instante                                                                                                              | Lista de `jti` revocados con TTL                                                                                               |
| Dos ADMIN que se degradan mutuamente al mismo tiempo podrían dejar el sistema sin ADMIN                                                 | Un ADMIN no puede degradarse ni darse de baja a sí mismo                                                                                                               | Contar administradores activos en una transacción antes de degradar                                                            |
| `BLIND_INDEX_KEY` no se puede rotar en caliente: el `emailHash` no lleva versión y cambiar la llave deja de encontrar a todos por email | Es una llave distinta de las de cifrado y vive en Secrets Manager; si se filtra sólo permite comprobar si un email conocido está registrado, los datos siguen cifrados | Guardar `emailHashKid`, buscar con la llave activa y la anterior, y un proceso que recalcule el hash desde el email descifrado |
| Un USER puede saber si un email está registrado al intentar cambiar el suyo (409)                                                       | Exige `currentPassword`; el alta sólo la hace un ADMIN                                                                                                                 | Confirmar el cambio de email con un enlace al correo nuevo                                                                     |
| En AWS, API Gateway REST renombra la cabecera `WWW-Authenticate` de los 401 a `x-amzn-Remapped-www-authenticate`                        | El código y `error` siguen en el cuerpo problem+json; en local y en pruebas la cabecera llega con su nombre                                                            | Migrar a API Gateway HTTP API, que no renombra cabeceras, o poner CloudFront delante para restaurarla                          |

---

## Despliegue en AWS

Hay un despliegue de demostración en <https://api-kodeit.higiniososa.com> (etapa `prod`,
DocumentDB en `us-east-2`, WAF activo, Swagger UI en `/docs`). Las credenciales del ADMIN
se comparten a solicitud. La demo no tiene NAT Gateway, así que la validación de códigos
postales está en `off`: el código se guarda sin consultarse y el usuario no trae `estado`.
La integración se prueba en local o con `CreateNatGateway=true`. Para desplegarlo en otra
cuenta:

```bash
# 1. Secreto de la aplicación en Secrets Manager
npm run --silent secrets:generate -- --json > app-secret.json   # agrega SEED_ADMIN_EMAIL/PASSWORD
aws secretsmanager create-secret --name users-microservice/dev/app --secret-string file://app-secret.json
rm app-secret.json

# 2. Empaquetar y desplegar
npm run certs:docdb && npm run build:lambda
cp samconfig.toml.example samconfig.toml           # pon el ARN del secreto
sam deploy --config-env dev

# 3. Crear el primer ADMIN dentro de la VPC
aws lambda invoke --function-name users-microservice-ops-dev \
  --cli-binary-format raw-in-base64-out --payload file://events/ops-seed-admin.json out.json
```

El stack crea: API Gateway REST (throttling, logs de acceso), Lambda de la API y de
operaciones (Node 24, arm64, X-Ray), VPC con subredes privadas, DocumentDB cifrado con TLS
y auditoría, credenciales generadas en Secrets Manager con endpoint privado, alarmas de
CloudWatch y, opcionalmente, NAT Gateway y AWS WAF. El parámetro `DatabaseMode=external`
permite usar MongoDB Atlas en lugar de DocumentDB.

Para publicar el API en un dominio propio, emite un certificado de ACM en la misma región
y pasa `CustomDomainName` y `CustomDomainCertificateArn`. El stack crea el dominio
regional con TLS 1.2 y lo mapea al stage en la raíz. Luego, en tu DNS, crea un `CNAME`
del dominio hacia la salida `CustomDomainTarget`.

El workflow **Deploy** de GitHub Actions despliega con credenciales temporales (OIDC).
Cada push a `main` despliega `prod` en cuanto **CI** termina en verde sobre ese mismo
commit; después crea los índices que falten y prueba `/health` y `/health/ready`. A mano
se puede desplegar cualquier etapa, y `qa` y `prod` sólo desde `main`.

---

## Puntos extra implementados

| Punto extra del enunciado             | Dónde                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------ |
| Pipeline de CI con lint + pruebas     | `.github/workflows/ci.yml` (+ CodeQL, Dependabot y deploy con OIDC)                        |
| Refresh token y revocación            | `src/modules/auth/` — rotación, reutilización, logout global, `tokenVersion`               |
| Infraestructura como código completa  | `template.yaml` — Lambda, API Gateway, IAM, VPC, DocumentDB, Secrets Manager, WAF, alarmas |
| Rotación de llave de cifrado          | `kid` en el dato, `ENCRYPTION_KEYS`, `npm run keys:reencrypt`                              |
| Logs estructurados con correlation id | `src/shared/logger.ts`, `x-correlation-id` en cada respuesta                               |
| Integración con API externa           | Código postal (timeout, reintentos, políticas) y CURP con dígito verificador               |
| TypeScript                            | Todo el proyecto, en modo estricto                                                         |
| Pruebas de integración                | `tests/integration/` con MongoDB en memoria                                                |

Además: Swagger/OpenAPI 3.1, errores RFC 9457, bloqueo de cuenta, cifrado ligado al
usuario (AAD), Dockerfile endurecido y colección de Postman ejecutable con Newman.
