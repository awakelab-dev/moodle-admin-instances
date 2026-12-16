<?php
/**
 * External function: local_wsgetlog_get_logs
 *
 * Reads logstore_standard_log and returns activity events for a given course,
 * optionally filtered by user and date range. Designed to feed the Awakelab
 * attendance dashboard with real per-click timestamps so it can reconstruct
 * actual session durations instead of relying on a single "last access" value.
 *
 * @package    local_wsgetlog
 * @copyright  2026 Awakelab
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

namespace local_wsgetlog\external;

defined('MOODLE_INTERNAL') || die();

require_once($CFG->libdir . '/externallib.php');

use external_api;
use external_function_parameters;
use external_value;
use external_single_structure;
use external_multiple_structure;
use context_course;

/**
 * Implementation of local_wsgetlog_get_logs.
 */
class get_logs extends external_api {

    /**
     * Describes the parameters accepted by the function.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'courseid' => new external_value(
                PARAM_INT,
                'Moodle course ID to filter logs for',
                VALUE_REQUIRED
            ),
            'since' => new external_value(
                PARAM_INT,
                'Unix timestamp (seconds) — return only events created on or after this time. 0 = no lower bound.',
                VALUE_DEFAULT,
                0
            ),
            'until' => new external_value(
                PARAM_INT,
                'Unix timestamp (seconds) — return only events created before this time. 0 = no upper bound.',
                VALUE_DEFAULT,
                0
            ),
            'userid' => new external_value(
                PARAM_INT,
                'Filter by a specific user ID. 0 = all users in the course.',
                VALUE_DEFAULT,
                0
            ),
            'limit' => new external_value(
                PARAM_INT,
                'Maximum number of log entries to return. Default 50000, max 200000.',
                VALUE_DEFAULT,
                50000
            ),
        ]);
    }

    /**
     * Execute the function.
     *
     * @param int $courseid  Moodle course ID.
     * @param int $since     Unix timestamp lower bound (inclusive). 0 = unbounded.
     * @param int $until     Unix timestamp upper bound (exclusive). 0 = unbounded.
     * @param int $userid    Specific user. 0 = all.
     * @param int $limit     Max rows.
     * @return array
     */
    public static function execute(
        int $courseid,
        int $since = 0,
        int $until = 0,
        int $userid = 0,
        int $limit = 50000
    ): array {
        global $DB;

        // Validate parameters.
        $params = self::validate_parameters(self::execute_parameters(), [
            'courseid' => $courseid,
            'since'    => $since,
            'until'    => $until,
            'userid'   => $userid,
            'limit'    => $limit,
        ]);

        $courseid = $params['courseid'];
        $since    = $params['since'];
        $until    = $params['until'];
        $userid   = $params['userid'];
        $limit    = min(max($params['limit'], 1), 200000);

        // Check capability in the course itself (1.0.2): a token only reads the
        // logs of courses where its user holds local/wsgetlog:viewlogs, not
        // every course on the site. context_course::instance() throws if the
        // course does not exist.
        $context = context_course::instance($courseid);
        self::validate_context($context);
        require_capability('local/wsgetlog:viewlogs', $context);

        // Build query.
        $conditions = ['courseid = :courseid'];
        $sqlparams  = ['courseid' => $courseid];

        if ($since > 0) {
            $conditions[]          = 'timecreated >= :since';
            $sqlparams['since']    = $since;
        }
        if ($until > 0) {
            $conditions[]          = 'timecreated < :until';
            $sqlparams['until']    = $until;
        }
        if ($userid > 0) {
            $conditions[]          = 'userid = :userid';
            $sqlparams['userid']   = $userid;
        }

        // We only need userid + timecreated for attendance tracking.
        // Including action and target helps with debugging but keeps payload small.
        $where = implode(' AND ', $conditions);
        $sql   = "SELECT id, userid, timecreated, action, target, realuserid
                    FROM {logstore_standard_log}
                   WHERE {$where}
                ORDER BY timecreated ASC";

        $records = $DB->get_records_sql($sql, $sqlparams, 0, $limit);

        $logs = [];
        foreach ($records as $record) {
            $logs[] = [
                'id'           => (int) $record->id,
                'userid'       => (int) $record->userid,
                'timecreated'  => (int) $record->timecreated,
                'action'       => $record->action ?? '',
                'target'       => $record->target ?? '',
                'realuserid'   => (int) ($record->realuserid ?? 0),
            ];
        }

        return [
            'logs'  => $logs,
            'count' => count($logs),
        ];
    }

    /**
     * Describes the return value.
     *
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'logs' => new external_multiple_structure(
                new external_single_structure([
                    'id'          => new external_value(PARAM_INT, 'Log entry ID'),
                    'userid'      => new external_value(PARAM_INT, 'User ID who generated the event'),
                    'timecreated' => new external_value(PARAM_INT, 'Unix timestamp (seconds) when the event occurred'),
                    'action'      => new external_value(PARAM_TEXT, 'Action performed (viewed, created, etc.)'),
                    'target'      => new external_value(PARAM_TEXT, 'Target of the action (course, course_module, etc.)'),
                    'realuserid'  => new external_value(PARAM_INT, 'Real user ID if acting on behalf of another user'),
                ]),
                'List of log entries',
                VALUE_DEFAULT,
                []
            ),
            'count' => new external_value(PARAM_INT, 'Number of log entries returned'),
        ]);
    }
}
