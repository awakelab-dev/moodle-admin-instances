<?php
// This file is part of Moodle - http://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Moodle is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <http://www.gnu.org/licenses/>.

/**
 * Add the plugin's functions to an external service.
 *
 *   php local/insightsattendance/cli/add_to_service.php            list services
 *   php local/insightsattendance/cli/add_to_service.php --auto     add to every Insights-looking service
 *   php local/insightsattendance/cli/add_to_service.php --id=7     add to service 7
 *
 * @package    local_insightsattendance
 * @copyright  2026 Awakelab
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

define('CLI_SCRIPT', true);
require(__DIR__ . '/../../../config.php');
require_once($CFG->libdir . '/clilib.php');

use local_insightsattendance\service_helper;

[$options] = cli_get_params(['id' => 0, 'auto' => false, 'help' => false], ['h' => 'help']);
if ($options['help']) {
    echo "Options: --id=<serviceid> | --auto | (none: list services)\n";
    exit(0);
}

$targets = [];
if ($options['id']) {
    $targets = [$DB->get_record('external_services', ['id' => (int)$options['id']], '*', MUST_EXIST)];
} else if ($options['auto']) {
    $targets = service_helper::find_insights_services();
}

if (!$targets) {
    foreach ($DB->get_records('external_services', null, 'id') as $s) {
        $n = $DB->count_records('external_services_functions', ['externalserviceid' => $s->id]);
        $has = $DB->record_exists('external_services_functions',
            ['externalserviceid' => $s->id, 'functionname' => service_helper::FUNCTIONS[0]]);
        printf("%4d  %-30s %-40s functions=%d enabled=%d %s\n", $s->id, $s->shortname, $s->name, $n,
            $s->enabled, $has ? '[has attendance]' : '');
    }
    exit(0);
}

foreach ($targets as $s) {
    $added = service_helper::add_to_service((int)$s->id);
    echo "service {$s->id} ({$s->name}): added $added\n";
}
