<?php
/**
 * Capability definitions for local_wsgetlog.
 *
 * @package    local_wsgetlog
 * @copyright  2026 Awakelab
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

defined('MOODLE_INTERNAL') || die();

$capabilities = [
    'local/wsgetlog:viewlogs' => [
        'captype'      => 'read',
        'contextlevel' => CONTEXT_COURSE,
        'archetypes'   => [
            'manager'        => CAP_ALLOW,
            'editingteacher' => CAP_ALLOW,
        ],
        'riskbitmask'  => RISK_PERSONAL,
    ],
];
