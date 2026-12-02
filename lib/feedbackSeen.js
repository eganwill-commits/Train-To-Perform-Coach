import { supabase } from "./supabase";

/*
  "Seen" for coach feedback.

  The truth is a stamp on the feedback's own row, set only when the athlete has the full
  feedback (text and any photos or clips) in front of them:
    video_submissions.feedback_read_at   video feedback
    logs.coach_reply_read_at             reply to a log note
    exercise_comments.read_at            coach reply in an exercise thread

  The bell's read_at is not used for this. "Mark all read" in the bell clears the count
  without showing anything, which is how feedback was being marked read without being
  seen. Database triggers clear these stamps whenever the coach edits the feedback, so
  an edited answer counts as unseen again.

  sources: [{ table, id, col }]
*/
const ALERT_REF = { video_submissions: "video_submissions", logs: "log_replies" };

export async function markFeedbackSeen(sources) {
  const list = (sources || []).filter(s => s && s.table && s.id && s.col);
  if (!list.length) return;
  const now = new Date().toISOString();
  const byTable = {};
  list.forEach(s => { (byTable[s.table] = byTable[s.table] || { col: s.col, ids: [] }).ids.push(s.id); });
  await Promise.all(Object.entries(byTable).map(async ([table, { col, ids }]) => {
    const { error } = await supabase.from(table).update({ [col]: now }).in("id", ids).is(col, null);
    if (error) console.error("markFeedbackSeen failed", table, error);
    // The matching bell items are read too, so the count agrees with what was seen.
    const ref = ALERT_REF[table];
    if (ref) {
      const { error: aErr } = await supabase.from("athlete_alerts").update({ read_at: now })
        .eq("ref_table", ref).in("ref_id", ids.map(String)).is("read_at", null);
      if (aErr) console.error("markFeedbackSeen: alert update failed", aErr);
    }
  }));
}
