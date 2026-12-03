import { supabase } from "./supabase";

/*
  What a notification is called, and exactly where tapping it lands.

  Film review feedback opens the video itself. A response to a log note opens the note
  the athlete wrote, with the coach's answer under it. A follow-up message goes to
  whichever of those two it was written under.

  A landing spot is { page, focus }. focus is a video id on My Videos, "log:<log id>" or a
  block id on My Program (logs carry no block id, so the program page finds the card).
*/
export const KIND_LABEL = {
  video_feedback: "Film Review Feedback",
  note_reply: "Response to Your Note",
  exercise_comment: "Coach Message",
  note: "Coach Note",
  day_note: "Session Note",
  message: "Message",
};

export const KIND_ACTION = {
  video_feedback: "Watch my video",
  note_reply: "See my note",
  exercise_comment: "Open conversation",
};

export const logFocus = (logId) => `log:${logId}`;
export const logIdFromFocus = (focus) =>
  typeof focus === "string" && focus.startsWith("log:") ? focus.slice(4) : null;

export function commentTarget(c) {
  if (c.video_id) return { page: "my-videos", focus: String(c.video_id) };
  if (c.log_id) return { page: "my-program", focus: logFocus(c.log_id) };
  return { page: "my-program", focus: c.block_id || null };
}

export async function alertTarget(a) {
  if (a.ref_table === "video_submissions") return { page: "my-videos", focus: a.ref_id };
  if (a.ref_table === "log_replies") return { page: "my-program", focus: logFocus(a.ref_id) };
  if (a.ref_table === "exercise_block") {
    // The alert only names the exercise; the message itself says if it was under a video or a note.
    const { data, error } = await supabase.from("exercise_comments")
      .select("id,block_id,video_id,log_id,body,created_at")
      .eq("athlete_id", a.athlete_id).eq("block_id", a.ref_id).eq("author_role", "coach")
      .order("created_at", { ascending: false }).limit(30);
    if (error) console.error("alertTarget: comment lookup failed", error);
    const rows = data || [];
    // Fall back to the newest one sent no later than the alert (a minute of clock slack).
    const cutoff = new Date(a.created_at).getTime() + 60000;
    const hit = rows.find(c => (c.body || "").slice(0, 400) === (a.body || ""))
      || rows.find(c => new Date(c.created_at).getTime() <= cutoff);
    return hit ? commentTarget(hit) : { page: "my-program", focus: a.ref_id };
  }
  return { page: a.link_page, focus: null };
}

const norm = (s) => (s || "").toLowerCase().replace(/[-–—]/g, " ").replace(/\s+/g, " ").trim();

/*
  The program card a log was written on: same week, same day, same exercise. Mirrors how
  the program page pairs logs with cards. Null when the card is no longer in a program.
*/
export function blockIdForLog(log, programs) {
  if (!log) return null;
  // Two programs can both have a "Week 1 / Workout A": try the one running when it was logged first.
  const started = (p) => (p.start_date && log.date && p.start_date <= log.date ? p.start_date : "");
  const ordered = [...(programs || [])].sort((a, b) => started(b).localeCompare(started(a)));
  for (const p of ordered) for (const w of p.weeks || []) {
    if ((w.label || "") !== (log.week_label || "")) continue;
    for (const d of w.days || []) {
      if ((d.label || "") !== (log.day_label || "")) continue;
      const blocks = d.blocks || [];
      const b = blocks.find(x => norm(x.exerciseName) === norm(log.exercise_name))
        || blocks.find(x => log.exercise_id && x.exerciseId === log.exercise_id);
      if (b) return b.id;
    }
  }
  return null;
}
