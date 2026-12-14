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
 * Install hook.
 *
 * @package    local_insightsattendance
 * @copyright  2026 Awakelab
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

/**
 * Add the functions to the Insights service if the site has one.
 *
 * Moodle registers the functions from db/services.php right after this runs, in the
 * same install. If no service matches, use cli/add_to_service.php.
 *
 * @return bool
 */
function xmldb_local_insightsattendance_install() {
    foreach (\local_insightsattendance\service_helper::find_insights_services() as $service) {
        \local_insightsattendance\service_helper::add_to_service((int)$service->id);
    }
    return true;
}
