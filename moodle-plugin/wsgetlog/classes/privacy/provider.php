<?php
/**
 * Privacy provider for local_wsgetlog: stores no personal data, it only reads
 * existing log records on behalf of a web service token.
 *
 * @package    local_wsgetlog
 * @copyright  2026 Awakelab
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

namespace local_wsgetlog\privacy;

defined('MOODLE_INTERNAL') || die();

class provider implements \core_privacy\local\metadata\null_provider {
    public static function get_reason(): string {
        return 'privacy:metadata';
    }
}
