import { getDb, nowIso } from "./db";
import { offsetDay } from "./forecast-planner";

// Move only untouched work from the last working day (including a weekend on Monday).
export function carryOpenWork(person: string, today: string) {
  const weekday = new Date(today + "T12:00:00Z").getUTCDay();
  if (!weekday || weekday === 6) return 0;
  const from = offsetDay(today, weekday === 1 ? -3 : -1);
  return getDb()
    .prepare(
      `UPDATE forecast_tasks AS t SET task_date=?,start_time='',updated_at=?
 WHERE person=? AND task_date>=? AND task_date<? AND completed=0 AND kind='work'
 AND IFNULL(timer_started_at,'')='' AND tracked_seconds=0 AND actual_hours=0
 AND IFNULL(basecamp_time_entry_id,'')='' AND IFNULL(basecamp_event_id,'')=''
 AND IFNULL(google_event_id,'')='' AND from_google=0 AND google_managed=0
 AND NOT EXISTS(SELECT 1 FROM forecast_time_logs WHERE task_id=t.id)
 AND (IFNULL(basecamp_todo_id,'')='' OR NOT EXISTS(
 SELECT 1 FROM forecast_tasks o WHERE o.person=t.person AND o.task_date>=?
 AND o.basecamp_todo_id=t.basecamp_todo_id AND IFNULL(o.basecamp_step_id,'')=IFNULL(t.basecamp_step_id,'')
 AND o.id!=t.id))`,
    )
    .run(today, nowIso(), person, from, today, from).changes;
}
