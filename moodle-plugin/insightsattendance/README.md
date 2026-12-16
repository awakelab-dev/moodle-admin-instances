# local_insightsattendance

Moodle plugin that lets **Moodle Insights** read the Zoom attendance that `mod_zoom`
already records on each site. It reads only and stores nothing.

`mod_zoom`'s scheduled task `\mod_zoom\task\get_meeting_reports` downloads the
participant report from Zoom after every meeting into `zoom_meeting_details`
(one row per session) and `zoom_meeting_participants` (one row per connection
segment, matched to a Moodle user when possible). `mod_zoom`'s own web services do
not return those tables; this plugin adds one that does.

Requires Moodle 4.2+ and `mod_zoom`.

## Web service

`local_insightsattendance_get_zoom_attendance`

| Parameter | Default | |
|---|---|---|
| `sinceid` | 0 | sessions with `id > sinceid` |
| `limit` | 100 | 1–500 sessions per call |
| `courseids[]` | all | filter by course |
| `timefrom` / `timeto` | none | filter by session start (Unix time) |

Returns `{ sessions: [...], lastid, hasmore }`. Each session has course, cmid, activity
name, Zoom ids, start/end, duration (**minutes**) and `participants[]` with `userid`
(0 = not matched), name, email, join/leave and duration (**seconds**). A person who
reconnects appears in several rows; add up their segments.

Incremental sync: start with `sinceid=0`, keep passing `lastid` while `hasmore`, and store
the last `lastid` for the next run. Sessions are written once with all their participants.

Capability: `local/insightsattendance:view` (system context). Site admins have it.

## Install

Copy to `local/insightsattendance`, run the upgrade. The install adds the function to any
external service whose name or shortname contains `moodle-admin-instance`. Otherwise:

```
sudo -u www-data php local/insightsattendance/cli/add_to_service.php          # list
sudo -u www-data php local/insightsattendance/cli/add_to_service.php --id=7
```
