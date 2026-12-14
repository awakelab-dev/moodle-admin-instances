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

namespace local_insightsattendance\privacy;

use core_privacy\local\metadata\collection;

/**
 * The plugin stores nothing; it sends mod_zoom's attendance data to Moodle Insights.
 *
 * @package    local_insightsattendance
 * @copyright  2026 Awakelab
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class provider implements \core_privacy\local\metadata\provider, \core_privacy\local\request\data_provider {

    /**
     * Describe the data sent outside Moodle.
     *
     * @param collection $collection
     * @return collection
     */
    public static function get_metadata(collection $collection): collection {
        $collection->add_external_location_link('insights', [
            'userid' => 'privacy:metadata:insights:userid',
            'name' => 'privacy:metadata:insights:name',
            'email' => 'privacy:metadata:insights:email',
            'jointime' => 'privacy:metadata:insights:jointime',
            'leavetime' => 'privacy:metadata:insights:leavetime',
        ], 'privacy:metadata:insights');
        return $collection;
    }
}
