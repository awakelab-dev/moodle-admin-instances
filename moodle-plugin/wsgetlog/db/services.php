<?php
/**
 * Web service definitions for local_wsgetlog.
 *
 * @package    local_wsgetlog
 * @copyright  2026 Awakelab
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

defined('MOODLE_INTERNAL') || die();

$functions = [
    'local_wsgetlog_get_logs' => [
        'classname'    => 'local_wsgetlog\external\get_logs',
        'methodname'   => 'execute',
        'description'  => 'Retrieve activity logs from logstore_standard_log filtered by course, date range and optionally user.',
        'type'         => 'read',
        'capabilities' => 'local/wsgetlog:viewlogs',
        // Solo vía token de Web Service (Insights / Control Asistencia): sin
        // AJAX ni servicio de la app móvil, para no exponer el log en bruto.
        'ajax'         => false,
    ],
];

$services = [
    'Awakelab Log Service' => [
        'functions'       => ['local_wsgetlog_get_logs'],
        'restrictedusers' => 0,
        'enabled'         => 1,
        'shortname'       => 'awakelab_log_service',
        'downloadfiles'   => 0,
        'uploadfiles'     => 0,
    ],
];
