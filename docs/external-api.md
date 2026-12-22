# API para sistemas (`/api/v1`)

Lectura, para otros sistemas (el primero es ÁTICA), de todo lo que Moodle Insights sabe de cada plataforma Moodle.
Contrato completo en `GET /api/v1/openapi.json` (`backend/src-nest/external-api/openapi.ts`).

- **Solo lectura**, con **clave de cliente** (`Authorization: Bearer mik_<prefijo>_<secreto>`), nunca con la sesión de
  un usuario de la web.
- La forma sigue el contrato que ÁTICA ya tenía escrito y simulado (`apps/api/src/integration/moodle-insights/` y
  `apps/simulators/src/moodle-insights/` en `awakelab-dev/atica`) y añade **todos los demás campos** que guarda Insights
  (decisión de 2026-12-15: ÁTICA recibe todo).
- Errores en RFC 9457 (`application/problem+json`): 401 clave que falta o no vale, 403 clave sin permiso para ese
  recurso, 404 plataforma que no existe o que la clave no ve, 503 plataforma desactivada, 400 parámetros.

## Recursos

| Ruta | Qué | Incremental |
|---|---|---|
| `GET /platforms` | Plataformas que ve la clave, con `code` y `lastSyncedAt` | — |
| `GET /platforms/{code}/courses` | Cursos, con `idnumber`, fechas, categoría, notas medias y almacenamiento | `changedSince` |
| `GET /platforms/{code}/enrollments` | Matrícula de cada usuario en cada curso: identidad, roles, accesos, actividades, notas, foros | `changedSince` |
| `GET /platforms/{code}/zoom-sessions` | Sesiones de Zoom celebradas | `changedSince` |
| `GET /platforms/{code}/zoom-participants` | Tramos de conexión a cada sesión de Zoom | `changedSince` (de su sesión) |
| `GET /platforms/{code}/daily-activity` | Minutos conectados por alumno, curso y día, con primera/última acción y cada evento. **Solo cursos de Control Asistencia** | `from` / `to` (días) |
| `GET /platforms/{code}/attendance-itineraries` | Itinerarios de Control Asistencia | `changedSince` |
| `GET /platforms/{code}/attendance-courses` | Cursos de Control Asistencia con su configuración y sus reglas por grupo | `changedSince` |
| `GET /platforms/{code}/attendance-results` | Resultado de Control Asistencia por alumno y curso (minutos totales, grupo) | `changedSince` |
| `GET /platforms/{code}/activity-completions` | Finalización de cada actividad del curso, por alumno (quiz, assign, forum...) | `changedSince` |
| `POST /platforms/{code}/users/lookup` | Busca cuentas de Moodle por `idnumber` (una lista), **EN VIVO** | — |
| `GET /site-status` | Estado en vivo de cada plataforma visible para la clave: si responde, versión y funciones habilitadas, **EN VIVO** | — |

Páginas `{ data, nextCursor }` (`limit` 1–500, 100 por defecto; seguir `cursor` hasta `nextCursor = null`). Todas
admiten `courseId`.

**Las dos rutas marcadas EN VIVO no siguen el patrón del resto de la API**: en vez de servir datos ya sincronizados
de Postgres, llaman a Moodle en el momento de la petición (timeout corto, 8s, para no dejar colgado al cliente HTTP).
Son para ÁTICA:
- `POST /platforms/{code}/users/lookup` (`core_user_get_users_by_field` sobre `idnumber`, hasta 200 valores por
  petición): cruza un `idnumber` externo (p. ej. de Salesforce) con la cuenta de Moodle. Los `idnumber` que no existan
  en esa plataforma simplemente no aparecen en la respuesta. Devuelve, por cada cuenta encontrada, `id`, `idnumber`,
  `username`, `firstname`, `lastname`, `email`, `suspended` y `lastaccess` — nada de esto se guarda en Insights.
- `GET /site-status` (`core_webservice_get_site_info`, una llamada por plataforma en paralelo): no es para validar
  tokens (Insights ya guarda los accesos), es para que ÁTICA sepa, antes de llamarlas, qué plataformas existen, si
  responden y qué funciones tiene habilitadas el token de Insights en cada una (`functions`). Si una plataforma no
  responde, sale con `available: false` y un `error`, no se cae toda la respuesta.

**`changedSince`:** la sincronización nocturna reescribe cursos y matrículas enteros, pero su `changedAt` solo avanza
cuando cambia algo de lo que publica la fila (se guarda una huella, `row_hash`). Una matrícula que desaparece de Moodle
no se anuncia: se nota al leer todo otra vez (reconciliación).

**Finalización (`activity-completions` y `courseCompletedAt` de `enrollments`):** vía
`core_completion_get_activities_completion_status` (por actividad) y
`core_completion_get_course_completion_status` (curso entero), con `activityType` (quiz, assign,
forum...) resuelto cruzando con `core_course_get_contents`. Si la plataforma no tiene habilitada
la finalización de curso/actividad, o esas funciones no están en su token, no hay filas (o
`courseCompletedAt` queda `null`) — no es un error, es que esa plataforma no la usa.

**Control Asistencia** (módulo `attendance/`, el antiguo asistencia-moodle): solo tiene datos de los cursos dados de
alta ahí, y la actividad diaria sale del registro de Moodle con el plugin `local_wsgetlog` (hoy solo en ibecon). Los
minutos se calculan con su criterio: suma de los ratos entre acciones seguidas, con un máximo de inactividad
(`AttendanceDefaults.idleMinutes`, 30). Cada sincronización de un curso recalcula y reescribe sus resultados: una
lectura por días (`from`) los vuelve a traer.

**`code` de la plataforma:** columna `platforms.code`, corta (`^[a-z0-9][a-z0-9_-]{0,31}$`) y estable: se saca del slug
al crearla y no cambia aunque se renombre la plataforma.

## Claves

Se gestionan en el servidor (la clave se ve una sola vez y va a un fichero 600, no a la pantalla):

```sh
cd /projects/moodle-admin-instances/backend
set -a; . ./.env; set +a          # para EXTERNAL_API_ANONYMIZATION_SECRET
node dist/external-api/cli.js list
node dist/external-api/cli.js create --name "ÁTICA QA" --anonymize --out /root/atica-qa.key
node dist/external-api/cli.js create --name "ÁTICA" --out /root/atica.key
node dist/external-api/cli.js revoke --name "ÁTICA QA"
```

Opciones de `create`: `--scopes courses,enrollments` (por defecto `*`, todo), `--platforms code1,code2` (por defecto
todas), `--anonymize`.

## Anonimización (ISO 27001: sin datos reales en QA)

Una clave creada con `--anonymize` recibe **exactamente la misma forma, los mismos ids de Moodle y los mismos
volúmenes**, con cada dato personal sustituido por uno ficticio. Es la clave para los entornos de QA: el dato real
nunca sale de Insights hacia ellos.

Los campos personales van marcados `x-personal` en el OpenAPI, con los mismos tipos que ÁTICA usa en `@personal`:

| Campo | Tipo | Sustitución |
|---|---|---|
| `firstname` | identifier | Nombre de pila ficticio de una lista |
| `lastname` | identifier | Dos apellidos ficticios |
| `username` | identifier | `u` + 12 hex |
| `userIdnumber` | identifier | Si tiene forma de DNI/NIE: otro DNI con su letra correcta; si no, `ID` + 12 hex |
| `email` | contact | `anon.<16 hex>@example.com` (dominio reservado: nunca llega a nadie) |
| Zoom `name` | identifier | Nombre y apellido ficticios |
| Zoom `zoomUserId` | identifier | 24 hex |
| `gradeItems[].feedback` | sensitive | `[anonimizado]` (texto libre: puede contener cualquier cosa) |
| Control Asistencia `username` | identifier | El mismo valor ficticio que en matrículas |
| Control Asistencia `fullname` | identifier | Nombre y apellido ficticios (como el nombre de Zoom) |

**Determinista:** cada sustituto es `HMAC-SHA256(secreto, tipo + "\0" + valor normalizado)` (normalizado = recortado,
en minúsculas, sin tildes y con los espacios juntados). El mismo valor real da siempre el mismo ficticio, así que los
cruces siguen funcionando (el correo de un alumno en Zoom y en su matrícula coinciden) y una lectura incremental no ve
cambios que no hubo. Sin el secreto no se puede volver atrás.

El secreto es `EXTERNAL_API_ANONYMIZATION_SECRET` en `backend/.env` (mínimo 32 caracteres; sin él, una clave
anonimizada recibe 503 en vez de datos reales). **Si otro sistema tiene que seudonimizar sus propios datos para que
crucen con estos** (p. ej. ÁTICA con lo que le llega de Salesforce), necesita este algoritmo (`anonymizer.ts`) y el
mismo secreto. Cambiar el secreto cambia todos los valores ficticios.

Fuera de alcance de la seudonimización: nombres de cursos, actividades y temas de Zoom (no son de personas, aunque a
veces lleven el nombre de un docente) y los ids de Moodle.
