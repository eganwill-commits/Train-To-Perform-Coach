"use client";
import { useState, useEffect } from "react";
import { Badge, Btn, Card, Input, Modal, Select, EmptyState, AutoGrow } from "./ui";
import { raiseAlertReplacing, fetchAlertReceipts, ALERT_KIND, ALERT_PAGE } from "../lib/alerts";
import { notifyAthlete, fetchPushStatus } from "../lib/push";
import { baselineColumnLabels } from "../lib/weeks";
import { MediaLink } from "./VideoPlayer";
import { VideoReplies } from "./ExerciseThread";
import { canExport, exportForReview, reviewBrief } from "../lib/media";
import VideoFeedbackModal from "./VideoFeedbackModal";
import { AttachmentDisplay } from "./MediaAttachments";
import { withMedia, mediaSummary, mediaList } from "../lib/feedbackMedia";
import { reviewGroupKey } from "./VideoReview";
import { findDemos } from "../lib/reviewContext";
import DemoVideo from "./DemoVideo";
import { fetchCues } from "../lib/cues";
import { supabase } from "../lib/supabase";
import { effortText } from "../lib/logging";
import SeasonSwitch from "./SeasonSwitch";

function formatDate(d) {
  return new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

// Equipment access tiers — match the keys in exercises.variants (see t2p_seed.sql)
const TIER_OPTIONS = [
  { value: "full_gym", label: "Full Gym (barbell + machines)" },
  { value: "no_barbell", label: "No Barbell (machines + DBs)" },
  { value: "no_machine", label: "No Machines (CrossFit)" },
  { value: "hotel_gym", label: "Hotel Gym (DBs + cardio)" },
  { value: "db_bodyweight", label: "Dumbbells & Bodyweight" },
];
const TIER_LABEL = Object.fromEntries(TIER_OPTIONS.map(o => [o.value, o.label]));

// 6 characters: 3 from the name + 3 random. Alphabet excludes I/O/0/1 so a code
// can be read aloud or typed from a text message without ambiguity.
//
// SIX, not eight. Every working code in the system is six characters and sign-in
// rejects anything longer, so a generated 8-character code locks the athlete out
// of the account it was just created for. Do not lengthen this without changing
// sign-in to match.
const CODE_LENGTH = 3;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function makeAccessCode(name, taken = []) {
  const prefix = (name || "ATH").replace(/[^a-zA-Z]/g, "").slice(0, 3).toUpperCase().padEnd(3, "X");
  const used = new Set((taken || []).filter(Boolean).map((c) => String(c).toUpperCase()));
  let code = "";
  // Two athletes with the same first three letters share a prefix, so check the
  // suffix against codes already issued rather than trusting randomness alone.
  for (let attempt = 0; attempt < 50; attempt++) {
    let rest = "";
    const buf = new Uint32Array(CODE_LENGTH);
    (globalThis.crypto || window.crypto).getRandomValues(buf);
    for (let i = 0; i < CODE_LENGTH; i++) rest += CODE_ALPHABET[buf[i] % CODE_ALPHABET.length];
    code = prefix + rest;
    if (!used.has(code)) return code;
  }
  return code;
}

export default function Athletes({ athletes, updateProgram, programs, exercises, addAthlete, updateAthlete, deleteAthlete, logs, colors, cats, isMobile, groups, groupAthletes, addAthleteToGroup, removeAthleteFromGroup, baselines, updateBaseline, addBaseline, deleteBaseline, videoSubs, updateVideoSub, deleteVideoSub, viewAsAthlete, focusAthleteId, onFocusClear, provisionLogin }) {
  // Who will actually get a phone buzz when the coach writes. Notifications are per
  // device and only the athlete can turn them on, from their own phone.
  const [pushStatus, setPushStatus] = useState({});
  useEffect(() => { let live = true; fetchPushStatus().then(m => { if (live) setPushStatus(m); }); return () => { live = false; }; }, []);

  const [modal, setModal] = useState(false);
  const [edit, setEdit] = useState(null);
  const [backfilling, setBackfilling] = useState(false);
  const needLogin = (athletes || []).filter(a => !a.auth_user_id);
  const [form, setForm] = useState({ name: "", age: "", sport: "", notes: "", equipment_tier: "full_gym" });
  const [showCode, setShowCode] = useState(null);
  const [detail, setDetail] = useState(null);
  const [expandedDay, setExpandedDay] = useState(null);
  const [editingBaseline, setEditingBaseline] = useState(null);
  const [baselineForm, setBaselineForm] = useState({});
  const [addingBaseline, setAddingBaseline] = useState(null);
  const [newBaselineForm, setNewBaselineForm] = useState({ movement: "", target: "", units: "lbs" });

  // Open athlete from external navigation (alerts)
  useEffect(() => {
    if (focusAthleteId) {
      setDetail(focusAthleteId);
      if (onFocusClear) onFocusClear();
    }
  }, [focusAthleteId]);

  // Read receipts for video feedback: { [video_submission_id]: alert row }.
  // Lets the coach see whether the athlete has actually opened what was sent.
  const [videoReceipts, setVideoReceipts] = useState({});
  useEffect(() => {
    let cancelled = false;
    if (!detail) { setVideoReceipts({}); return; }
    fetchAlertReceipts(detail, "video_submissions").then(m => { if (!cancelled) setVideoReceipts(m); });
    const iv = setInterval(() => {
      fetchAlertReceipts(detail, "video_submissions").then(m => { if (!cancelled) setVideoReceipts(m); });
    }, 20000);
    return () => { cancelled = true; clearInterval(iv); };
  }, [detail]);

  /*
    Saving feedback is two things: the feedback itself, and telling the athlete it
    exists. Before this, only the first happened - the athlete found out by chance.
    If the alert fails we say so rather than let the coach believe it was delivered.
  */
  const [feedbackFor, setFeedbackFor] = useState(null); // video row being written about

  // Cues carried forward from video feedback, keyed by the video they came from.
  const [cuesByVideo, setCuesByVideo] = useState({});
  const reloadCues = async (athleteId) => {
    const rows = await fetchCues(athleteId);
    const m = {};
    rows.forEach(c => { if (c.source_video_id) m[c.source_video_id] = c; });
    setCuesByVideo(m);
  };
  useEffect(() => {
    if (!detail) { setCuesByVideo({}); return; }
    reloadCues(detail);
  }, [detail]);

  const saveFeedback = async (v, fb, media) => {
    const res = await updateVideoSub(v.id, withMedia({ coach_feedback: fb, coach_feedback_at: new Date().toISOString(), status: "reviewed" }, "coach_feedback_media", media, v.coach_feedback_media));
    if (res?.error) throw res.error;
    const alert_ = await raiseAlertReplacing({
      athleteId: v.athlete_id,
      kind: ALERT_KIND.VIDEO_FEEDBACK,
      title: `Coach feedback on your ${v.exercise_name || "video"}`,
      body: fb || `Sent ${mediaSummary(media)}`,
      refTable: "video_submissions",
      refId: v.id,
      linkPage: ALERT_PAGE.VIDEOS,
    });
    if (!alert_) {
      window.alert("Feedback saved, but the notification to the athlete could not be sent. They will not see a bell for it.");
      return;
    }
    setVideoReceipts(prev => ({ ...prev, [v.id]: alert_ }));
  };

  const openNew = () => { setForm({ name: "", age: "", sport: "", notes: "", equipment_tier: "full_gym" }); setEdit(null); setModal(true); };
  const openEdit = (a) => { setForm({ name: a.name, age: a.age || "", sport: a.sport || "", notes: a.notes || "", equipment_tier: a.equipment_tier || "full_gym" }); setEdit(a.id); setModal(true); };

  const save = async () => {
    if (!form.name.trim()) return;
    if (edit) { await updateAthlete(edit, form); }
    else { await addAthlete({ ...form, access_code: makeAccessCode(form.name, (athletes || []).map((a) => a.access_code)) }); }
    setModal(false);
  };

  /*
    Coach reference links.

    A pinned link on the profile, coach view only. Built for the case that produced
    it: an athlete with an individual addendum whose one-page card has to be openable
    on a phone in the middle of a session, without going hunting for it. Stored on
    `athletes.coach_links` as [{ label, url }] so it generalises past the one athlete.
  */
  const [addingLink, setAddingLink] = useState(false);
  const [linkForm, setLinkForm] = useState({ label: "", url: "" });

  const saveLink = async () => {
    const label = linkForm.label.trim();
    let url = linkForm.url.trim();
    if (!label || !url || !activeAthlete) return;
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    const next = [...(activeAthlete.coach_links || []), { label, url }];
    await updateAthlete(activeAthlete.id, { coach_links: next });
    setLinkForm({ label: "", url: "" });
    setAddingLink(false);
  };

  const removeLink = async (i) => {
    if (!activeAthlete) return;
    const next = (activeAthlete.coach_links || []).filter((_, ix) => ix !== i);
    await updateAthlete(activeAthlete.id, { coach_links: next });
  };

  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (_) { return u; } };

  const [noteText, setNoteText] = useState("");
  const [noteState, setNoteState] = useState(null); // null | "sending" | "sent" | "error"
  const [recentNotes, setRecentNotes] = useState([]);

  const loadRecentNotes = async (athleteId) => {
    if (!athleteId) { setRecentNotes([]); return; }
    const { data, error } = await supabase
      .from("messages").select("*")
      .eq("athlete_id", athleteId)
      .order("created_at", { ascending: false })
      .limit(5);
    if (!error) setRecentNotes(data || []);
  };
  useEffect(() => {
    setNoteText(""); setNoteState(null);
    setAddingLink(false); setLinkForm({ label: "", url: "" });
    loadRecentNotes(detail);
  }, [detail]);

  const sendNote = async () => {
    const text = noteText.trim();
    if (!text || !activeAthlete) return;
    setNoteState("sending");
    const { data, error } = await supabase.from("messages").insert([{
      athlete_id: activeAthlete.id,
      athlete_name: activeAthlete.name,
      sender_id: "coach",
      sender_name: "Coach",
      sender_role: "coach",
      content: text,
      video_url: null,
      media_url: null,
      media_type: null,
    }]).select().single();
    if (error || !data) { setNoteState("error"); return; }
    notifyAthlete({ athleteId: activeAthlete.id, title: "Message from Coach", body: text, page: "messages" });
    setNoteText("");
    setNoteState("sent");
    setRecentNotes(prev => [data, ...prev].slice(0, 5));
  };

  const activeAthlete = athletes.find(a => a.id === detail);
  // Export for review: per-submission button state, keyed by submission id.
  const [exportState, setExportState] = useState({});
  const runExport = async (v) => {
    const name = activeAthlete?.name || "";
    // Clipboard first, while we are still inside the tap - Safari drops it after an await.
    try { navigator.clipboard?.writeText(reviewBrief(v, name)).catch(() => {}); } catch { /* clipboard is a convenience */ }
    setExportState(s => ({ ...s, [v.id]: "busy" }));
    try {
      await exportForReview(v, name);
      setExportState(s => ({ ...s, [v.id]: "done" }));
      setTimeout(() => setExportState(s => ({ ...s, [v.id]: undefined })), 4000);
    } catch (e) {
      console.error("Export for review failed", e);
      setExportState(s => ({ ...s, [v.id]: "error" }));
    }
  };


  // Athlete profile detail view
  if (detail && activeAthlete) {
    const athleteLogs = (logs || []).filter(l => l.athlete_id === activeAthlete.id);

    // Group by date + day_label + week_label
    const grouped = {};
    athleteLogs.forEach(l => {
      const key = `${l.date}-${l.day_label || ""}-${l.week_label || ""}`;
      if (!grouped[key]) { grouped[key] = { date: l.date, logged_at: l.logged_at, week_label: l.week_label || "", day_label: l.day_label || "", entries: [], categories: new Set() }; }
      grouped[key].entries.push(l);
      if (l.category) grouped[key].categories.add(l.category);
      if (l.logged_at && (!grouped[key].logged_at || new Date(l.logged_at) > new Date(grouped[key].logged_at))) grouped[key].logged_at = l.logged_at;
      if (l.week_label && !grouped[key].week_label) grouped[key].week_label = l.week_label;
      if (l.day_label && !grouped[key].day_label) grouped[key].day_label = l.day_label;
    });
    // Deduplicate: keep most recent log per exercise name within each day
    Object.values(grouped).forEach(day => {
      const seen = {};
      const deduped = [];
      // Sort entries by logged_at desc so newest comes first
      day.entries.sort((a, b) => new Date(b.logged_at || b.date) - new Date(a.logged_at || a.date));
      day.entries.forEach(l => {
        const norm = (l.exercise_name || "").toLowerCase().replace(/[-–—]/g, " ").replace(/\s+/g, " ").trim();
        if (!seen[norm]) { seen[norm] = true; deduped.push(l); }
      });
      day.entries = deduped;
    });
    const sortedDays = Object.values(grouped).sort((a, b) => new Date(b.date) - new Date(a.date));

    // Stats
    const totalLogs = athleteLogs.length;
    const thisWeek = athleteLogs.filter(l => (new Date() - new Date(l.date)) / 86400000 < 7).length;
    const catCounts = {};
    cats.forEach(c => { catCounts[c] = 0; });
    athleteLogs.forEach(l => { if (catCounts[l.category] !== undefined) catCounts[l.category]++; });

    return (
      <div>
        <button onClick={() => setDetail(null)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 14, color: "#71717A", marginBottom: 12, fontFamily: "inherit" }}>← Back to Athletes</button>

        {/* Profile header */}
        <Card style={{ marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", flexWrap: "wrap", gap: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: isMobile ? 22 : 28, fontFamily: "'Space Mono', monospace" }}>{activeAthlete.name}</h2>
              <div style={{ fontSize: 14, color: "#71717A", marginTop: 4 }}>{activeAthlete.sport}{activeAthlete.age ? ` · Age ${activeAthlete.age}` : ""}{activeAthlete.equipment_tier ? ` · ${TIER_LABEL[activeAthlete.equipment_tier] || activeAthlete.equipment_tier}` : ""}</div>
              {activeAthlete.notes && <p style={{ fontSize: 13, color: "#52525B", marginTop: 8, lineHeight: 1.5 }}>{activeAthlete.notes}</p>}
              {(() => {
                const subs = pushStatus[activeAthlete.id] || [];
                const first = (activeAthlete.name || "They").split(" ")[0];
                return subs.length ? (
                  <div style={{ fontSize: 12, color: "#16A34A", fontWeight: 600, marginTop: 6 }}>
                    🔔 Notifications on: {[...new Set(subs.map(x => x.device))].join(", ")}. Your messages buzz {first}'s phone.
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: "#B45309", fontWeight: 600, marginTop: 6, lineHeight: 1.45 }}>
                    🔕 Notifications off. Your messages wait in the app until {first} opens it. {first} turns them on from their own phone: add T2P to the Home Screen, open it from the icon, tap &quot;Turn on notifications&quot;. It can&apos;t be done from your device or from View as athlete.
                  </div>
                );
              })()}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {viewAsAthlete && <Btn small onClick={() => viewAsAthlete(activeAthlete)}>👁 View as athlete</Btn>}
              <Btn small variant="secondary" onClick={() => openEdit(activeAthlete)}>Edit</Btn>
            </div>
          </div>
          {/* Access code */}
          <div style={{ marginTop: 12, padding: "8px 12px", background: "#F4F4F5", borderRadius: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ fontSize: 11, color: "#71717A", fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>Athlete Code</div>
              <div style={{ fontFamily: "'Space Mono', monospace", fontSize: 18, fontWeight: 700, letterSpacing: 3, marginTop: 2, color: showCode === activeAthlete.id ? "#18181B" : "transparent", textShadow: showCode === activeAthlete.id ? "none" : "0 0 8px #18181B" }}>
                {activeAthlete.access_code || "—"}
              </div>
            </div>
            <button onClick={() => setShowCode(showCode === activeAthlete.id ? null : activeAthlete.id)} style={{ background: "none", border: "1px solid #D4D4D8", borderRadius: 6, padding: "4px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", color: "#52525B" }}>
              {showCode === activeAthlete.id ? "Hide" : "Show"}
            </button>
          </div>
        </Card>

        <SeasonSwitch athlete={activeAthlete} programs={programs} updateProgram={updateProgram} onViewAs={viewAsAthlete} isMobile={isMobile} />

        {/* Coach Reference — first thing under the header, because the reason it
            exists is being able to open it one-handed in the middle of a session. */}
        <Card style={{ marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: (activeAthlete.coach_links || []).length || addingLink ? 10 : 0 }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>Coach Reference</h3>
            <button onClick={() => setAddingLink(!addingLink)} style={{ background: "none", border: "1px solid #D4D4D8", borderRadius: 6, padding: "4px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", color: "#52525B" }}>
              {addingLink ? "Cancel" : "+ Add link"}
            </button>
          </div>

          {addingLink && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 8, alignItems: "end", marginBottom: 12 }}>
              <Input label="Label" value={linkForm.label} onChange={e => setLinkForm({ ...linkForm, label: e.target.value })} placeholder="Weak-Side Card" />
              <Input label="URL" value={linkForm.url} onChange={e => setLinkForm({ ...linkForm, url: e.target.value })} placeholder="https://…" />
              <Btn onClick={saveLink} disabled={!linkForm.label.trim() || !linkForm.url.trim()}>Save</Btn>
            </div>
          )}

          {(activeAthlete.coach_links || []).length === 0 ? (
            !addingLink && <div style={{ fontSize: 13, color: "#71717A", marginTop: 8 }}>No links pinned. Add the athlete&rsquo;s addendum, card or plan here so it is one tap away in the gym.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {(activeAthlete.coach_links || []).map((l, i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {/* Big tap target on purpose - this gets used one-handed, mid-session. */}
                  <a href={l.url} target="_blank" rel="noopener noreferrer" style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 10, textDecoration: "none", padding: "11px 14px", border: "1px solid #E4E4E7", borderLeft: "4px solid #C8922A", borderRadius: 8, background: "#FFFBEB" }}>
                    <span style={{ fontSize: 15, flexShrink: 0 }}>&#128279;</span>
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span style={{ display: "block", fontSize: 14, fontWeight: 700, color: "#18181B", wordBreak: "break-word" }}>{l.label}</span>
                      <span style={{ display: "block", fontSize: 11, color: "#92400E", marginTop: 1 }}>{hostOf(l.url)} &nbsp;&#8599;</span>
                    </span>
                  </a>
                  <button onClick={() => removeLink(i)} title="Remove link" style={{ flexShrink: 0, background: "none", border: "none", fontSize: 16, cursor: "pointer", color: "#A1A1AA", padding: "6px 4px", fontFamily: "inherit" }}>&#10005;</button>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Send Note — the whole point is not having to leave the profile to do it */}
        <Card style={{ marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>Send Note</h3>
            <span style={{ fontSize: 11, color: "#71717A" }}>
              Goes to {activeAthlete.name.split(" ")[0]}&rsquo;s Messages. He gets a bell.
            </span>
          </div>
          <AutoGrow
            value={noteText}
            onChange={e => { setNoteText(e.target.value); if (noteState) setNoteState(null); }}
            placeholder={`Write a note to ${activeAthlete.name.split(" ")[0]}…`}
            style={{ width: "100%", border: "1px solid #E4E4E7", borderRadius: 8, padding: "10px 12px", fontSize: 14, fontFamily: "inherit", boxSizing: "border-box", minHeight: 64 }}
          />
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
            <Btn onClick={sendNote} disabled={!noteText.trim() || noteState === "sending"}>
              {noteState === "sending" ? "Sending…" : "Send Note"}
            </Btn>
            {noteState === "sent" && <span style={{ fontSize: 12, color: "#16A34A", fontWeight: 700 }}>✓ Sent</span>}
            {noteState === "error" && <span style={{ fontSize: 12, color: "#DC2626", fontWeight: 700 }}>Not sent — try again</span>}
          </div>

          {recentNotes.length > 0 && (
            <div style={{ marginTop: 14, borderTop: "1px solid #E4E4E7", paddingTop: 10 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: "#71717A", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>Recent</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {recentNotes.map(m => (
                  <div key={m.id} style={{ display: "flex", gap: 8, alignItems: "baseline", fontSize: 13 }}>
                    <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 700, color: m.sender_role === "coach" ? "#2563EB" : "#16A34A", textTransform: "uppercase", letterSpacing: 0.4, width: 52 }}>
                      {m.sender_role === "coach" ? "You" : "Athlete"}
                    </span>
                    <span style={{ flex: 1, color: "#18181B", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                      {m.content || (m.video_url ? "(link)" : "(attachment)")}
                    </span>
                    <span style={{ flexShrink: 0, fontSize: 10, color: m.sender_role === "coach" && m.read_at ? "#16A34A" : "#A1A1AA" }}>
                      {m.sender_role === "coach" ? (m.read_at ? "read" : "sent") : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>

        {/* Seasons */}
        {groups && groups.length > 0 && (
          <Card style={{ marginBottom: 20 }}>
            <h3 style={{ margin: "0 0 12px", fontSize: 16 }}>Seasons</h3>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {groups.map(g => {
                const isIn = (groupAthletes || []).some(ga => ga.group_id === g.id && ga.athlete_id === activeAthlete.id);
                return (
                  <div key={g.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", background: isIn ? "#F0FDF4" : "#F9FAFB", border: `1px solid ${isIn ? "#4ADE80" : "#E4E4E7"}`, borderRadius: 8 }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14, color: isIn ? "#18181B" : "#71717A" }}>{g.name}</div>
                      {g.description && <div style={{ fontSize: 12, color: "#A1A1AA", marginTop: 2 }}>{g.description}</div>}
                    </div>
                    <button
                      onClick={async () => {
                        if (isIn) { await removeAthleteFromGroup(g.id, activeAthlete.id); }
                        else { await addAthleteToGroup(g.id, activeAthlete.id); }
                      }}
                      style={{
                        padding: "6px 14px", borderRadius: 6, border: "none", cursor: "pointer", fontFamily: "inherit", fontWeight: 600, fontSize: 13,
                        background: isIn ? "#FEE2E2" : "#18181B",
                        color: isIn ? "#DC2626" : "#fff",
                      }}
                    >
                      {isIn ? "Remove" : "Add"}
                    </button>
                  </div>
                );
              })}
            </div>
          </Card>
        )}

        {/* Stats row */}
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, 1fr)", gap: 10, marginBottom: 20 }}>
          <Card style={{ padding: 14, textAlign: "center" }}>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{totalLogs}</div>
            <div style={{ fontSize: 12, color: "#71717A" }}>Total Logged</div>
          </Card>
          <Card style={{ padding: 14, textAlign: "center" }}>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{thisWeek}</div>
            <div style={{ fontSize: 12, color: "#71717A" }}>This Week</div>
          </Card>
          <Card style={{ padding: 14, textAlign: "center" }}>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{sortedDays.length}</div>
            <div style={{ fontSize: 12, color: "#71717A" }}>Sessions</div>
          </Card>
          <Card style={{ padding: 14, textAlign: "center" }}>
            <div style={{ display: "flex", gap: 4, justifyContent: "center", flexWrap: "wrap" }}>
              {cats.map(c => catCounts[c] > 0 && <Badge key={c} color={colors[c]?.bg}>{catCounts[c]}</Badge>)}
            </div>
            <div style={{ fontSize: 12, color: "#71717A", marginTop: 4 }}>By Pillar</div>
          </Card>
        </div>

        {/* Baseline Testing */}
        {(() => {
          const athleteBaselines = (baselines || []).filter(b => b.athlete_id === activeAthlete.id);

          // One card per PROGRAM. Previously every block's rows were rendered in a
          // single list, so an athlete with a spring and a fall battery saw both
          // interleaved by sort_order and every shared movement looked duplicated.
          const groupById = {};
          (groups || []).forEach(g => { groupById[g.id] = g; });
          const byBlock = {};
          athleteBaselines.forEach(b => {
            const key = b.block || "__unassigned__";
            (byBlock[key] = byBlock[key] || []).push(b);
          });
          let sections = Object.keys(byBlock).map(key => {
            const g = groupById[key];
            return {
              key,
              title: (g && g.name) || (key === "__unassigned__" ? "Unassigned Benchmarks" : key),
              started: (g && g.created_at) || null,
              rows: byBlock[key].slice().sort((x, y) => (x.sort_order ?? 0) - (y.sort_order ?? 0)),
            };
          }).sort((a, b) => {
            // oldest program first; anything without a program record sinks to the bottom
            if (!a.started && !b.started) return a.title.localeCompare(b.title);
            if (!a.started) return 1;
            if (!b.started) return -1;
            return new Date(a.started) - new Date(b.started);
          });
          if (sections.length === 0) sections = [{ key: "__unassigned__", title: "Baseline Testing", started: null, rows: [] }];

          return sections.map(section => {
          const recorded = section.rows.filter(r => r.week1_result || r.week12_result).length;
          const colLabels = baselineColumnLabels(programs, section.key, activeAthlete.id);
          return (
            <Card key={section.key} style={{ marginBottom: 20 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ margin: 0, fontSize: 16 }}>{section.title}</h3>
                  <div style={{ fontSize: 12, color: "#71717A", marginTop: 2 }}>
                    Baseline Testing: Pre &amp; Post · {section.rows.length} movement{section.rows.length === 1 ? "" : "s"}
                    {section.rows.length > 0 && ` · ${recorded} recorded`}
                    {section.started && ` · started ${new Date(section.started).toLocaleDateString("en-US", { month: "short", year: "numeric" })}`}
                  </div>
                </div>
                <button onClick={() => { setAddingBaseline(section.key); setNewBaselineForm({ movement: "", target: "", units: "lbs" }); }} style={{ background: "#18181B", color: "#fff", border: "none", borderRadius: 6, padding: "6px 14px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", fontWeight: 600, flexShrink: 0 }}>+ Add</button>
              </div>

              {/* Add new baseline form */}
              {addingBaseline === section.key && (
                <div style={{ padding: 12, background: "#F9FAFB", borderRadius: 8, border: "1px solid #E4E4E7", marginBottom: 12 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr", gap: 8, marginBottom: 8 }}>
                    <label style={{ fontSize: 11, color: "#71717A" }}>Movement
                      <AutoGrow singleLine value={newBaselineForm.movement} onChange={e => setNewBaselineForm({ ...newBaselineForm, movement: e.target.value })} placeholder="e.g. Back Squat 1RM" style={{ width: "100%", padding: "6px 8px", border: "1px solid #E4E4E7", borderRadius: 6, fontSize: 13, fontFamily: "inherit", marginTop: 2, boxSizing: "border-box" }} />
                    </label>
                    <label style={{ fontSize: 11, color: "#71717A" }}>Target
                      <AutoGrow singleLine value={newBaselineForm.target} onChange={e => setNewBaselineForm({ ...newBaselineForm, target: e.target.value })} placeholder="e.g. 185" style={{ width: "100%", padding: "6px 8px", border: "1px solid #E4E4E7", borderRadius: 6, fontSize: 13, fontFamily: "inherit", marginTop: 2, boxSizing: "border-box" }} />
                    </label>
                    <label style={{ fontSize: 11, color: "#71717A" }}>Units
                      <select value={newBaselineForm.units} onChange={e => setNewBaselineForm({ ...newBaselineForm, units: e.target.value })} style={{ width: "100%", padding: "6px 8px", border: "1px solid #E4E4E7", borderRadius: 6, fontSize: 13, fontFamily: "inherit", marginTop: 2, boxSizing: "border-box", background: "#fff" }}>
                        <option>lbs</option><option>kg</option><option>inches</option><option>cm</option><option>seconds</option><option>minutes</option><option>reps</option><option>meters</option><option>feet</option>
                      </select>
                    </label>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button disabled={!newBaselineForm.movement.trim()} onClick={async () => {
                      await addBaseline({ athlete_id: activeAthlete.id, ...newBaselineForm, block: section.key === "__unassigned__" ? null : section.key, sort_order: section.rows.length });
                      setAddingBaseline(null);
                    }} style={{ background: "#18181B", color: "#fff", border: "none", borderRadius: 6, padding: "6px 14px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", fontWeight: 600, opacity: newBaselineForm.movement.trim() ? 1 : 0.5 }}>Add Baseline</button>
                    <button onClick={() => setAddingBaseline(null)} style={{ background: "none", border: "1px solid #D4D4D8", borderRadius: 6, padding: "6px 12px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", color: "#71717A" }}>Cancel</button>
                  </div>
                </div>
              )}

              {section.rows.length === 0 && addingBaseline !== section.key ? (
                <p style={{ color: "#A1A1AA", fontSize: 13, textAlign: "center", padding: 16 }}>No movements in this battery yet. Click "+ Add" to create one.</p>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: "2px solid #E4E4E7" }}>
                        <th style={{ textAlign: "left", padding: "8px 10px", fontWeight: 700, fontSize: 12, color: "#71717A", textTransform: "uppercase", letterSpacing: 0.5 }}>Movement</th>
                        <th style={{ textAlign: "left", padding: "8px 10px", fontWeight: 700, fontSize: 12, color: "#71717A", textTransform: "uppercase", letterSpacing: 0.5 }}>Target</th>
                        <th style={{ textAlign: "left", padding: "8px 10px", fontWeight: 700, fontSize: 12, color: "#F97316", textTransform: "uppercase", letterSpacing: 0.5 }}>{colLabels.start}</th>
                        <th style={{ textAlign: "left", padding: "8px 10px", fontWeight: 700, fontSize: 12, color: "#16A34A", textTransform: "uppercase", letterSpacing: 0.5 }}>{colLabels.end}</th>
                        <th style={{ textAlign: "left", padding: "8px 10px", fontWeight: 700, fontSize: 12, color: "#71717A", textTransform: "uppercase", letterSpacing: 0.5 }}>Notes</th>
                        <th style={{ width: 60 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {section.rows.map(b => {
                        const isEditing = editingBaseline === b.id;
                        if (isEditing) {
                          return (
                            <tr key={b.id} style={{ borderBottom: "1px solid #F4F4F5", background: "#FAFAFA" }}>
                              <td style={{ padding: "6px 8px" }}>
                                <AutoGrow singleLine value={baselineForm.movement || ""} onChange={e => setBaselineForm({ ...baselineForm, movement: e.target.value })} style={{ width: "100%", padding: "4px 6px", border: "1px solid #E4E4E7", borderRadius: 4, fontSize: 13, fontFamily: "inherit", boxSizing: "border-box", fontWeight: 600 }} />
                              </td>
                              <td style={{ padding: "6px 8px" }}>
                                <div style={{ display: "flex", gap: 4 }}>
                                  <AutoGrow singleLine value={baselineForm.target || ""} onChange={e => setBaselineForm({ ...baselineForm, target: e.target.value })} style={{ width: "60%", padding: "4px 6px", border: "1px solid #E4E4E7", borderRadius: 4, fontSize: 13, fontFamily: "inherit", boxSizing: "border-box" }} />
                                  <select value={baselineForm.units || "lbs"} onChange={e => setBaselineForm({ ...baselineForm, units: e.target.value })} style={{ width: "40%", padding: "4px 4px", border: "1px solid #E4E4E7", borderRadius: 4, fontSize: 11, fontFamily: "inherit", boxSizing: "border-box", background: "#fff" }}>
                                    <option>lbs</option><option>kg</option><option>inches</option><option>cm</option><option>seconds</option><option>minutes</option><option>reps</option><option>meters</option><option>feet</option>
                                  </select>
                                </div>
                              </td>
                              <td style={{ padding: "6px 8px" }}>
                                <AutoGrow singleLine value={baselineForm.week1_result || ""} onChange={e => setBaselineForm({ ...baselineForm, week1_result: e.target.value })} style={{ width: "100%", padding: "4px 6px", border: "1px solid #E4E4E7", borderRadius: 4, fontSize: 13, fontFamily: "inherit", boxSizing: "border-box" }} />
                              </td>
                              <td style={{ padding: "6px 8px" }}>
                                <AutoGrow singleLine value={baselineForm.week12_result || ""} onChange={e => setBaselineForm({ ...baselineForm, week12_result: e.target.value })} style={{ width: "100%", padding: "4px 6px", border: "1px solid #E4E4E7", borderRadius: 4, fontSize: 13, fontFamily: "inherit", boxSizing: "border-box" }} />
                              </td>
                              <td style={{ padding: "6px 8px" }}>
                                <AutoGrow value={baselineForm.week1_notes || ""} onChange={e => setBaselineForm({ ...baselineForm, week1_notes: e.target.value })} style={{ width: "100%", padding: "4px 6px", border: "1px solid #E4E4E7", borderRadius: 4, fontSize: 13, fontFamily: "inherit", boxSizing: "border-box" }} />
                              </td>
                              <td style={{ padding: "6px 8px", display: "flex", gap: 4 }}>
                                <button onClick={async () => { await updateBaseline(b.id, baselineForm); setEditingBaseline(null); }} style={{ background: "#18181B", color: "#fff", border: "none", borderRadius: 4, padding: "4px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", fontWeight: 600 }}>Save</button>
                                <button onClick={() => setEditingBaseline(null)} style={{ background: "none", border: "1px solid #D4D4D8", borderRadius: 4, padding: "4px 8px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", color: "#71717A" }}>✕</button>
                              </td>
                            </tr>
                          );
                        }
                        return (
                          <tr key={b.id} style={{ borderBottom: "1px solid #F4F4F5" }}>
                            <td style={{ padding: "8px 10px", fontWeight: 600 }}>{b.movement}</td>
                            <td style={{ padding: "8px 10px", color: "#71717A", fontSize: 12 }}>{b.target} <span style={{ color: "#A1A1AA" }}>({b.units})</span></td>
                            <td style={{ padding: "8px 10px", color: b.week1_result ? "#F97316" : "#D4D4D8", fontWeight: b.week1_result ? 600 : 400 }}>{b.week1_result || "—"}</td>
                            <td style={{ padding: "8px 10px", color: b.week12_result ? "#16A34A" : "#D4D4D8", fontWeight: b.week12_result ? 600 : 400 }}>{b.week12_result || "—"}</td>
                            <td style={{ padding: "8px 10px", color: "#A1A1AA", fontSize: 12, fontStyle: "italic" }}>{b.week1_notes || ""}</td>
                            <td style={{ padding: "8px 10px", display: "flex", gap: 4 }}>
                              <button onClick={() => { setEditingBaseline(b.id); setBaselineForm({ movement: b.movement || "", target: b.target || "", units: b.units || "lbs", week1_result: b.week1_result || "", week12_result: b.week12_result || "", week1_notes: b.week1_notes || "" }); }} style={{ background: "none", border: "none", cursor: "pointer", color: "#A1A1AA", fontSize: 13 }}>✎</button>
                              <button onClick={() => { if (confirm(`Delete baseline "${b.movement}"?`)) deleteBaseline(b.id); }} style={{ background: "none", border: "none", cursor: "pointer", color: "#D4D4D8", fontSize: 13 }}>✕</button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          );
          });
        })()}

        {/* Video Submissions */}
        {(() => {
          const athleteVideos = (videoSubs || []).filter(v => v.athlete_id === activeAthlete.id);
          if (athleteVideos.length === 0) return null;
          const statusColor = { pending: "#F97316", reviewed: "#16A34A", "needs-work": "#DC2626" };
          const statusLabel = { pending: "Pending", reviewed: "Reviewed ✓", "needs-work": "Needs Work" };
          return (
            <Card style={{ marginBottom: 20 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                <h3 style={{ margin: 0, fontSize: 16 }}>Video Submissions ({athleteVideos.length})</h3>
                <Badge color={statusColor.pending}>{athleteVideos.filter(v => v.status === "pending").length} pending</Badge>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {athleteVideos.map(v => (
                  <div key={v.id} style={{ padding: "12px 14px", border: "1px solid #E4E4E7", borderRadius: 8, background: v.status === "pending" ? "#FFFBEB" : "#fff" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", gap: 8, flexWrap: "wrap" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>{v.exercise_name || "Movement Video"}</div>
                        {(v.week_label || v.day_label) && (
                          <div style={{ fontSize: 11, color: "#52525B", marginTop: 1 }}>
                            Filmed from {[v.week_label ? v.week_label.split(/[·—]/)[0].trim() : "", v.day_label].filter(Boolean).join(" · ")}
                          </div>
                        )}
                        <div style={{ fontSize: 12, color: "#71717A", marginTop: 2 }}>
                          {new Date(v.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                          <span style={{ marginLeft: 8, fontWeight: 700, color: statusColor[v.status] || "#71717A" }}>{statusLabel[v.status] || v.status}</span>
                        </div>
                        {v.notes && <div style={{ fontSize: 12, color: "#1E3A8A", marginTop: 4, padding: "4px 8px", background: "#EFF6FF", borderRadius: 6 }}><b>Asked:</b> {v.notes}</div>}
                      </div>
                      <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
                        <MediaLink url={v.video_url} title={v.exercise_name} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "#fff", background: "#2563EB", textDecoration: "none", fontWeight: 700, padding: "4px 12px", borderRadius: 999 }}>▶ Watch</MediaLink>
                        <DemoVideo demos={findDemos({ video: v, programs, exercises, logs })} mode="overlay" />
                        {canExport(v.video_url) && (
                          <button
                            onClick={() => runExport(v)}
                            disabled={exportState[v.id] === "busy"}
                            title="Download the clip with athlete, movement and session in the file name, and copy a review brief to the clipboard"
                            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, fontWeight: 700, padding: "4px 12px", borderRadius: 999, cursor: "pointer", fontFamily: "inherit",
                              color: exportState[v.id] === "error" ? "#DC2626" : "#18181B",
                              background: exportState[v.id] === "done" ? "#F0FDF4" : "#fff",
                              border: `1px solid ${exportState[v.id] === "done" ? "#4ADE80" : exportState[v.id] === "error" ? "#FCA5A5" : "#D4D4D8"}` }}
                          >
                            {exportState[v.id] === "busy" ? "Exporting…" : exportState[v.id] === "done" ? "✓ Saved + brief copied" : exportState[v.id] === "error" ? "Export failed - retry" : "⬇ Export"}
                          </button>
                        )}
                        <button onClick={() => { if (confirm("Delete this video submission?")) deleteVideoSub(v.id); }} style={{ background: "none", border: "none", cursor: "pointer", color: "#D4D4D8", fontSize: 14 }} title="Delete video">✕</button>
                      </div>
                    </div>
                    {/* Coach feedback area */}
                    <div style={{ marginTop: 8 }}>
                      {v.coach_feedback || mediaList(v.coach_feedback_media).length ? (
                        <div style={{ padding: "8px 12px", background: "#F0FDF4", borderRadius: 6, border: "1px solid #4ADE80" }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: "#16A34A", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 2 }}>Your Feedback</div>
                          <div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{v.coach_feedback}</div>
                          <AttachmentDisplay media={v.coach_feedback_media} size={64} />
                          <VideoReplies video={v} role="coach" authorName="Coach" />
                          {(() => {
                            // Did the athlete actually open it? This is the whole point of
                            // storing read state in the database rather than on their device.
                            const rc = videoReceipts[v.id];
                            if (!rc) return <div style={{ fontSize: 11, color: "#B45309", marginTop: 3, fontWeight: 600 }}>No alert on record</div>;
                            return rc.read_at
                              ? <div style={{ fontSize: 11, color: "#16A34A", marginTop: 3, fontWeight: 600 }}>Seen {new Date(rc.read_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })} at {new Date(rc.read_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</div>
                              : <div style={{ fontSize: 11, color: "#A1A1AA", marginTop: 3, fontWeight: 600 }}>Sent — not opened yet</div>;
                          })()}
                          {cuesByVideo[v.id] ? (
                            <div style={{ marginTop: 8, padding: "6px 10px", background: "#FFFBEB", border: "1px solid #FCD34D", borderRadius: 6 }}>
                              <div style={{ fontSize: 10, fontWeight: 700, color: "#B45309", textTransform: "uppercase", letterSpacing: 0.5 }}>Cue on future sessions · {(cuesByVideo[v.id].exercise_names || []).join(", ")}</div>
                              <div style={{ fontSize: 13, fontWeight: 600, color: "#78350F", marginTop: 2, whiteSpace: "pre-wrap" }}>{cuesByVideo[v.id].cue}</div>
                            </div>
                          ) : (
                            <div style={{ marginTop: 6, fontSize: 11, color: "#B45309", fontWeight: 600 }}>No cue carried forward yet</div>
                          )}
                          <button onClick={() => setFeedbackFor(v)} style={{ fontSize: 11, color: "#16A34A", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit", marginTop: 4, fontWeight: 600 }}>{cuesByVideo[v.id] ? "Edit feedback or cue" : "Edit feedback · add cue"}</button>
                        </div>
                      ) : v.status === "reviewed" || v.status === "needs-work" ? (
                        <div style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 12 }}>
                          <span style={{ fontWeight: 700, color: v.status === "reviewed" ? "#16A34A" : "#DC2626" }}>{v.status === "reviewed" ? "✓ Reviewed" : "Needs work"}{athleteVideos.some(o => o.id !== v.id && o.coach_feedback && reviewGroupKey(o) === reviewGroupKey(v)) ? " · covered by feedback on another clip of this set" : ""}</span>
                          <button onClick={() => setFeedbackFor(v)} style={{ background: "none", border: "none", padding: 0, color: "#2563EB", fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Add feedback</button>
                        </div>
                      ) : (
                        <div style={{ display: "flex", gap: 6 }}>
                          <button onClick={() => setFeedbackFor(v)} style={{ padding: "6px 12px", background: "#18181B", color: "#fff", border: "none", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>Add Feedback</button>
                          <button onClick={() => updateVideoSub(v.id, { status: "reviewed" })} style={{ padding: "6px 12px", background: "#F0FDF4", color: "#16A34A", border: "1px solid #4ADE80", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>Mark Reviewed</button>
                          <button onClick={() => updateVideoSub(v.id, { status: "needs-work" })} style={{ padding: "6px 12px", background: "#FEF2F2", color: "#DC2626", border: "1px solid #FCA5A5", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>Needs Work</button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          );
        })()}

        {/* Workout history */}
        <h3 style={{ margin: "0 0 12px", fontSize: 16 }}>Workout History</h3>
        {sortedDays.length === 0 ? <Card><p style={{ color: "#A1A1AA", fontSize: 14, textAlign: "center", padding: 20 }}>No workouts logged yet.</p></Card> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {sortedDays.map(day => {
              const dayKey = `${day.date}-${day.day_label}`;
              const isExpanded = expandedDay === dayKey;
              const catArray = Array.from(day.categories);
              const showLoggedDate = day.logged_at && new Date(day.date + "T12:00:00").toDateString() !== new Date(day.logged_at).toDateString();

              return (
                <Card key={dayKey} style={{ padding: 0, overflow: "hidden" }}>
                  <div onClick={() => setExpandedDay(isExpanded ? null : dayKey)} style={{ padding: "12px 16px", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", background: isExpanded ? "#F9FAFB" : "#fff", borderBottom: isExpanded ? "1px solid #E4E4E7" : "none" }}>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span style={{ fontWeight: 600, fontSize: 14 }}>{formatDate(day.date)}</span>
                        {(day.week_label || day.day_label) && (
                          <span style={{ fontSize: 11, fontWeight: 700, color: "#F97316", background: "#FFF7ED", padding: "1px 8px", borderRadius: 4 }}>
                            {day.week_label ? day.week_label.replace(/WEEK\s*/i, "W").split("—")[0].trim() : ""}{day.day_label ? ` ${day.day_label}` : ""}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: "#71717A" }}>{day.entries.length} exercise{day.entries.length !== 1 ? "s" : ""}</div>
                      {showLoggedDate && <div style={{ fontSize: 11, color: "#A1A1AA" }}>Logged {new Date(day.logged_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</div>}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      {catArray.map(c => <Badge key={c} color={colors[c]?.bg || "#71717A"}>{c}</Badge>)}
                      <span style={{ fontSize: 16, color: "#A1A1AA", transform: isExpanded ? "rotate(180deg)" : "none", transition: "transform .2s" }}>▼</span>
                    </div>
                  </div>
                  {isExpanded && (
                    <div style={{ padding: "8px 16px 14px" }}>
                      {cats.filter(c => day.entries.some(e => e.category === c)).map(cat => {
                        const cc = colors[cat];
                        return (
                          <div key={cat} style={{ marginBottom: 10 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                              <div style={{ width: 4, height: 14, borderRadius: 2, background: cc?.bg || "#999" }} />
                              <span style={{ fontSize: 11, fontWeight: 700, color: cc?.text || "#52525B", textTransform: "uppercase", letterSpacing: 0.5 }}>{cat}</span>
                            </div>
                            {day.entries.filter(e => e.category === cat).map(l => (
                              <div key={l.id} style={{ padding: "6px 0 6px 12px", borderBottom: "1px solid #F4F4F5" }}>
                                <div style={{ fontWeight: 600, fontSize: 13 }}>{l.exercise_name}</div>
                                <div style={{ fontSize: 12, color: "#71717A" }}>
                                  {[l.sets && l.reps ? `${l.sets}×${l.reps}` : l.reps || l.sets || null, l.load ? `@ ${l.load}` : null, effortText(l) || null].filter(Boolean).join(" · ") || "—"}
                                </div>
                                {l.notes && <div style={{ fontSize: 12, color: "#52525B", fontStyle: "italic", marginTop: 2 }}>📝 {l.notes}</div>}
                              </div>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}

        <VideoFeedbackModal
          open={!!feedbackFor}
          video={feedbackFor}
          programs={feedbackFor ? (programs || []).filter(p => p.athlete_id === feedbackFor.athlete_id) : []}
          demos={feedbackFor ? findDemos({ video: feedbackFor, programs, exercises, logs }) : []}
          athleteName={(athletes || []).find(a => a.id === feedbackFor?.athlete_id)?.name}
          onSaveFeedback={async (text, media) => { if (feedbackFor) await saveFeedback(feedbackFor, text, media); }}
          onCueChanged={() => { if (feedbackFor) reloadCues(feedbackFor.athlete_id); }}
          onClose={() => setFeedbackFor(null)}
        />

        <Modal open={modal} onClose={() => setModal(false)} title="Edit Athlete">
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <Input label="Name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
            <div style={{ display: "flex", gap: 12 }}><div style={{ flex: 1 }}><Input label="Age" type="number" value={form.age} onChange={e => setForm({ ...form, age: e.target.value })} /></div><div style={{ flex: 1 }}><Input label="Sport" value={form.sport} onChange={e => setForm({ ...form, sport: e.target.value })} /></div></div>
            <Input label="Notes" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
            <Select label="Equipment access" value={form.equipment_tier} onChange={e => setForm({ ...form, equipment_tier: e.target.value })} options={TIER_OPTIONS} />
            <Btn onClick={save} style={{ marginTop: 8 }}>Save</Btn>
          </div>
        </Modal>
      </div>
    );
  }

  // Athletes list view
  return (
    <div>
      {provisionLogin && needLogin.length > 0 && (
        <div style={{ marginBottom: 14, padding: "10px 14px", background: "#FFF7ED", border: "1px solid #FDBA74", borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div style={{ fontSize: 13, color: "#9A3412" }}>
            <b>{needLogin.length}</b> athlete{needLogin.length !== 1 ? "s" : ""} still sign in the old way. Set up their logins so their data is protected.
          </div>
          <button
            disabled={backfilling}
            onClick={async () => {
              setBackfilling(true);
              const r = await provisionLogin({ all: true });
              setBackfilling(false);
              const failed = (r?.results || []).filter(x => !x.ok);
              alert(failed.length ? "Some logins could not be set up:\n" + failed.map(f => `${f.name}: ${f.error}`).join("\n") : "All athlete logins are set up. Ask them to sign in with the same code as before.");
            }}
            style={{ padding: "7px 14px", background: "#9A3412", color: "#fff", border: "none", borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: backfilling ? "default" : "pointer", fontFamily: "inherit", opacity: backfilling ? 0.6 : 1 }}
          >{backfilling ? "Setting up…" : "Set up logins"}</button>
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24, gap: 12 }}>
        <h2 style={{ margin: 0, fontSize: isMobile ? 22 : 28, fontFamily: "'Space Mono', monospace" }}>Athletes</h2>
        <Btn onClick={openNew} small={isMobile}>+ Add</Btn>
      </div>
      {athletes.length === 0 ? <EmptyState icon="◎" title="No athletes yet" sub="Add your first athlete." action="+ Add Athlete" onAction={openNew} /> : (
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
          {[...athletes].sort((x, y) => (x.name || "").trim().localeCompare((y.name || "").trim(), undefined, { sensitivity: "base" })).map(a => {
            const athleteLogCount = (logs || []).filter(l => l.athlete_id === a.id).length;
            const athleteSeasons = (groups || []).filter(g => (groupAthletes || []).some(ga => ga.group_id === g.id && ga.athlete_id === a.id));
            return (
              <Card key={a.id} onClick={() => setDetail(a.id)} style={{ cursor: "pointer", padding: isMobile ? 14 : 20 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>{a.name}</div>
                    <div style={{ fontSize: 13, color: "#71717A", marginTop: 2 }}>{a.sport}{a.age ? ` · Age ${a.age}` : ""}</div>
                  </div>
                  <Btn variant="danger" small onClick={(e) => { e.stopPropagation(); deleteAthlete(a.id); }}>✕</Btn>
                </div>
                <div style={{ display: "flex", gap: 12, marginTop: 10, fontSize: 12, color: "#71717A" }}>
                  <span>{athleteLogCount} workout{athleteLogCount !== 1 ? "s" : ""} logged</span>
                  {(pushStatus[a.id] || []).length
                    ? <span style={{ color: "#16A34A", fontWeight: 600 }} title="Your messages buzz their phone">🔔 {[...new Set(pushStatus[a.id].map(x => x.device))].join(", ")}</span>
                    : <span style={{ color: "#B45309", fontWeight: 600 }} title="Messages wait in the app until they open it">🔕 Notifications off</span>}
                  {a.access_code && <span style={{ color: "#A1A1AA" }}>Code: ••••••</span>}
                  {a.equipment_tier && a.equipment_tier !== "full_gym" && <span style={{ color: "#A1A1AA" }}>{TIER_LABEL[a.equipment_tier] || a.equipment_tier}</span>}
                </div>
                {athleteSeasons.length > 0 && (
                  <div style={{ display: "flex", gap: 4, marginTop: 8, flexWrap: "wrap" }}>
                    {athleteSeasons.map(s => <Badge key={s.id} color="#16A34A">{s.name}</Badge>)}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
      <Modal open={modal} onClose={() => setModal(false)} title={edit ? "Edit Athlete" : "New Athlete"}>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Input label="Name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Athlete name" />
          <div style={{ display: "flex", gap: 12 }}><div style={{ flex: 1 }}><Input label="Age" type="number" value={form.age} onChange={e => setForm({ ...form, age: e.target.value })} /></div><div style={{ flex: 1 }}><Input label="Sport" value={form.sport} onChange={e => setForm({ ...form, sport: e.target.value })} /></div></div>
          <Input label="Notes" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="Injury history, goals…" />
          <Select label="Equipment access" value={form.equipment_tier} onChange={e => setForm({ ...form, equipment_tier: e.target.value })} options={TIER_OPTIONS} />
          <Btn onClick={save} style={{ marginTop: 8 }}>{edit ? "Save" : "Add Athlete"}</Btn>
        </div>
      </Modal>
    </div>
  );
}
