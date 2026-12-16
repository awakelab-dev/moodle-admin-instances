# local_wsgetlog — Moodle Log WebService Plugin

Plugin para Moodle 4.1+ que expone los logs de actividad (`logstore_standard_log`) vía Web Service.

Diseñado para alimentar el Dashboard de Asistencia de Awakelab con timestamps reales de cada acción del estudiante, permitiendo reconstruir sesiones y calcular tiempos de entrada/salida precisos.

## Instalación

1. Copiar la carpeta `local_wsgetlog` en `<moodle>/local/wsgetlog`
2. Ir a **Administración del sitio → Notificaciones** para ejecutar la instalación
3. Ir a **Administración → Plugins → Web services → External services**
4. Verificar que "Awakelab Log Service" aparece habilitado
5. Asignar el servicio al token del usuario que usa el dashboard

## Configuración en el Dashboard

Agregar en el archivo `.env` del dashboard:

```
MOODLE_LOG_WSFUNCTION=local_wsgetlog_get_logs
```

Reiniciar el servidor del dashboard. Al sincronizar un curso, el log del servidor mostrará:
```
📋 Logs reales (local_wsgetlog_get_logs): X eventos → Y asignados.
```

## Función expuesta

**`local_wsgetlog_get_logs`**

| Parámetro  | Tipo | Requerido | Descripción |
|------------|------|-----------|-------------|
| courseid   | int  | Sí        | ID del curso en Moodle |
| since      | int  | No        | Timestamp Unix (segundos) desde cuándo buscar. Default: 0 |
| until      | int  | No        | Timestamp Unix (segundos) hasta cuándo buscar. Default: 0 |
| userid     | int  | No        | Filtrar por usuario específico. 0 = todos |
| limit      | int  | No        | Máximo de registros. Default: 50000, Max: 200000 |

**Respuesta:**
```json
{
  "logs": [
    {
      "id": 12345,
      "userid": 42,
      "timecreated": 1726401234,
      "action": "viewed",
      "target": "course",
      "realuserid": 0
    }
  ],
  "count": 1
}
```

## Permisos

El plugin define la capability `local/wsgetlog:viewlogs`, asignada por defecto a:
- Manager
- Editing Teacher

El token del web service debe pertenecer a un usuario con este permiso.

## Moodle Insights (desde 2026-12-15)

Fuente del plugin: este directorio del repo de Moodle Insights (antes solo existía la copia instalada en ibecon,
versión 1.0.0). Lo usa el módulo Control Asistencia de Insights (`backend/src-nest/attendance/attendance-sync.service.ts`)
para calcular los minutos diarios; sin él, la sincronización cae al informe del Report builder
(`Platform.attendanceReportBuilderId`).

1.0.1: la función ya no se añade al servicio de la app móvil ni se expone por AJAX (solo token de Web Service), y se
añade el privacy provider. Instalar con CLI: copiar en `<moodle>/local/wsgetlog`, `chown -R www-data:www-data`,
`php admin/cli/upgrade.php --non-interactive`.

1.0.2: el permiso `local/wsgetlog:viewlogs` se comprueba en el contexto del CURSO pedido (antes, en el del sitio: un
token con el permiso a nivel sitio leía el log de cualquier curso). Para un token restringido, asigna el permiso con un
rol de curso solo en los cursos que deba leer. Manager y profesor con permiso de edición lo traen por defecto en sus
cursos; un rol asignado a nivel sitio (p. ej. manager de sitio) sigue viendo todos.
