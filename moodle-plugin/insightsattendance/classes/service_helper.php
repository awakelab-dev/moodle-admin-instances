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

namespace local_insightsattendance;

/**
 * Adds the plugin's functions to the external service that Moodle Insights uses.
 *
 * That service was created by hand on each site, so its id and shortname vary
 * ("moodle-admin-instances" as shortname on some sites, only as name on others).
 *
 * @package    local_insightsattendance
 * @copyright  2026 Awakelab
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class service_helper {

    /** Functions this plugin provides. */
    const FUNCTIONS = ['local_insightsattendance_get_zoom_attendance'];

    /**
     * Services that look like the Insights one (name or shortname contains "moodle-admin-instance").
     *
     * @return \stdClass[]
     */
    public static function find_insights_services(): array {
        global $DB;
        $like1 = $DB->sql_like('name', ':n', false);
        $like2 = $DB->sql_like('shortname', ':s', false);
        return $DB->get_records_select('external_services', "$like1 OR $like2",
            ['n' => '%moodle-admin-instance%', 's' => '%moodle-admin-instance%'], 'id');
    }

    /**
     * Add the functions to a service (idempotent).
     *
     * @param int $serviceid
     * @return int number of functions added
     */
    public static function add_to_service(int $serviceid): int {
        global $DB;
        $added = 0;
        // No check against external_functions: during install, db/install.php runs before
        // Moodle registers the functions from db/services.php (same request, right after).
        foreach (self::FUNCTIONS as $fn) {
            $exists = $DB->record_exists('external_services_functions',
                ['externalserviceid' => $serviceid, 'functionname' => $fn]);
            if (!$exists) {
                $DB->insert_record('external_services_functions',
                    (object)['externalserviceid' => $serviceid, 'functionname' => $fn]);
                $added++;
            }
        }
        return $added;
    }
}
