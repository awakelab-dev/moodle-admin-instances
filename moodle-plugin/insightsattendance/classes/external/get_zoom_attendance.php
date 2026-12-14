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

namespace local_insightsattendance\external;

use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;

/**
 * Returns the Zoom sessions that mod_zoom stored (zoom_meeting_details) with their
 * participants (zoom_meeting_participants), paged by session id.
 *
 * mod_zoom fills both tables with its \mod_zoom\task\get_meeting_reports task, which
 * downloads the Zoom participant report after each meeting. This function only reads
 * them; it never calls Zoom.
 *
 * Incremental sync: call with sinceid=0, then keep calling with sinceid=lastid while
 * hasmore is true. Session ids only grow, so the next run starts from the last lastid.
 * A session is written once, with all its participants, so it never changes later.
 *
 * Units: session duration is in minutes (as Zoom reports it); participant duration
 * is in seconds. All times are Unix timestamps.
 *
 * @package    local_insightsattendance
 * @copyright  2026 Awakelab
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class get_zoom_attendance extends external_api {

    /** Maximum sessions per call. */
    const MAX_LIMIT = 500;

    /**
     * Parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'sinceid' => new external_value(PARAM_INT,
                'Return sessions with id greater than this (0 = from the start)', VALUE_DEFAULT, 0),
            'limit' => new external_value(PARAM_INT,
                'Maximum sessions to return (1-' . self::MAX_LIMIT . ')', VALUE_DEFAULT, 100),
            'courseids' => new external_multiple_structure(
                new external_value(PARAM_INT, 'Course id'),
                'Only sessions of these courses (empty = all courses)', VALUE_DEFAULT, []),
            'timefrom' => new external_value(PARAM_INT,
                'Only sessions that started at or after this time (0 = no limit)', VALUE_DEFAULT, 0),
            'timeto' => new external_value(PARAM_INT,
                'Only sessions that started before this time (0 = no limit)', VALUE_DEFAULT, 0),
        ]);
    }

    /**
     * Read the sessions and their participants.
     *
     * @param int $sinceid
     * @param int $limit
     * @param array $courseids
     * @param int $timefrom
     * @param int $timeto
     * @return array
     */
    public static function execute(int $sinceid = 0, int $limit = 100, array $courseids = [],
            int $timefrom = 0, int $timeto = 0): array {
        global $DB;

        $params = self::validate_parameters(self::execute_parameters(), [
            'sinceid' => $sinceid,
            'limit' => $limit,
            'courseids' => $courseids,
            'timefrom' => $timefrom,
            'timeto' => $timeto,
        ]);

        $context = \context_system::instance();
        self::validate_context($context);
        require_capability('local/insightsattendance:view', $context);

        $limit = max(1, min(self::MAX_LIMIT, (int)$params['limit']));
        $moduleid = (int)$DB->get_field('modules', 'id', ['name' => 'zoom']);

        $where = ['d.id > :sinceid'];
        $sqlparams = ['sinceid' => (int)$params['sinceid'], 'moduleid' => $moduleid];
        if (!empty($params['courseids'])) {
            [$insql, $inparams] = $DB->get_in_or_equal(array_unique($params['courseids']), SQL_PARAMS_NAMED, 'c');
            $where[] = "z.course $insql";
            $sqlparams += $inparams;
        }
        if (!empty($params['timefrom'])) {
            $where[] = 'd.start_time >= :timefrom';
            $sqlparams['timefrom'] = (int)$params['timefrom'];
        }
        if (!empty($params['timeto'])) {
            $where[] = 'd.start_time < :timeto';
            $sqlparams['timeto'] = (int)$params['timeto'];
        }

        // Sessions whose activity was deleted keep courseid/cmid = 0 (mod_zoom may keep their report).
        $sql = "SELECT d.id, d.zoomid, d.meeting_id, d.uuid, d.topic, d.start_time, d.end_time,
                       d.duration, d.total_minutes, d.participants_count,
                       z.course AS courseid, z.name AS activityname, z.webinar, cm.id AS cmid
                  FROM {zoom_meeting_details} d
             LEFT JOIN {zoom} z ON z.id = d.zoomid
             LEFT JOIN {course_modules} cm ON cm.instance = z.id AND cm.module = :moduleid
                 WHERE " . implode(' AND ', $where) . "
              ORDER BY d.id ASC";
        // One extra row tells us whether there is another page.
        $rows = array_values($DB->get_records_sql($sql, $sqlparams, 0, $limit + 1));
        $hasmore = count($rows) > $limit;
        if ($hasmore) {
            array_pop($rows);
        }

        $participantsbysession = [];
        if ($rows) {
            [$insql, $inparams] = $DB->get_in_or_equal(array_column($rows, 'id'), SQL_PARAMS_NAMED, 'd');
            $prs = $DB->get_recordset_sql(
                "SELECT p.id, p.detailsid, p.userid, p.zoomuserid, p.name, p.user_email,
                        p.join_time, p.leave_time, p.duration
                   FROM {zoom_meeting_participants} p
                  WHERE p.detailsid $insql
               ORDER BY p.detailsid, p.join_time, p.id", $inparams);
            foreach ($prs as $p) {
                $participantsbysession[$p->detailsid][] = [
                    'id' => (int)$p->id,
                    'userid' => (int)$p->userid,
                    'zoomuserid' => (string)$p->zoomuserid,
                    'name' => (string)$p->name,
                    'email' => (string)$p->user_email,
                    'jointime' => (int)$p->join_time,
                    'leavetime' => (int)$p->leave_time,
                    'duration' => (int)$p->duration,
                ];
            }
            $prs->close();
        }

        $sessions = [];
        foreach ($rows as $r) {
            $sessions[] = [
                'id' => (int)$r->id,
                'zoomid' => (int)$r->zoomid,
                'courseid' => (int)$r->courseid,
                'cmid' => (int)$r->cmid,
                'activityname' => (string)$r->activityname,
                'webinar' => (int)$r->webinar,
                'meetingid' => (string)$r->meeting_id,
                'uuid' => (string)$r->uuid,
                'topic' => (string)$r->topic,
                'starttime' => (int)$r->start_time,
                'endtime' => (int)$r->end_time,
                'duration' => (int)$r->duration,
                'totalminutes' => (int)$r->total_minutes,
                'participantscount' => (int)$r->participants_count,
                'participants' => $participantsbysession[$r->id] ?? [],
            ];
        }

        return [
            'sessions' => $sessions,
            'lastid' => $sessions ? end($sessions)['id'] : (int)$params['sinceid'],
            'hasmore' => $hasmore,
        ];
    }

    /**
     * Return structure.
     *
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'sessions' => new external_multiple_structure(new external_single_structure([
                'id' => new external_value(PARAM_INT, 'Session id (zoom_meeting_details.id), use it for paging'),
                'zoomid' => new external_value(PARAM_INT, 'Zoom activity instance id (0 if deleted)'),
                'courseid' => new external_value(PARAM_INT, 'Course id (0 if the activity was deleted)'),
                'cmid' => new external_value(PARAM_INT, 'Course module id (0 if the activity was deleted)'),
                'activityname' => new external_value(PARAM_TEXT, 'Activity name'),
                'webinar' => new external_value(PARAM_INT, '1 if it is a webinar'),
                'meetingid' => new external_value(PARAM_RAW, 'Zoom meeting id'),
                'uuid' => new external_value(PARAM_RAW, 'Zoom meeting instance uuid'),
                'topic' => new external_value(PARAM_TEXT, 'Meeting topic in Zoom'),
                'starttime' => new external_value(PARAM_INT, 'Start (Unix time)'),
                'endtime' => new external_value(PARAM_INT, 'End (Unix time)'),
                'duration' => new external_value(PARAM_INT, 'Duration in minutes'),
                'totalminutes' => new external_value(PARAM_INT, 'Sum of participant minutes'),
                'participantscount' => new external_value(PARAM_INT, 'Participants count reported by Zoom'),
                'participants' => new external_multiple_structure(new external_single_structure([
                    'id' => new external_value(PARAM_INT, 'Row id'),
                    'userid' => new external_value(PARAM_INT, 'Moodle user id (0 if not matched)'),
                    'zoomuserid' => new external_value(PARAM_RAW, 'Zoom participant id'),
                    'name' => new external_value(PARAM_TEXT, 'Name shown in Zoom'),
                    'email' => new external_value(PARAM_RAW, 'Email shown in Zoom (may be empty)'),
                    'jointime' => new external_value(PARAM_INT, 'Join time (Unix time)'),
                    'leavetime' => new external_value(PARAM_INT, 'Leave time (Unix time)'),
                    'duration' => new external_value(PARAM_INT, 'Seconds connected in this segment'),
                ]), 'Connection segments: a person who reconnects has several rows'),
            ])),
            'lastid' => new external_value(PARAM_INT, 'Id of the last session returned (pass it as sinceid)'),
            'hasmore' => new external_value(PARAM_BOOL, 'True if there are more sessions after lastid'),
        ]);
    }
}
