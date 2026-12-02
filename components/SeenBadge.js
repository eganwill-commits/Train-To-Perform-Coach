"use client";
/*
  Whether the athlete has actually seen a piece of feedback: the read stamp on the
  feedback's own row (lib/feedbackSeen.js), set when it was shown to them in full.
  Clearing the bell does not count.
*/
export default function SeenBadge({ at, style }) {
  const d = at ? new Date(at) : null;
  const ok = d && !isNaN(d);
  return (
    <span style={{ display: "inline-block", fontSize: 11, fontWeight: 700, borderRadius: 999, padding: "1px 8px", color: ok ? "#15803D" : "#B45309", background: ok ? "#DCFCE7" : "#FEF3C7", ...style }}>
      {ok ? `✓ Seen ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "Not seen yet"}
    </span>
  );
}

export function seenAtFor(kind, row) {
  if (!row) return null;
  if (kind === "video") return row.feedback_read_at;
  if (kind === "log") return row.coach_reply_read_at;
  return row.read_at;
}
