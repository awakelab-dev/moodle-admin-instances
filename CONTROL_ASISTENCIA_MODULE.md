# Módulo "Control Asistencia"

Integración dentro de Moodle Insights de la app independiente Control Asistencia
(Node/Express/Mongo/React, `awakelab-dev/awk-itinerario`), fusionada como un módulo
más del backend NestJS (`backend/src-nest/attendance/`) y del sidebar del frontend,
reutilizando la autenticación, los roles y el registro de plataformas (`Platform`)
ya existentes en Moodle Insights.

Referencia de la app original: paquete de integración con
`CONTROL_ASISTENCIA_INTEGRACION.md` (documento de 522 líneas con arquitectura,
modelo de datos, lógica de cálculo y API completa de la app original) y su código
fuente en `server.ts` (~3400 líneas). El puerto se hizo función a función contra
ese `server.ts`, no solo contra el documento.

## Limitaciones conocidas

### No hay columna "sábado" en el informe semanal (heredado del original, intencionado)

El informe semanal en Excel del original puede mostrar una columna extra de
sábado cuando el grupo tiene clase ese día. Esa detección depende de un campo
`schedule[]` (array con un objeto por día de la semana y su horario), separado
del campo `scheduleTime` (texto libre tipo `"09:00 - 14:00"`) que sí se usa para
el cálculo real de minutos/entrada/salida.

En la práctica, en la app original **ese campo nunca llega a rellenarse**: solo
se edita desde una pantalla (`AttendanceSettings.tsx`) que no está conectada a
ningún flujo real de la aplicación — el modal de grupos que sí se usa
(`DashboardView.tsx:444`) únicamente guarda `scheduleTime`. Confirmado también en
el export de producción: las reglas de grupo migradas tienen `"schedule": []` en
las seis existentes.

Por eso, en el original la columna de sábado nunca aparece en la práctica, y este
módulo deliberadamente **no portó `schedule[]`**: el modelo `AttendanceGroupRule`
(`backend/prisma/schema.prisma`) solo tiene `scheduleTime` (String). Añadirlo
sería una funcionalidad nueva respecto al original, no una corrección de una
pérdida real.

Si en el futuro se necesita de verdad una columna de sábado (p. ej. un curso que
sí tenga clase ese día), hay que:
1. Añadir un campo estructurado de horario por día a `AttendanceGroupRule`
   (p. ej. `scheduleByDay Json?`).
2. Editarlo desde la UI de reglas de grupo (`GruposCalendarioTab.jsx`).
3. Usarlo en `attendance-reports.service.ts` (función que construye las columnas
   del informe semanal) en vez de intentar adivinarlo a partir de `scheduleTime`.

### No hay campo "Total horas" en la regla de grupo (heredado del original, intencionado)

El modal de edición de grupo del original (`DashboardView.tsx:1089`, `tempTotalHours`)
muestra un campo de texto "Total Horas", pero es un campo muerto: se declara, se
renderiza y se edita en el `state` local del componente, pero **nunca se precarga**
al abrir el modal con los datos existentes ni **se incluye** en el payload que se
envía a `POST /api/attendance-settings` (confirmado leyendo ese handler en
`server.ts:1761-1843`: no destructura `totalHours` de `req.body`, solo
`groupName/minMinutesPerDay/globalAttendancePercent/scheduleTime/startDate/
endDate/holidays/schedule`). El modelo Mongo `attendanceSettings` tampoco tiene
ese campo. Es decir: el usuario puede escribir algo ahí, pero se pierde al
guardar, en el propio original.

(El curso sí tiene un campo `totalHours` real y funcional, pero es a nivel de
*curso*, no de grupo — `AttendanceCourse.totalHours`, editable vía `PUT
/api/attendance/courses/:id/settings`, ya portado.)

Por eso este módulo no añadió un "Total horas" a `AttendanceGroupRule`
(`GruposCalendarioTab.jsx`): sería una funcionalidad nueva, no una corrección de
una pérdida real — el campo nunca funcionó en el original tampoco.

### Diagnóstico de permisos (`GET /attendance/courses/:courseId/diagnostics`)

Prueba 14 funciones de Web Service contra el token de la plataforma (el de
asistencia si existe, si no el normal de sincronización). Requiere un curso ya
registrado (igual que el original, que tampoco permitía diagnosticar sin un
curso asociado: `allowGlobalFallback: false` en `getMoodleAccessConfig`).

Las 10 primeras son puerto literal de las que ya probaba el original
(`server.ts:3081-3146`):

1. `core_enrol_get_enrolled_users`
2. `enrol_manual_enrol_users`
3. `core_group_get_course_groups`
4. `core_group_get_group_members`
5. `core_message_send_instant_messages`
6. `enrol_courseapproval_get_instances`
7. `enrol_courseapproval_add_instance`
8. `enrol_courseapproval_delete_instance`
9. `core_group_create_groups`
10. `core_group_add_group_members`

Se añadieron 4 funciones más, que el original no probaba en su diagnóstico
(aunque sí las usaba en otros endpoints, y ahí fallaba si faltaban — probarlas
aquí detecta el problema antes de intentar registrar un curso o sincronizar):

11. `core_course_get_courses_by_field` — la usa `registerCourse` para traer
    `overviewfiles` (Plan A de imagen del curso); si el token no la tiene, cae
    a `core_course_get_courses` (ver limitación más abajo).
12. `core_course_get_contents` — la usa `registerCourse` (Plan C de imagen,
    banner embebido) y `sync-order-from-moodle`.
13. `core_reportbuilder_retrieve_report` — fuente de datos de acceso cuando la
    plataforma no tiene instalado `local_wsgetlog` (usa
    `Platform.attendanceReportBuilderId` si está configurado, o `reportid: 0`
    si no, solo para comprobar que la función responde).
14. `local_wsgetlog_get_logs` — confirma si el plugin `local_wsgetlog` está
    instalado/habilitado para ese token, antes de depender de él en la
    sincronización (`attendance-sync.service.ts`).

Cada función se clasifica según el `errorcode` que devuelve Moodle, no solo si
lanzó excepción o no: `invalidparameter`/`missingparam` e
`invalidrecord`/`dml_missing_record_exception` cuentan como "función accesible"
(el fallo es solo por los datos de prueba vacíos/inexistentes, a propósito);
`accessexception`/`nopermissions` y cualquier otro código cuentan como fallo
real. El resultado global (`ok`, `summary`) se calcula a partir de esas 14
clasificaciones, no está fijado a `true`.
