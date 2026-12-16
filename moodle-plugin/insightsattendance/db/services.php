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
 * Web service functions.
 *
 * The functions are not tied to a service here because the Insights service has a
 * different id/shortname on each site. db/install.php adds them to the Insights
 * service it finds, and cli/add_to_service.php does it by hand.
 *
 * @package    local_insightsattendance
 * @copyright  2026 Awakelab
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

defined('MOODLE_INTERNAL') || die();

$functions = [
    'local_insightsattendance_get_zoom_attendance' => [
        'classname' => \local_insightsattendance\external\get_zoom_attendance::class,
        'description' => 'Zoom sessions (from mod_zoom reports) with their participants, paged by session id.',
        'type' => 'read',
        'capabilities' => 'local/insightsattendance:view',
        'ajax' => false,
    ],
];
