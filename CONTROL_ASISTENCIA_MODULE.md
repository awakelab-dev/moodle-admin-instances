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
2. Editarlo desde la UI de reglas de grupo (`GruposCalendarioModal.jsx`).
3. Usarlo en `attendance-reports.service.ts` (función que construye las columnas
   del informe semanal) en vez de intentar adivinarlo a partir de `scheduleTime`.

### Diagnóstico de permisos (`GET /attendance/courses/:courseId/diagnostics`)

Prueba 11 funciones de Web Service contra el token de la plataforma (el de
asistencia si existe, si no el normal de sincronización):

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

Las 10 de arriba son un puerto literal de las que ya probaba el original
(`server.ts:3081-3146`). Se añadió una función 11, que el original no tenía:

11. `local_wsgetlog_get_logs` — confirma si el plugin `local_wsgetlog` está
    instalado/habilitado para ese token, antes de depender de él en la
    sincronización (`attendance-sync.service.ts`).

Cada función se clasifica según el `errorcode` que devuelve Moodle, no solo si
lanzó excepción o no: `invalidparameter`/`missingparam` e
`invalidrecord`/`dml_missing_record_exception` cuentan como "función accesible"
(el fallo es solo por los datos de prueba vacíos/inexistentes, a propósito);
`accessexception`/`nopermissions` y cualquier otro código cuentan como fallo
real. El resultado global (`ok`, `summary`) se calcula a partir de esas 11
clasificaciones, no está fijado a `true`.
