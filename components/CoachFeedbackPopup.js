"use client";
import { useState, useEffect, useCallback, Component } from "react";
import { supabase } from "../lib/supabase";
import { markAlertRead, ALERT_KIND, ALERT_PAGE } from "../lib/alerts";
import { AttachmentDisplay } from "./MediaAttachments";

/*
  Coach feedback popup.

  The bell already lists unread feedback, but a red number in the corner is easy to
  ignore - and the feedback is the most valuable thing the coach sends. So when the
  athlete opens the app with unread feedback waiting, it is put in front of them, one
  piece at a time, in full.

  What counts as feedback: video feedback, replies to a note they typed while logging,
  and replies in an exercise thread. Program notes and messages stay in the bell.

  Read state is the same athlete_alerts.read_at the bell uses, so "Got it" here clears
  it there and the coach's read receipt shows it was opened. It also stamps
  video_submissions.feedback_read_at / logs.coach_reply_read_at on the source row.

  "Later" only hides the popup for this visit. Nothing is marked read, the bell keeps
  the count, and the popup comes back next time the app opens.

  The alert body is cut at 400 characters, so the full text (and any attached photos or
  clips) is read from the source row. If that row is gone, the alert body is shown.
*/

const FEEDBACK_KINDS = [ALERT_KIND.VIDEO_FEEDBACK, ALERT_KIND.NOTE_REPLY, ALERT_KIND.EXERCISE_COMMENT];
const SNOOZE_KEY = "t2p-feedback-popup-later";

const LABEL = {
  [ALERT_KIND.VIDEO_FEEDBACK]: "Video feedback",
  [ALERT_KIND.NOTE_REPLY]: "Reply to your note",
  [ALERT_KIND.EXERCISE_COMMENT]: "Reply on your exercise",
};

function snoozedIds() {
  try { return JSON.parse(sessionStorage.getItem(SNOOZE_KEY) || "[]"); } catch { return []; }
}
function snooze(ids) {
  try { sessionStorage.setItem(SNOOZE_KEY, JSON.stringify([...new Set([...snoozedIds(), ...ids])])); } catch { /* private mode: popup just returns next load */ }
}

function when(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days < 1) return "Today";
  if (days < 2) return "Yesterday";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// "Coach feedback on your Goblet Squat" -> "Goblet Squat"
function exerciseFromTitle(title) {
  const m = /(?:on your|about)\s+(.+)$/i.exec(title || "");
  return m ? m[1] : "";
}

/*
  Driven by the feedback rows themselves, not by the bell. An item shows until the
  athlete has actually seen it (its own read stamp is set), so clearing the bell with
  "Mark all read" no longer hides feedback that was never opened. Looks back 45 days so
  an athlete returning from a break is not buried under months of old notes; anything
  older still shows on the exercise card under "Coach, last time".
*/
const LOOKBACK_DAYS = 45;
const hasMedia = (m) => Array.isArray(m) && m.length > 0;

async function loadItems(athleteId) {
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86400000).toISOString();
  const [vRes, lRes, cRes, aRes] = await Promise.all([
    supabase.from("video_submissions").select("*").eq("athlete_id", athleteId).is("feedback_read_at", null).gte("created_at", since),
    supabase.from("logs").select("*").eq("athlete_id", athleteId).is("coach_reply_read_at", null).gte("date", since.slice(0, 10)),
    supabase.from("exercise_comments").select("*").eq("athlete_id", athleteId).eq("author_role", "coach").is("read_at", null).gte("created_at", since),
    supabase.from("athlete_alerts").select("*").eq("athlete_id", athleteId).in("kind", FEEDBACK_KINDS).gte("created_at", since),
  ]);
  [vRes, lRes, cRes, aRes].forEach(r => { if (r.error) console.error("feedback popup: fetch failed", r.error); });
  const alerts = aRes.data || [];
  const alertFor = (refTable, refId) => alerts.find(a => a.ref_table === refTable && String(a.ref_id) === String(refId)) || null;

  const items = [];
  (vRes.data || []).forEach(v => {
    if (!(v.coach_feedback || "").trim() && !hasMedia(v.coach_feedback_media)) return;
    items.push({
      alert: alertFor("video_submissions", v.id), kind: ALERT_KIND.VIDEO_FEEDBACK,
      at: v.coach_feedback_at || v.created_at, exercise: v.exercise_name || "",
      text: v.coach_feedback || "", media: v.coach_feedback_media, theirs: v.notes || null,
      page: ALERT_PAGE.VIDEOS, focus: v.id, key: "v-" + v.id,
      source: { table: "video_submissions", id: v.id, col: "feedback_read_at" },
    });
  });
  (lRes.data || []).forEach(l => {
    if (!(l.coach_reply || "").trim() && !hasMedia(l.coach_reply_media)) return;
    items.push({
      alert: alertFor("log_replies", l.id), kind: ALERT_KIND.NOTE_REPLY,
      at: l.coach_reply_at || l.date, exercise: l.exercise_name || "",
      text: l.coach_reply || "", media: l.coach_reply_media, theirs: l.notes || null,
      page: ALERT_PAGE.PROGRAM, focus: l.block_id || null, key: "l-" + l.id,
      source: { table: "logs", id: l.id, col: "coach_reply_read_at" },
    });
  });
  (cRes.data || []).forEach(c => {
    if (!(c.body || "").trim() && !hasMedia(c.media)) return;
    items.push({
      alert: alertFor("exercise_block", c.block_id), kind: ALERT_KIND.EXERCISE_COMMENT,
      at: c.created_at, exercise: c.exercise_name || "",
      text: c.body || "", media: c.media, theirs: null,
      page: ALERT_PAGE.PROGRAM, focus: c.block_id || null, key: "c-" + c.id,
      source: { table: "exercise_comments", id: c.id, col: "read_at" },
    });
  });
  return items.sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(0, 30);
}

async function markItemRead(item) {
  if (item.alert && !item.alert.read_at) await markAlertRead(item.alert.id);
  if (item.source) {
    const { error } = await supabase.from(item.source.table)
      .update({ [item.source.col]: new Date().toISOString() })
      .eq("id", item.source.id).is(item.source.col, null);
    if (error) console.error("feedback popup: source read stamp failed", error);
  }
}

function CoachFeedbackPopupInner({ athlete, isMobile, onNavigate, readOnly }) {
  const [items, setItems] = useState([]);
  const [idx, setIdx] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const athleteId = athlete?.id;

  useEffect(() => {
    // The coach's "View as athlete" preview must not pop this up or mark anything read.
    if (!athleteId || readOnly) return;
    let live = true;
    (async () => {
      const all = await loadItems(athleteId);
      const later = new Set(snoozedIds());
      const fresh = all.filter(i => !later.has(i.key));
      if (!live || !fresh.length) return;
      setItems(fresh); setIdx(0); setOpen(true);
    })();
    return () => { live = false; };
  }, [athleteId, readOnly]);

  const close = useCallback(() => setOpen(false), []);

  const later = () => { snooze(items.slice(idx).map(i => i.key)); close(); };

  const gotIt = async () => {
    if (busy) return;
    setBusy(true);
    await markItemRead(items[idx]);
    setBusy(false);
    if (idx + 1 < items.length) setIdx(idx + 1); else close();
  };

  const view = async () => {
    if (busy) return;
    const item = items[idx];
    setBusy(true);
    await markItemRead(item);
    setBusy(false);
    // Anything still unread waits for the next visit instead of re-opening on top of the page.
    snooze(items.slice(idx + 1).map(i => i.key));
    close();
    if (onNavigate && item.page) onNavigate(item.page, item.focus || null);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === "Escape") later(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!open || !items[idx]) return null;
  const item = items[idx];
  const total = items.length;
  const isVideo = item.kind === ALERT_KIND.VIDEO_FEEDBACK;
  const viewLabel = isVideo ? "See my video" : "Open in program";

  return (
    <div
      role="dialog" aria-modal="true" aria-label="Feedback from your coach"
      onClick={later}
      style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(9,9,11,.6)", display: "flex", alignItems: isMobile ? "flex-end" : "center", justifyContent: "center", padding: isMobile ? 0 : 16, fontFamily: "'DM Sans', sans-serif" }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ background: "#fff", width: isMobile ? "100%" : 440, maxWidth: "100%", maxHeight: isMobile ? "88vh" : "85vh", borderRadius: isMobile ? "18px 18px 0 0" : 16, overflow: "hidden", display: "flex", flexDirection: "column", boxShadow: "0 20px 60px rgba(0,0,0,.35)", color: "#18181B", paddingBottom: isMobile ? "env(safe-area-inset-bottom)" : 0 }}
      >
        {/* Header: dark band with the brand red rule, like the app's sidebar */}
        <div style={{ background: "#18181B", color: "#fff", padding: "16px 20px 14px", borderBottom: "3px solid #DC2626", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <div style={{ fontFamily: "'Bebas Neue', 'DM Sans', sans-serif", fontSize: 24, letterSpacing: "0.06em", lineHeight: 1 }}>
              FROM YOUR <span style={{ color: "#DC2626" }}>COACH</span>
            </div>
            <button onClick={later} aria-label="Close" style={{ background: "none", border: "none", color: "#A1A1AA", fontSize: 20, cursor: "pointer", padding: 2, lineHeight: 1 }}>{"✕"}</button>
          </div>
          <div style={{ fontSize: 12, color: "#A1A1AA", marginTop: 6 }}>
            {total === 1 ? "You have new feedback." : `You have ${total} new pieces of feedback.`}
          </div>
        </div>

        {/* Body */}
        <div style={{ padding: "18px 20px 6px", overflowY: "auto", WebkitOverflowScrolling: "touch", flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ background: isVideo ? "#F0FDF4" : "#EFF6FF", color: isVideo ? "#16A34A" : "#1E40AF", fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, padding: "3px 9px", borderRadius: 999 }}>
              {isVideo ? "\u{1F3A5} " : "\u{1F4AC} "}{LABEL[item.kind] || "Feedback"}
            </span>
            <span style={{ fontSize: 12, color: "#A1A1AA" }}>{when(item.at)}</span>
          </div>
          {item.exercise && <div style={{ fontSize: 20, fontWeight: 700, marginTop: 10, lineHeight: 1.25 }}>{item.exercise}</div>}

          {item.theirs && (
            <div style={{ marginTop: 12, padding: "8px 12px", background: "#F4F4F5", borderRadius: 8, fontSize: 13, color: "#52525B" }}>
              <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, color: "#A1A1AA", marginBottom: 2 }}>You wrote</div>
              <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{item.theirs}</div>
            </div>
          )}

          <div style={{ marginTop: 12, paddingLeft: 12, borderLeft: "3px solid #DC2626" }}>
            <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, color: "#DC2626", marginBottom: 4 }}>Coach</div>
            <div style={{ fontSize: 15, lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{item.text}</div>
            <AttachmentDisplay media={item.media} />
          </div>
        </div>

        {/* Footer */}
        <div style={{ padding: "14px 20px 18px", flexShrink: 0 }}>
          {total > 1 && (
            <div style={{ display: "flex", justifyContent: "center", gap: 6, marginBottom: 12 }} aria-label={`${idx + 1} of ${total}`}>
              {items.map((_, i) => (
                <span key={i} style={{ width: i === idx ? 18 : 6, height: 6, borderRadius: 3, background: i === idx ? "#DC2626" : i < idx ? "#71717A" : "#E4E4E7", transition: "width .2s" }} />
              ))}
            </div>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={view} disabled={busy} style={{ flex: 1, padding: "12px 10px", borderRadius: 10, border: "1px solid #E4E4E7", background: "#fff", color: "#18181B", fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
              {viewLabel}
            </button>
            <button onClick={gotIt} disabled={busy} style={{ flex: 1, padding: "12px 10px", borderRadius: 10, border: "none", background: "#18181B", color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", opacity: busy ? 0.6 : 1 }}>
              {idx + 1 < total ? `Got it · Next (${idx + 1}/${total})` : "Got it"}
            </button>
          </div>
          <button onClick={later} style={{ display: "block", margin: "10px auto 0", background: "none", border: "none", color: "#71717A", fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>
            Read later
          </button>
        </div>
      </div>
    </div>
  );
}

// A fault here must never cost the athlete their program (same rule as the bell).
class CoachFeedbackPopup extends Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error, info) { console.error("CoachFeedbackPopup crashed", error, info); }
  render() {
    if (this.state.failed) return null;
    return <CoachFeedbackPopupInner {...this.props} />;
  }
}

export default CoachFeedbackPopup;
