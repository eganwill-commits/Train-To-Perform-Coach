"use client";
import { Fragment, useState, useEffect, useCallback, useRef, useMemo } from "react";
import { supabase } from "../lib/supabase";
import { PILLAR_COLORS, ATHLETE_NAV, EQUIP_OPTIONS, EQUIP_LABEL, roomLabel } from "../lib/constants";
import Timers from "./Timers";
import { Badge, Btn, Card, Input, Select, Modal, EmptyState, SearchableSelect, AutoGrow, ScoreField, SideScoreField, ProgressTag } from "./ui";
import { uploadVideo, readVideo } from "../lib/videoUpload";
import { scoreSpecFor, parseSides, formatSides, effortOf, effortText, RIR_PLACEHOLDER } from "../lib/logging";
import { printDay } from "./printHelper";
import T2PLogo from "./T2PLogo";
import AIChat from "./AIChat";
import Messages from "./Messages";
import NotesBoard from "./NotesBoard";
import ToastNotifications from "./ToastNotifications";
import ProgramBrief, { briefSummary } from "./ProgramBrief";
import VideoPlayer, { MediaLink } from "./VideoPlayer";
import MyProgress from "./MyProgress";
import PushPrompt from "./PushPrompt";
import { explainTempo } from "../lib/tempo";
import { groupHeader, groupTag, isInGroup } from "../lib/groups";
import { lastPerformance, describeLog, shortDate } from "../lib/history";
import { athleteUploadPath } from "../lib/media";

/*
  Local calendar date, not UTC. new Date().toISOString() is UTC, so any session logged
  after ~18:00 Mountain was being stamped with the NEXT day's date.
*/
const localDateISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

import AthleteAlertsBell from "./AthleteAlertsBell";
import CoachFeedbackPopup from "./CoachFeedbackPopup";
import ExerciseThread, { VideoReplies } from "./ExerciseThread";
import { AttachmentDisplay } from "./MediaAttachments";
import { mediaList } from "../lib/feedbackMedia";
import { weekStartFromLabel, weekNumberLabel, currentWeekIndex as weekCurrentIndex, baselineColumnLabels, sessionDate, sessionDateISO as scheduledSessionISO, defaultDayId, hasSessionDate, sessionTag } from "../lib/weeks";
import { fetchAllComments } from "../lib/comments";
import { startPoll, loadWithRetry } from "../lib/poll";
import { syncPrograms } from "../lib/programSync";
import ConnectionProblem from "./ConnectionProblem";
import { fetchCues, cuesForBlock } from "../lib/cues";
import { buildMovementTopics, latestCoachWords, shortWeek } from "../lib/movementTimeline";
import { markFeedbackSeen } from "../lib/feedbackSeen";
import { MUST_LOG_CATS, NUDGE_CATS, findMissingNumberSessions, mustLogProgress } from "../lib/logging";
import { fetchDismissals } from "../lib/dismissals";
import { fetchNoteReads, isNoteUnread, markNoteRead, sharedNote } from "../lib/noteReads";
import { MenuHome, WinterLog, LastProgram, BackBar } from "./SeasonMenu";
import { activeMenuProgram, lastProgramFor, isMenuProgram, menuOf, visitLabel, DONE_NAME } from "../lib/menu";

function useIsMobile(bp = 768) {
  const [m, setM] = useState(false);
  useEffect(() => { const h = () => setM(window.innerWidth < bp); h(); window.addEventListener("resize", h); return () => window.removeEventListener("resize", h); }, [bp]);
  return m;
}

const DAY_WARMUPS = {
  lowerA: "2\u20133 min easy bike/row \u2192 lower-body mobility (leg swings, deep bodyweight squats, walking lunges, ankle rocks) \u2192 glute bridges + dead bugs \u2192 2\u20133 ramp-up sets building to your first working Back Squat.",
  lowerB: "2\u20133 min easy bike/row \u2192 hinge mobility (leg swings, 90/90 hips, hamstring sweeps, cat-cow) \u2192 glute bridges + dead bugs to set your brace \u2192 2\u20133 ramp-up sets building to your first working Deadlift.",
  upperA: "2\u20133 min easy cardio \u2192 upper-body mobility (arm circles, band pull-aparts, scap push-ups, band shoulder dislocates) \u2192 a few light face pulls \u2192 2\u20133 ramp-up sets building to your first working Bench Press.",
  upperB: "2\u20133 min easy cardio \u2192 overhead mobility (band dislocates, wall slides, thoracic extensions, lat stretch) \u2192 scap pull-ups + band pull-aparts \u2192 2\u20133 ramp-up sets building to your first working Pull-Up / Overhead Press.",
  generic: "2\u20133 min easy cardio \u2192 dynamic mobility for the joints you train today \u2192 glute/core (lower) or scap/cuff (upper) activation \u2192 2\u20133 ramp-up sets on the day\u2019s first big lift.",
};
const WARMUP_NOTE = "Train solo with rack pins/safeties; never go to true failure on barbell squat, bench, or overhead press alone.";
function warmupForDay(label) {
  const t = (label || "").toLowerCase();
  if (t.includes("squat")) return DAY_WARMUPS.lowerA;
  if (t.includes("hinge") || t.includes("deadlift")) return DAY_WARMUPS.lowerB;
  if (t.includes("horizontal")) return DAY_WARMUPS.upperA;
  if (t.includes("vertical")) return DAY_WARMUPS.upperB;
  if (t.includes("lower")) return (t.includes(" b") || t.includes("(b")) ? DAY_WARMUPS.lowerB : DAY_WARMUPS.lowerA;
  if (t.includes("upper")) return (t.includes(" b") || t.includes("(b")) ? DAY_WARMUPS.upperB : DAY_WARMUPS.upperA;
  return DAY_WARMUPS.generic;
}

/*
  Which program is "now".

  The landing page used to be every program the athlete has ever had, oldest first, so
  Brooks scrolled past July Hypertrophy and the spring block to reach the one he is in.
  A program is current when today falls between its start date and the end of its last
  week; with several, the most recently started wins. With none running, the most
  recently started one. Programs without a start date are self-paced; a lone one counts.
*/
function programEnd(p) {
  const parts = String(p.start_date || "").split("-").map(Number);
  if (!(parts[0] && parts[1] && parts[2])) return null;
  const start = new Date(parts[0], parts[1] - 1, parts[2]);
  const end = new Date(start); end.setDate(start.getDate() + Math.max(1, (p.weeks || []).length) * 7);
  return { start, end };
}
function pickCurrentProgram(programs, today = new Date()) {
  const list = (programs || []).filter(p => (p.weeks || []).length > 0);
  if (list.length === 0) return null;
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dated = list.map(p => ({ p, r: programEnd(p) })).filter(x => x.r);
  const running = dated.filter(x => x.r.start <= t && t < x.r.end).sort((a, b) => b.r.start - a.r.start);
  if (running.length) return running[0].p;
  const started = dated.filter(x => x.r.start <= t).sort((a, b) => b.r.start - a.r.start);
  if (started.length) return started[0].p;
  const undated = list.filter(p => !programEnd(p));
  if (undated.length === 1) return undated[0];
  const upcoming = dated.sort((a, b) => a.r.start - b.r.start);
  return upcoming.length ? upcoming[0].p : null;
}

/*
  Coach notes, shown in full only on request. Some notes run to a dozen lines and include
  set-up meant for the coach; the athlete sees the start and can open the rest.
*/
export default function AthleteView({ athlete, onLogout, readOnly, initialProgramId }) {
  const [page, setPage] = useState("my-program");
  const [programs, setPrograms] = useState([]);
  const [exercises, setExercises] = useState([]);
  const [logs, setLogs] = useState([]);
  const [videoSubs, setVideoSubs] = useState([]);
  const [groups, setGroups] = useState([]);
  const [baselines, setBaselines] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const programsRef = useRef(programs);
  programsRef.current = programs;
  const [navOpen, setNavOpen] = useState(false);
  const [unreadMsgCount, setUnreadMsgCount] = useState(0);
  // What a tapped alert should land on. The page alone is not enough - the coach's
  // feedback is on ONE video, and making the athlete hunt for it in a list is the
  // same "go and look for it" problem the bell exists to remove.
  const [focusRef, setFocusRef] = useState(null);
  const isMobile = useIsMobile();
  const colors = PILLAR_COLORS;
  const cats = Object.keys(colors);

  useEffect(() => {
    async function load(isStopped) {
      const [pRes, eRes, lRes, vRes, gRes, bRes] = await Promise.all([
        supabase.from("programs").select("*").eq("athlete_id", athlete.id).order("created_at", { ascending: true }),
        supabase.from("exercises").select("*"),
        supabase.from("logs").select("*").eq("athlete_id", athlete.id).order("date", { ascending: false }),
        supabase.from("video_submissions").select("*").eq("athlete_id", athlete.id).order("created_at", { ascending: false }),
        supabase.from("program_groups").select("*"),
        supabase.from("baselines").select("*").eq("athlete_id", athlete.id).order("sort_order", { ascending: true }),
      ]);
      // Without these the athlete would see an empty program, so keep trying instead.
      const failed = [pRes, eRes, lRes].find(r => r.error);
      if (failed) throw failed.error;
      if (isStopped()) return;
      setPrograms(pRes.data || []);
      setExercises(eRes.data || []);
      setLogs(lRes.data || []);
      setVideoSubs(vRes.data || []);
      setGroups(gRes.data || []);
      setBaselines(bRes.data || []);
      setLoaded(true);
    }
    return loadWithRetry(load, () => setLoadFailed(true));
  }, [athlete.id]);

  // Backstop for dropped live updates: programs, videos, baselines once a minute
  useEffect(() => {
    if (!loaded) return;
    return startPoll(async () => {
      const [next, vRes, bRes] = await Promise.all([
        syncPrograms(programsRef.current, athlete.id),
        supabase.from("video_submissions").select("*").eq("athlete_id", athlete.id).order("created_at", { ascending: false }),
        supabase.from("baselines").select("*").eq("athlete_id", athlete.id).order("sort_order", { ascending: true }),
      ]);
      if (next) setPrograms(next);
      if (vRes.data) setVideoSubs(vRes.data);
      if (bRes.data) setBaselines(bRes.data);
    }, 60000);
  }, [loaded, athlete.id]);

  /*
    Coach changes reach the athlete right away, without a reload. The poll above
    stops while a phone has the app in the background, so a program changed while the
    phone was in a pocket showed the old version until it ticked. Now any change to this
    athlete's programs refetches them at once, and so does coming back to the app.
  */
  useEffect(() => {
    if (!loaded) return;
    const refetch = async () => {
      const next = await syncPrograms(programsRef.current, athlete.id);
      if (next) setPrograms(next);
    };
    const channel = supabase.channel(`athlete-programs-${athlete.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "programs", filter: `athlete_id=eq.${athlete.id}` }, () => { refetch(); })
      .subscribe();
    const onVis = () => { if (!document.hidden) refetch(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      supabase.removeChannel(channel);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
    };
  }, [loaded, athlete.id]);

  // Realtime subscription for logs — instant updates
  useEffect(() => {
    if (!loaded) return;
    const channel = supabase.channel(`athlete-logs-${athlete.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "logs", filter: `athlete_id=eq.${athlete.id}` }, (payload) => {
        setLogs(prev => {
          if (prev.some(l => l.id === payload.new.id)) return prev;
          return [payload.new, ...prev];
        });
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "logs", filter: `athlete_id=eq.${athlete.id}` }, (payload) => {
        setLogs(prev => prev.map(l => l.id === payload.new.id ? payload.new : l));
      })
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "logs", filter: `athlete_id=eq.${athlete.id}` }, (payload) => {
        setLogs(prev => prev.filter(l => l.id !== payload.old.id));
      })
      .subscribe();
    return () => supabase.removeChannel(channel);
  }, [loaded, athlete.id]);

  // Poll for unread messages from coach
  useEffect(() => {
    const fetchUnread = async () => {
      const { data } = await supabase.from("messages").select("id").eq("athlete_id", athlete.id).eq("sender_role", "coach").is("read_at", null);
      if (data) setUnreadMsgCount(data.length);
    };
    return startPoll(fetchUnread, 30000, { immediate: true });
  }, [athlete.id]);

  const addLog = useCallback(async (log) => {
    // A rejected insert used to be swallowed here, so the athlete saw "Saved!" while
    // nothing was written. Throw, and let the caller's catch tell them the truth.
    const { data, error } = await supabase.from("logs").insert(log).select().single();
    if (error) throw error;
    if (data) setLogs(prev => [data, ...prev]);
    return data;
  }, []);

  const addVideoSub = useCallback(async (sub) => {
    const { data, error } = await supabase.from("video_submissions").insert(sub).select().single();
    if (error) console.error("video submission insert failed", error);
    if (!error && data) setVideoSubs(prev => [data, ...prev]);
    return data;
  }, []);

  const deleteLog = useCallback(async (id) => {
    await supabase.from("logs").delete().eq("id", id);
    setLogs(prev => prev.filter(l => l.id !== id));
  }, []);

  const deleteDayLogs = useCallback(async (date, dayLabel) => {
    const toDelete = logs.filter(l => l.athlete_id === athlete.id && l.date === date && l.day_label === dayLabel);
    for (const l of toDelete) {
      await supabase.from("logs").delete().eq("id", l.id);
    }
    setLogs(prev => prev.filter(l => !(l.athlete_id === athlete.id && l.date === date && l.day_label === dayLabel)));
  }, [logs, athlete.id]);

  const deleteVideoSub = useCallback(async (id) => {
    if (!confirm("Delete this video submission?")) return;
    await supabase.from("video_submissions").delete().eq("id", id);
    setVideoSubs(prev => prev.filter(v => v.id !== id));
  }, []);

  const updateBaseline = useCallback(async (id, updates) => {
    const { error } = await supabase.from("baselines").update(updates).eq("id", id);
    if (!error) setBaselines(prev => prev.map(b => b.id === id ? { ...b, ...updates } : b));
  }, []);

  const nav = (id, ref) => { setPage(id); setFocusRef(ref || null); if (isMobile) setNavOpen(false); };
  const clearFocus = useCallback(() => setFocusRef(null), []);

  /*
    Landing from a phone notification. A cold start arrives as /?page=…&ref=…; an app
    that was already open gets a message from the service worker instead. Either way
    the athlete lands on the thing the notification was about.
  */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const known = new Set(["my-program", "last-program", "winter-log", "my-progress", "my-baselines", "my-logs", "timers", "my-videos", "messages", "ai-chat"]);
    try {
      const q = new URLSearchParams(window.location.search);
      const pg = q.get("page");
      if (pg && known.has(pg)) {
        setPage(pg); setFocusRef(q.get("ref") || null);
        window.history.replaceState(null, "", window.location.pathname);
      }
    } catch {}
    const onMsg = (e) => {
      const d = e.data || {};
      if (d.type === "t2p-nav" && known.has(d.page)) { setPage(d.page); setFocusRef(d.refId || null); }
    };
    navigator.serviceWorker?.addEventListener?.("message", onMsg);
    return () => navigator.serviceWorker?.removeEventListener?.("message", onMsg);
  }, []);
  /*
    In-Season Menu (lib/menu.js). When the coach has it switched on, "Today" becomes a menu
    of undated sessions, his last program is one tap away to look back on, and the Winter
    Log replaces Completed Workouts. Off, or for anyone without one: nothing here changes.
  */
  const menuProgram = activeMenuProgram(programs);
  const lastProg = menuProgram ? lastProgramFor(programs, menuProgram) : null;
  // The session he has open: { dayId, date }. The date is fixed when he opens it, so a
  // workout that runs past midnight stays one visit. Kept on the device so a phone that
  // drops the tab mid-workout comes back to the same session.
  const [openSession, setOpenSessionState] = useState(null);
  const sessionKeyLS = `t2p_menu_open_${athlete.id}`;
  const setOpenSession = (s) => {
    setOpenSessionState(s);
    try { if (s) window.localStorage.setItem(sessionKeyLS, JSON.stringify(s)); else window.localStorage.removeItem(sessionKeyLS); } catch {}
  };
  const menuId = menuProgram?.id;
  const openMenuDay = (day) => {
    const date = localDateISO();
    /*
      Typed numbers are kept on the device by exercise, so a new visit has to clear the last
      visit's or they would sit in the boxes. Same day: leave them, he is coming back to it.
    */
    try {
      const vk = `t2p_menu_visit_${athlete.id}`, rk = `t2p_results_${athlete.id}`;
      const visits = JSON.parse(window.localStorage.getItem(vk) || "{}");
      if (visits[day.id] !== date) {
        const drafts = JSON.parse(window.localStorage.getItem(rk) || "{}");
        (day.blocks || []).forEach(b => { delete drafts[b.id]; });
        window.localStorage.setItem(rk, JSON.stringify(drafts));
        window.localStorage.setItem(vk, JSON.stringify({ ...visits, [day.id]: date }));
      }
    } catch {}
    setOpenSession({ dayId: day.id, date });
  };
  useEffect(() => {
    if (!menuId) return;
    try {
      const s = JSON.parse(window.localStorage.getItem(sessionKeyLS) || "null");
      if (s && s.date === localDateISO()) setOpenSessionState(s); else window.localStorage.removeItem(sessionKeyLS);
    } catch {}
  }, [menuId]);
  // A coach reply names an exercise: open it where it lives, on the menu or the last program.
  useEffect(() => {
    if (!menuProgram || page !== "my-program" || !focusRef) return;
    const day = (menuProgram.weeks[0].days || []).find(d => (d.blocks || []).some(b => b.id === focusRef));
    if (day) { if (openSession?.dayId !== day.id) openMenuDay(day); }
    else if (lastProg && (lastProg.weeks || []).some(w => (w.days || []).some(d => (d.blocks || []).some(b => b.id === focusRef)))) setPage("last-program");
  }, [menuId, page, focusRef]);

  const toastNav = (targetPage) => { setPage(targetPage === "messages" ? "messages" : "my-program"); if (isMobile) setNavOpen(false); };
  // Coach preview is read-only: neutralize every write so nothing is saved
  const ro = !!readOnly;
  const addLogRO = ro ? null : addLog;
  const addVideoSubRO = ro ? null : addVideoSub;
  const deleteVideoSubRO = ro ? null : deleteVideoSub;
  const deleteLogRO = ro ? null : deleteLog;
  const deleteDayLogsRO = ro ? null : deleteDayLogs;
  const updateBaselineRO = ro ? null : updateBaseline;

  const openDay = menuProgram && openSession ? (menuProgram.weeks[0].days || []).find(d => d.id === openSession.dayId) : null;
  const openLabel = openDay ? visitLabel(menuProgram, openSession.date) : "";
  const doneRow = openDay ? logs.find(l => l.week_label === openLabel && l.day_label === openDay.label && l.exercise_name === DONE_NAME) : null;
  const bankSession = async () => {
    // Leaving the field saves whatever was typed last.
    document.activeElement?.blur?.();
    if (!doneRow) {
      await addLog({
        athlete_id: athlete.id, athlete_name: athlete.name, exercise_id: "", exercise_name: DONE_NAME,
        category: "REC", sets: "", reps: "", load: "", rir: "", notes: "", exercise_status: "completed",
        date: openSession.date, week_label: openLabel, day_label: openDay.label,
      });
    }
    setOpenSession(null);
    setPage("winter-log");
  };
  const removeVisit = async (v) => {
    const { error } = await supabase.from("logs").delete().in("id", v.rows.map(l => l.id));
    if (error) { window.alert("Could not remove that. Try again."); return; }
    setLogs(prev => prev.filter(l => !v.rows.some(r => r.id === l.id)));
  };
  // The menu's own nav: no Today, no baselines, no completion list.
  const navItems = !menuProgram ? ATHLETE_NAV : [
    { id: "my-program", icon: "▦", label: "In-Season Menu", sub: "Use them whenever", main: true },
    ...(lastProg ? [{ id: "last-program", icon: "◷", label: menuOf(menuProgram).lastLabel || "Last program", sub: "To look back on", main: true }] : []),
    { id: "winter-log", icon: "◉", label: "Winter Log" },
    ...ATHLETE_NAV.filter(n => !["my-program", "my-baselines", "my-logs"].includes(n.id)),
  ];
  // A page that only exists in one mode falls back to that mode's equivalent.
  const shown = menuProgram
    ? (page === "my-logs" ? "winter-log" : page === "last-program" && !lastProg ? "my-program" : page)
    : (page === "winter-log" ? "my-logs" : page === "last-program" ? "my-program" : page);
  // On a regular program the winter menu stays out of the program list; its logs remain.
  const regularPrograms = programs.some(isMenuProgram) ? programs.filter(p => !isMenuProgram(p)) : programs;
  const goSeason = (view) => { setPage(view === "last" ? "last-program" : "my-program"); };

  if (!loaded && loadFailed) return <ConnectionProblem />;
  if (!loaded) return <div className="t2p-root" style={{ display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'DM Sans', sans-serif" }}><p style={{ color: "#71717A" }}>Loading…</p></div>;

  return (
    <div className="t2p-root" style={{ fontFamily: "'DM Sans', sans-serif", display: "flex", background: "#FAFAFA", overflow: "hidden" }}>
      <ToastNotifications currentUserId={athlete.id} onNavigate={(pg) => toastNav(pg)} />
      <CoachFeedbackPopup athlete={athlete} isMobile={isMobile} onNavigate={nav} readOnly={ro} />
      {isMobile && navOpen && <div onClick={() => setNavOpen(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", zIndex: 999 }} />}
      <nav className="t2p-nav" style={{
        width: 220, minWidth: 220, background: "#18181B", color: "#fff",
        display: "flex", flexDirection: "column", paddingBottom: 0,
        position: isMobile ? "fixed" : "relative",
        left: isMobile ? (navOpen ? 0 : -240) : 0,
        top: 0, bottom: 0, zIndex: 1000,
        transition: "left .25s cubic-bezier(.4,0,.2,1)",
        boxShadow: isMobile && navOpen ? "4px 0 24px rgba(0,0,0,.25)" : "none",
      }}>
        <div style={{ padding: "0 20px 20px", borderBottom: "1px solid #27272A" }}>
          <T2PLogo />
          <p style={{ margin: "6px 0 0", fontSize: 14, color: "#F97316", fontWeight: 600 }}>{athlete.name}</p>
          <p style={{ margin: "2px 0 0", fontSize: 11, color: "#71717A" }}>{athlete.sport} · Age {athlete.age}</p>
          <div style={{ marginTop: 8 }}>
            <AthleteAlertsBell athlete={athlete} isMobile={isMobile} onNavigate={nav} />
          </div>
        </div>
        <div style={{ flex: 1, padding: "12px 10px", display: "flex", flexDirection: "column", gap: 2 }}>
          {navItems.map(n => (
            <button key={n.id} onClick={() => nav(n.id)} style={{
              display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 8,
              border: "none", background: shown === n.id ? (n.main ? "#F97316" : "#27272A") : "transparent",
              color: shown === n.id ? (n.main ? "#18181B" : "#fff") : "#A1A1AA", fontSize: 14, fontWeight: 600,
              cursor: "pointer", fontFamily: "inherit", textAlign: "left",
            }}>
              <span style={{ fontSize: 16 }}>{n.icon}</span>{n.sub ? <span>{n.label}<span style={{ display: "block", fontSize: 12, fontWeight: 500, marginTop: 1 }}>{n.sub}</span></span> : n.label}
              {n.id === "messages" && unreadMsgCount > 0 && <span style={{ background: "#DC2626", color: "#fff", fontSize: 10, fontWeight: 700, borderRadius: 10, padding: "1px 5px", minWidth: 16, textAlign: "center", marginLeft: "auto" }}>{unreadMsgCount}</span>}
            </button>
          ))}
        </div>
        <div style={{ padding: "12px 20px", borderTop: "1px solid #27272A" }}>
          <button onClick={onLogout} style={{ background: "none", border: "none", color: "#71717A", fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}>Sign Out</button>
        </div>
      </nav>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0, maxWidth: "100%" }}>
        {isMobile && (
          <header className="t2p-mobile-header" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", background: "#fff", borderBottom: "1px solid #E4E4E7", flexShrink: 0 }}>
            <button onClick={() => setNavOpen(true)} style={{ background: "none", border: "none", cursor: "pointer", padding: 4, display: "flex", flexDirection: "column", gap: 5 }}>
              <span style={{ display: "block", width: 22, height: 2, background: "#18181B", borderRadius: 2 }} />
              <span style={{ display: "block", width: 22, height: 2, background: "#18181B", borderRadius: 2 }} />
              <span style={{ display: "block", width: 22, height: 2, background: "#18181B", borderRadius: 2 }} />
            </button>
            <T2PLogo size="small" variant="dark" />
            <div style={{ marginLeft: "auto", display: "flex", gap: 10, alignItems: "center" }}>
              <AthleteAlertsBell athlete={athlete} isMobile={isMobile} onNavigate={nav} />
              <span style={{ fontSize: 13, color: "#F97316", fontWeight: 600 }}>{athlete.name}</span>
            </div>
          </header>
        )}
        <main className="t2p-main" style={{ flex: 1, padding: isMobile ? "12px 10px" : 32, maxWidth: "100%", overflowX: "hidden" }}>
          {menuProgram && shown === "my-program" && !openDay && <MenuHome program={menuProgram} logs={logs} athlete={athlete} isMobile={isMobile} lastProgram={lastProg} onOpen={openMenuDay} onView={goSeason} onLog={() => setPage("winter-log")} />}
          {menuProgram && shown === "my-program" && openDay && <MyProgram key={`${openDay.id}-${openSession.date}`} menu={{ dayId: openDay.id, label: openLabel, where: openDay.menu?.where, minutes: openDay.menu?.minutes, legs: openDay.menu?.legs, done: !!doneRow, onBack: () => { document.activeElement?.blur?.(); setOpenSession(null); }, onBank: bankSession }} programs={programs} setPrograms={setPrograms} exercises={exercises} colors={colors} cats={cats} isMobile={isMobile} athlete={athlete} addLog={addLogRO} logs={logs} groups={groups} addVideoSub={addVideoSubRO} videoSubs={videoSubs} deleteVideoSub={deleteVideoSubRO} setLogs={setLogs} focusBlockId={focusRef} onFocusDone={clearFocus} initialProgramId={menuProgram.id} readOnly={ro} />}
          {menuProgram && shown === "last-program" && <LastProgram key={lastProg.id} program={lastProg} menuProgram={menuProgram} logs={logs} exercises={exercises} videoSubs={videoSubs} colors={colors} athlete={athlete} isMobile={isMobile} onView={goSeason} focusBlockId={focusRef} onFocusDone={clearFocus} />}
          {menuProgram && shown === "winter-log" && <WinterLog program={menuProgram} logs={logs} isMobile={isMobile} onBack={() => setPage("my-program")} onRemove={ro ? null : removeVisit} />}
          {!menuProgram && shown === "my-program" && <MyProgram programs={regularPrograms} setPrograms={setPrograms} exercises={exercises} colors={colors} cats={cats} isMobile={isMobile} athlete={athlete} addLog={addLogRO} logs={logs} groups={groups} addVideoSub={addVideoSubRO} videoSubs={videoSubs} deleteVideoSub={deleteVideoSubRO} setLogs={setLogs} focusBlockId={focusRef} onFocusDone={clearFocus} initialProgramId={initialProgramId} readOnly={ro} />}
          {page === "my-progress" && <MyProgress logs={logs} programs={programs} isMobile={isMobile} hideScores={!!menuProgram && menuOf(menuProgram).hideScores !== false} />}
          {page === "my-baselines" && <MyBaselines baselines={baselines} groups={groups} programs={programs} athleteId={athlete.id} updateBaseline={updateBaselineRO} isMobile={isMobile} />}
          {shown === "my-logs" && <MyLogs logs={logs} colors={colors} cats={cats} isMobile={isMobile} deleteLog={deleteLogRO} deleteDayLogs={deleteDayLogsRO} />}
          {page === "timers" && <Timers role="athlete" athlete={athlete} exercises={exercises} isMobile={isMobile} readOnly={ro} />}
          {page === "my-videos" && <MyVideos videoSubs={videoSubs} addVideoSub={addVideoSubRO} deleteVideoSub={deleteVideoSubRO} athlete={athlete} exercises={exercises} cats={cats} colors={colors} isMobile={isMobile} focusId={focusRef} onFocusDone={clearFocus} />}
          {page === "messages" && (ro ? <div style={{ padding: 24, color: "#71717A", fontSize: 14 }}>Messaging is disabled in coach preview.</div> : <Messages currentUserId={athlete.id} currentUserName={athlete.name} isMobile={isMobile} />)}
          {page === "ai-chat" && <AIChat isMobile={isMobile} athleteName={athlete.name} athlete={athlete} programs={programs} logs={logs} baselines={baselines} videoSubs={videoSubs} />}
        </main>
      </div>
    </div>
  );
}


/*
  "Coach, last time" in an opened exercise card: every piece of feedback from the last
  session the coach weighed in on this movement, in full, with photos and clips shown
  right here. Opening the card is the athlete seeing it, so the unseen pieces are
  stamped seen (never in the coach's "View as athlete" preview).
*/
function MarkSeen({ source }) {
  useEffect(() => { markFeedbackSeen([source]);
  }, [source.id]);
  return null;
}

function CoachLastTime({ words, when, readOnly }) {
  const unseenKey = words.items.filter(i => !i.readAt).map(i => i.key).join(",");
  useEffect(() => {
    if (readOnly || !unseenKey) return;
    markFeedbackSeen(words.items.filter(i => !i.readAt).map(i => i.source));
   
  }, [unseenKey, readOnly]);
  return (
    <div style={{ marginTop: 8, padding: "8px 10px", background: "#EFF6FF", border: "1px solid #BFDBFE", borderLeft: "4px solid #2563EB", borderRadius: 8 }}>
      <div style={{ fontSize: 10, fontWeight: 800, color: "#1E40AF", textTransform: "uppercase", letterSpacing: 0.5 }}>💬 Coach, last time{when ? ` · ${when}` : ""}</div>
      {words.items.map((it, i) => (
        <div key={it.key} style={{ marginTop: i ? 8 : 3, paddingTop: i ? 8 : 0, borderTop: i ? "1px solid #BFDBFE" : "none" }}>
          {it.text && <div style={{ fontSize: 13.5, color: "#1E3A8A", lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{it.text}</div>}
          {it.media.length > 0 && <AttachmentDisplay media={it.media} size={96} style={{ marginTop: 6 }} />}
        </div>
      ))}
    </div>
  );
}

function MyProgram({ programs, setPrograms, exercises, colors, cats, isMobile, athlete, addLog, logs, groups, addVideoSub, videoSubs, deleteVideoSub, setLogs, focusBlockId, onFocusDone, initialProgramId, readOnly, menu }) {
  const [selectedProg, setSelectedProg] = useState(menu ? initialProgramId : null);
  const [expandedBlock, setExpandedBlock] = useState(null);
  const [aw, setAw] = useState(0);
  // What the athlete has typed, keyed by block id.
  //
  // This MUST survive a page reload. On a phone the browser discards the tab while they
  // train - lock the screen, do the session, come back an hour later and React state is
  // gone. It used to be held in memory only, so "Log day" then ran with nothing in hand
  // and (before the fix above) wrote the prescription instead. Persisting on every
  // keystroke is what makes the numbers actually theirs.
  const resultsKey = `t2p_results_${athlete?.id || "x"}`;
  const [blockResults, setBlockResults] = useState(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(window.localStorage.getItem(`t2p_results_${athlete?.id || "x"}`) || "{}"); } catch { return {}; }
  });
  const [submitting, setSubmitting] = useState(null);
  const [saved, setSaved] = useState(false);
  // Arriving from a coach comment: the alert carries only the block id, which is unique
  // in the program, so the week and day are found from it rather than encoded in the alert.
  const focusBlockRef = useRef(null);
  const [blockGlow, setBlockGlow] = useState(null);
  // Jump target for the "missing numbers" banner.
  const focusDayRef = useRef(null);
  const [dayGlow, setDayGlow] = useState(null);
  const goToDay = (weekIdx, dayId) => {
    // Only park the day for after a week change; within the same week, set it directly.
    if (weekIdx !== aw) pendingDay.current = dayId;
    setShowWholeWeek(false);
    setActiveDay(dayId);
    setAw(weekIdx);
    setDayGlow(dayId);
    setTimeout(() => focusDayRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 220);
    setTimeout(() => setDayGlow(null), 6000);
  };
  // Every exercise comment for this athlete, in one query, grouped by block.
  const [commentsByBlock, setCommentsByBlock] = useState({});
  const [allComments, setAllComments] = useState([]);
  const reloadComments = useCallback(async () => {
    if (!athlete?.id) return;
    const rows = await fetchAllComments(athlete.id);
    const byBlock = {};
    rows.forEach(c => { (byBlock[c.block_id] = byBlock[c.block_id] || []).push(c); });
    setCommentsByBlock(byBlock);
    setAllComments(rows);
  }, [athlete?.id]);
  useEffect(() => {
    return startPoll(reloadComments, 30000, { immediate: true });
  }, [reloadComments]);
  // Cues the coach carried forward from video feedback. They follow the movement, not
  // the session, so the fix is on the card the next time he does the lift.
  const [cues, setCues] = useState([]);
  useEffect(() => {
    if (!athlete?.id) return;
    let live = true;
    const load = () => fetchCues(athlete.id).then(rows => { if (live) setCues(rows); });
    const stop = startPoll(load, 60000, { immediate: true });
    return () => { live = false; stop(); };
  }, [athlete?.id]);
  // Coach note read receipts: a shared day note is flagged until the athlete taps "Got it".
  const [noteReads, setNoteReads] = useState({});
  const [noteOpen, setNoteOpen] = useState({}); // day.id -> reopened after being read
  const [markingNote, setMarkingNote] = useState(null);
  useEffect(() => {
    if (!athlete?.id) return;
    let live = true;
    const load = () => fetchNoteReads({ athleteId: athlete.id }).then(m => { if (live) setNoteReads(m); });
    const stop = startPoll(load, 60000, { immediate: true });
    return () => { live = false; stop(); };
  }, [athlete?.id]);
  const acknowledgeNote = async (programId, day) => {
    setMarkingNote(day.id);
    const row = await markNoteRead({ athleteId: athlete.id, programId, day });
    setMarkingNote(null);
    if (!row) { window.alert("Couldn't save that. Check your connection and tap again."); return; }
    setNoteReads(prev => ({ ...prev, [`${programId}:${day.id}`]: row }));
    setNoteOpen(prev => ({ ...prev, [day.id]: false }));
  };
  const [uploadingVideo, setUploadingVideo] = useState(null); // block.id being uploaded
  const [uploadPct, setUploadPct] = useState(null);           // % sent for that block, large clips only
  const [videoSuccess, setVideoSuccess] = useState(null); // block.id that succeeded
  const [filmOpen, setFilmOpen] = useState(null);         // block.id with the film panel open
  const [filmQuestion, setFilmQuestion] = useState({});   // block.id -> "what should I look at?"
  const [showDemo, setShowDemo] = useState(null);         // block.id whose demo is playing inline
  const [activeDay, setActiveDay] = useState(null);       // day.id on screen
  const [showWholeWeek, setShowWholeWeek] = useState(false);
  const pendingDay = useRef(null);                        // day to land on after a week change

  const handleVideoUpload = async (file, block, day, weekLabel) => {
    const dayId = day && day.id;
    if (!file || !addVideoSub) return;
    const maxSize = 100 * 1024 * 1024;
    if (file.size > maxSize) { alert("Video must be under 100MB"); return; }
    setUploadingVideo(block.id);
    setUploadPct(null);
    try {
      // Read the bytes immediately. On iOS the File is a reference to an OS-managed
      // asset that can go stale once the picker closes — uploading the reference then
      // sends an empty body and Storage replies "No content provided".
      const contentType = file.type || "video/mp4";
      let blob;
      try { blob = await readVideo(file, contentType); }
      catch (readErr) { alert(readErr.message); setUploadingVideo(null); setUploadPct(null); return; }
      // Owner-prefixed path: readable ownership once the bucket is private (lib/media.js).
      const fileName = athleteUploadPath(athlete.id, file.name);
      const { error: upErr } = await uploadVideo("videos", fileName, blob, { contentType, onProgress: setUploadPct });
      if (upErr) { alert("Upload failed: " + upErr.message); setUploadingVideo(null); setUploadPct(null); return; }
      const { data: urlData } = supabase.storage.from("videos").getPublicUrl(fileName);
      const exName = getDisplayName(block, dayId);
      // Filmed FROM a block: the coach sees which session and set it came from, and the
      // athlete's question rides along instead of being typed again in Messages.
      const savedSub = await addVideoSub({
        athlete_id: athlete.id,
        athlete_name: athlete.name,
        exercise_name: exName,
        video_url: urlData.publicUrl,
        notes: (filmQuestion[block.id] || "").trim(),
        date: localDateISO(),
        status: "pending",
        program_id: prog?.id || null,
        block_id: block.id,
        week_label: weekLabel || null,
        day_label: day?.label || null,
      });
      // Never show "sent" for a clip the coach cannot see.
      if (!savedSub) throw new Error("the video uploaded but could not be sent to your coach. Please try again.");
      setUploadingVideo(null);
      setUploadPct(null);
      setFilmOpen(null);
      setFilmQuestion(prev => { const n = { ...prev }; delete n[block.id]; return n; });
      setVideoSuccess(block.id);
      setTimeout(() => setVideoSuccess(null), 3000);
    } catch (err) {
      alert("Upload error: " + err.message);
      setUploadingVideo(null);
      setUploadPct(null);
    }
  };

  const prog = programs.find(p => p.id === selectedProg);

  // Open straight into the program the athlete is in now. Once only - "All programs"
  // must stay on the list rather than bouncing back.
  const autoPicked = useRef(false);
  useEffect(() => {
    if (autoPicked.current || selectedProg || programs.length === 0) return;
    autoPicked.current = true;
    // Coach preview opened from a specific program: show that one.
    const asked = initialProgramId && programs.find(p => p.id === initialProgramId);
    const cur = asked || pickCurrentProgram(programs);
    if (cur) setSelectedProg(cur.id);
  }, [programs, selectedProg]);

  // A notification about an exercise in a different program switches to that program.
  useEffect(() => {
    if (!focusBlockId) return;
    const owner = programs.find(p => (p.weeks || []).some(w => (w.days || []).some(d => (d.blocks || []).some(b => b.id === focusBlockId))));
    if (owner && owner.id !== selectedProg) { autoPicked.current = true; setSelectedProg(owner.id); }
  }, [focusBlockId, programs, selectedProg]);

  // Compute current week index (don't auto-navigate, just track it)
  const currentWeekIndex = prog ? weekCurrentIndex(prog.weeks || [], prog.start_date) : 0;

  // Which session is on screen. Recomputed when the week or program changes, unless a
  // jump (missing-numbers banner, a notification) already said which day to land on.
  useEffect(() => {
    if (!prog) return;
    const wk = (prog.weeks || [])[aw];
    const pend = pendingDay.current;
    pendingDay.current = null;
    // Use the parked day only if it belongs to the week now on screen.
    if (pend && ((wk && wk.days) || []).some(d => d.id === pend)) { setActiveDay(pend); return; }
    setActiveDay(defaultDayId(wk, aw, aw === currentWeekIndex, prog.start_date));
  }, [selectedProg, aw]);

  useEffect(() => {
    if (prog) {
      setAw(weekCurrentIndex(prog.weeks || [], prog.start_date));
      setExpandedBlock(null);
      // Deliberately NOT clearing blockResults here. It is keyed by block id, so it is
      // already program-scoped, and clearing it threw away unsaved numbers on every
      // re-select of a program.
    }
  }, [selectedProg]);

  useEffect(() => {
    if (!focusBlockId || !prog) return;
    const weeks = prog.weeks || [];
    let wi = -1;
    for (let i = 0; i < weeks.length && wi < 0; i++) {
      const days = weeks[i].days || [];
      if (days.some(d => (d.blocks || []).some(b => b.id === focusBlockId))) wi = i;
    }
    if (wi < 0) return; // the block is not in this program - leave the view alone
    const fd = (weeks[wi].days || []).find(d => (d.blocks || []).some(b => b.id === focusBlockId));
    if (fd) { if (wi !== aw) pendingDay.current = fd.id; setShowWholeWeek(false); setActiveDay(fd.id); }
    setAw(wi);
    setExpandedBlock(focusBlockId);
    setBlockGlow(focusBlockId);
    const t1 = setTimeout(() => focusBlockRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 250);
    const t2 = setTimeout(() => { setBlockGlow(null); if (onFocusDone) onFocusDone(); }, 6000);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [focusBlockId, prog, onFocusDone]);

  // Equipment room. The DAY-level choice is the primary control: one pick covers every
  // exercise in that session, because an athlete who is travelling is in that room all day.
  // A per-exercise override still exists for the one-off case (rack busy, no box free) and
  // is cleared whenever the day-level room changes.
  const equipKey = `t2p_equip_${athlete?.id || "x"}`;
  const dayEquipKey = `t2p_equip_day_${athlete?.id || "x"}`;
  const canPersist = !!addLog; // false in coach preview (read-only)
  // Persist on every change. Coach preview is read-only and never writes.
  useEffect(() => {
    if (typeof window === "undefined" || !canPersist) return;
    try { window.localStorage.setItem(resultsKey, JSON.stringify(blockResults)); } catch (e) {}
  }, [blockResults, resultsKey, canPersist]);
  const [blockTier, setBlockTier] = useState(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(window.localStorage.getItem(equipKey) || "{}"); } catch { return {}; }
  });
  const [dayTier, setDayTierState] = useState(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(window.localStorage.getItem(dayEquipKey) || "{}"); } catch { return {}; }
  });
  // Always start on Full gym. The athlete's profile `equipment_tier` deliberately does NOT
  // seed this — a coach-set tier used to silently decide the day for them. Anyone who trains
  // somewhere else picks their room once and it sticks (persisted per day, per device).
  const defaultTier = "full_gym";
  const tierForDay = (dayId) => dayTier[dayId] || defaultTier;
  const tierFor = (block, dayId) => blockTier[block.id] || tierForDay(dayId);
  const setTier = (blockId, tier) => setBlockTier(prev => {
    const next = { ...prev, [blockId]: tier };
    if (canPersist && typeof window !== "undefined") { try { window.localStorage.setItem(equipKey, JSON.stringify(next)); } catch (e) {} }
    return next;
  });
  const clearTier = (blockId) => setBlockTier(prev => {
    const next = { ...prev }; delete next[blockId];
    if (canPersist && typeof window !== "undefined") { try { window.localStorage.setItem(equipKey, JSON.stringify(next)); } catch (e) {} }
    return next;
  });
  // Changing the room for a day resets every per-exercise override in that day, so the
  // session genuinely follows the new room instead of keeping stale one-off swaps.
  const setDayTier = (day, tier) => {
    setDayTierState(prev => {
      const next = { ...prev, [day.id]: tier };
      if (canPersist && typeof window !== "undefined") { try { window.localStorage.setItem(dayEquipKey, JSON.stringify(next)); } catch (e) {} }
      return next;
    });
    setBlockTier(prev => {
      const next = { ...prev };
      (day.blocks || []).forEach(b => { delete next[b.id]; });
      if (canPersist && typeof window !== "undefined") { try { window.localStorage.setItem(equipKey, JSON.stringify(next)); } catch (e) {} }
      return next;
    });
  };
  const exerciseFor = (block) => {
    if (block.exerciseId) { const f = exercises.find(e => e.id === block.exerciseId); if (f) return f; }
    if (block.exerciseName) { const f = exercises.find(e => e.name === block.exerciseName); if (f) return f; }
    return null;
  };
  /*
    What the coach wrote in the program IS the prescription, and it always wins.

    This used to return the library variant whenever a block resolved to a library row,
    which meant the library name overrode the coach's. That is backwards. The block
    carries the numbers that matter for the week — "race to 140 cal", "5 x 90s hard /
    2:00 easy", the exact AMRAP — and a library row is shared across all twelve weeks,
    so it cannot carry any of them. Athletes were shown a generic movement name instead
    of the session, and in three cases the literal placeholder text "As written".

    The equipment substitution is now additive: see getSubstitution below. It appears
    UNDER the prescription, never in place of it.
  */
  const getDisplayName = (block, dayId) => {
    const f = exerciseFor(block);
    return block.exerciseName || (f && f.name) || "—";
  };

  /*
    The swap for an athlete training somewhere without the full gym. Returns "" when
    there is nothing to say — same environment, no variant, or a variant that just
    repeats the prescription — so the caller can render nothing rather than noise.
  */
  const getSubstitution = (block, dayId) => {
    const f = exerciseFor(block);
    const tier = tierFor(block, dayId);
    if (!f || !f.variants || tier === "full_gym") return "";
    const v = f.variants[tier];
    if (!v || v === block.exerciseName || v === f.name || v === "As written") return "";
    return v;
  };
  /*
    When the athlete is training somewhere that swaps this exercise, show the demo for
    the swap (exercises.variant_videos[tier]). Anything missing falls back to the
    exercise's own video, so a swap without a video behaves exactly as before.
  */
  const getSwapVideoUrl = (block, dayId) => {
    if (!getSubstitution(block, dayId)) return "";
    const f = exerciseFor(block);
    const v = f && f.variant_videos ? f.variant_videos[tierFor(block, dayId)] : "";
    return typeof v === "string" ? v.trim() : "";
  };
  const getVideoUrl = (block, dayId) => {
    const swap = dayId ? getSwapVideoUrl(block, dayId) : "";
    if (swap) return swap;
    if (block.exerciseId) { const f = exercises.find(e => e.id === block.exerciseId); if (f && f.video_url) return f.video_url; }
    if (block.exerciseName) { const f = exercises.find(e => e.name === block.exerciseName); if (f && f.video_url) return f.video_url; }
    return "";
  };

  /*
    Which recent sessions are missing the numbers that matter. The rule itself lives in
    lib/logging.js so the coach's roster panel and this banner can never disagree.
    Memoised: it walks every week x day x log, and used to re-run on every keystroke.
  */
  /*
    Sessions the coach has waved off. Read here rather than filtered coach-side, because
    the coach's "you don't need to log that one" has to reach the athlete's phone - a
    dismissal that only cleared the dashboard would leave the athlete staring at a red
    banner for numbers nobody is waiting for any more.
  */
  const [dismissedKeys, setDismissedKeys] = useState(new Set());
  useEffect(() => {
    let live = true;
    if (!athlete?.id) return;
    fetchDismissals(athlete.id).then(({ byAthlete }) => {
      if (live) setDismissedKeys(byAthlete.get(athlete.id) || new Set());
    });
    return () => { live = false; };
  }, [athlete?.id, logs.length]);

  const gaps = useMemo(() => {
    if (!prog || !canPersist) return [];
    return findMissingNumberSessions({
      program: prog,
      logs,
      athleteId: athlete.id,
      displayName: (b, dayId) => getDisplayName(b, dayId),
      dismissed: dismissedKeys,
    });
  }, [prog, logs, athlete.id, canPersist, blockTier, dayTier, dismissedKeys]);

  /* ------------------------------------------------------------------
     SAVE AS HE TYPES

     The Log day button still exists and still marks the session complete. But his
     numbers no longer WAIT for it.

     Until now everything he typed sat in memory (with a localStorage copy) until he
     pressed one button at the end. That made the whole session depend on the page
     surviving from the first set to the last - a crash, a reload, a discarded tab and it
     was gone. On 28 Aug fourteen exercises saved empty for exactly that reason, on a
     morning when the app was crashing on load. Narrowing that window is not closing it.

     Each value now goes to `logs` about a second after he stops typing, and on blur.
     `logs` is the one table the coach view, the AI assistant and progression read, and
     realtime pushes each row to the coach as it lands.
     ------------------------------------------------------------------ */
  const resultsRef = useRef(blockResults);
  const logsRef = useRef(logs);
  const timersRef = useRef({});
  useEffect(() => { resultsRef.current = blockResults; }, [blockResults]);
  useEffect(() => { logsRef.current = logs; }, [logs]);
  useEffect(() => () => { Object.values(timersRef.current).forEach(clearTimeout); }, []);
  // blockId -> "saving" | "saved" | "error", so he can SEE each number land.
  const [saveState, setSaveState] = useState({});

  const normName = (x) => (x || "").toLowerCase().replace(/[-–—]/g, " ").replace(/\s+/g, " ").trim();

  const saveBlockNow = async (block, day, weekLabel) => {
    if (!addLog || !athlete || !block || !day) return;
    const r = (resultsRef.current || {})[block.id] || {};
    const filled = ["sets", "reps", "load", "rir", "notes"].some(k => (r[k] ?? "") !== "") || !!r.status;
    if (!filled) return; // never write an empty row from autosave
    const dn = getDisplayName(block, day.id);
    const row = {
      athlete_id: athlete.id,
      athlete_name: athlete.name,
      exercise_id: block.exerciseId || "",
      exercise_name: dn,
      category: block.category || "",
      equipment_tier: tierFor(block, day.id),
      sets: r.sets ?? "", reps: r.reps ?? "", load: r.load ?? "",
      rir: r.rir ?? "", notes: r.notes ?? "",
      exercise_status: r.status ?? "completed",
      date: localDateISO(),
      week_label: weekLabel,
      day_label: day.label,
    };
    const prior = (logsRef.current || []).find(l =>
      l.athlete_id === athlete.id && l.day_label === day.label && l.week_label === weekLabel && (
        (l.exercise_id && block.exerciseId && l.exercise_id === block.exerciseId) ||
        l.exercise_name === dn || normName(l.exercise_name) === normName(dn)
      ));
    setSaveState(prev => ({ ...prev, [block.id]: "saving" }));
    try {
      if (prior) {
        /*
          Updating a row already saved: a field this device has no draft for keeps what the
          row already holds. Before, an untouched field was written back as "" - so a score
          typed on a conditioning block (whose Sets/Reps boxes are now hidden) would have
          blanked numbers the athlete logged earlier.
        */
        ["sets", "reps", "load", "rir", "notes"].forEach(k => { if (r[k] === undefined) row[k] = prior[k] ?? ""; });
        if (r.status === undefined && prior.exercise_status) row.exercise_status = prior.exercise_status;
        // An edit is not a new session. Keep the day it was first logged; re-stamping it
        // with today moved Bode's Sep 18 Week 3 rows to Oct 12 when he touched them.
        if (prior.date) row.date = prior.date;
        const { data, error } = await supabase.from("logs").update(row).eq("id", prior.id).select().single();
        if (error) throw error;
        if (data && setLogs) setLogs(prev => prev.map(l => (l.id === data.id ? data : l)));
      } else {
        const { data, error } = await supabase.from("logs").insert(row).select().single();
        if (error) throw error;
        if (data && setLogs) setLogs(prev => (prev.some(l => l.id === data.id) ? prev : [data, ...prev]));
      }
      setSaveState(prev => ({ ...prev, [block.id]: "saved" }));
    } catch (e) {
      // The draft still holds it and Log day will carry it. Never show a tick for
      // something that did not land.
      console.error("autosave failed", e);
      setSaveState(prev => ({ ...prev, [block.id]: "error" }));
    }
  };

  const flushSave = (block, day, weekLabel) => {
    if (!block || !day) return;
    clearTimeout(timersRef.current[block.id]);
    saveBlockNow(block, day, weekLabel);
  };

  const queueSave = (block, day, weekLabel, delay = 1200) => {
    if (!block || !day) return;
    clearTimeout(timersRef.current[block.id]);
    timersRef.current[block.id] = setTimeout(() => saveBlockNow(block, day, weekLabel), delay);
  };

  const updateResult = (blockId, field, value, block, day, weekLabel) => {
    /*
      Keep resultsRef in step SYNCHRONOUSLY.

      resultsRef is otherwise only refreshed by a post-render effect. The status buttons
      call this and then flushSave() in the same click handler, so saveBlockNow() read the
      value from before the click: ticking an exercise with nothing else typed failed the
      `filled` guard and wrote no row at all, while the UI showed a tick.
    */
    const cur = resultsRef.current || {};
    resultsRef.current = { ...cur, [blockId]: { ...(cur[blockId] || {}), [field]: value } };
    setBlockResults(prev => ({ ...prev, [blockId]: { ...(prev[blockId] || {}), [field]: value } }));
    if (block && day) queueSave(block, day, weekLabel);
  };

  /*
    Attendance for the whole session, written to the same `day.status` the coach writes.

    This replaced a "Log day" button that wrote a log row for EVERY block in the session,
    typed into or not. Those blank rows were how a movement-screen day showed five lifts
    with nothing against them for all six athletes: nobody had failed to log anything,
    the button had invented the rows. Numbers now reach `logs` only by being typed, and
    attendance lives where attendance belongs.

    Toggling the state it is already in clears it, matching the coach's buttons - and an
    athlete who taps Missed by accident needs the way back.
  */
  const setDayStatus = async (day, weekLabel, status) => {
    if (!addLog || !prog || !day) return;
    setSubmitting(day.id);
    try {
      // Flush anything still inside its autosave debounce, so a number typed a second
      // before the tap is not lost behind the status write.
      (day.blocks || []).forEach(b => flushSave(b, day, weekLabel));

      /*
        Read the program from the database right before writing, not from the copy that
        loaded when the app opened. The status write saves the whole weeks array, so a
        stale copy silently undid any program change the coach made while the athlete
        had the app open: tapping Done on Nov 24 wiped the row tempo written that morning.
      */
      const { data: dbProg, error: readErr } = await supabase.from("programs").select("id, weeks").eq("id", prog.id).single();
      if (readErr) throw readErr;
      const freshProg = dbProg || programs.find(p => p.id === prog.id);
      if (!freshProg) return;
      const updatedWeeks = JSON.parse(JSON.stringify(freshProg.weeks || []));
      const wi = updatedWeeks.findIndex(w => w.label === weekLabel);
      if (wi < 0) return;
      const di = (updatedWeeks[wi].days || []).findIndex(d => d.id === day.id);
      if (di < 0) return;

      const cur = updatedWeeks[wi].days[di].status || "";
      updatedWeeks[wi].days[di].status = cur === status ? "" : status;

      const { error } = await supabase.from("programs").update({ weeks: updatedWeeks }).eq("id", freshProg.id);
      if (error) throw error;
      setPrograms(prev => prev.map(p => p.id === freshProg.id ? { ...p, weeks: updatedWeeks } : p));
      if (updatedWeeks[wi].days[di].status === "completed") {
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      }
    } catch (err) {
      console.error("setDayStatus failed", err);
      alert("Could not save that. Your numbers are safe \u2014 please try again.");
    } finally {
      setSubmitting(null);
    }
  };

  if (!prog) {
    return (
      <div style={{ maxWidth: "100%", overflowX: "hidden" }}>
        <h2 style={{ margin: "0 0 20px", fontSize: isMobile ? 22 : 28, fontFamily: "'Space Mono', monospace" }}>All Programs</h2>
        {programs.length === 0 ? <EmptyState icon="▦" title="No program assigned yet" sub="Your coach will assign your program soon." /> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {(() => {
              const cur = pickCurrentProgram(programs);
              return programs.slice().sort((a, b) => {
                if (cur && a.id === cur.id) return -1;
                if (cur && b.id === cur.id) return 1;
                return String(b.start_date || "").localeCompare(String(a.start_date || ""));
              });
            })().map(p => {
              const wks = p.weeks || [];
              const completed = wks.filter(w => w.status === "completed").length;
              const missed = wks.filter(w => w.status === "missed").length;
              const grp = (groups || []).find(g => g.id === p.group_id);
              // Session-level stats
              let compSessions = 0, missSessions = 0, totalSessions = 0;
              wks.forEach(w => {
                (w.days || []).forEach(d => {
                  if (d.blocks && d.blocks.length > 0) {
                    totalSessions++;
                    const ds = d.status || w.status || "";
                    if (ds === "completed") compSessions++;
                    else if (ds === "missed") missSessions++;
                  }
                });
              });
              const tracked = compSessions + missSessions;
              const attendancePct = tracked > 0 ? Math.round((compSessions / tracked) * 100) : null;
              const completionPct = totalSessions > 0 ? Math.round((compSessions / totalSessions) * 100) : 0;
              return (
                <Card key={p.id} onClick={() => setSelectedProg(p.id)} style={{ cursor: "pointer" }}>
                  {pickCurrentProgram(programs)?.id === p.id && <div style={{ fontSize: 10, fontWeight: 800, color: "#16A34A", letterSpacing: 0.5, marginBottom: 2 }}>CURRENT PROGRAM</div>}
                  <div style={{ fontWeight: 700, fontSize: 18 }}>{p.name}</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
                    <span style={{ fontSize: 13, color: "#71717A" }}>{wks.length} weeks</span>
                    {grp && <Badge color="#16A34A">{grp.name}</Badge>}
                  </div>
                  {p.description && <p style={{ fontSize: 13, color: "#52525B", marginTop: 8 }}>{briefSummary(p.description)}</p>}
                  {/* Stats row */}
                  {totalSessions > 0 && (
                    <div style={{ display: "flex", gap: 12, marginTop: 10 }}>
                      {attendancePct !== null && (
                        <div style={{ textAlign: "center", flex: 1, padding: "8px", background: "#F9FAFB", borderRadius: 8 }}>
                          <div style={{ fontSize: 20, fontWeight: 700, color: attendancePct >= 80 ? "#16A34A" : attendancePct >= 50 ? "#F97316" : "#DC2626" }}>{attendancePct}%</div>
                          <div style={{ fontSize: 10, color: "#A1A1AA", textTransform: "uppercase", letterSpacing: 0.3 }}>Attendance</div>
                        </div>
                      )}
                      <div style={{ textAlign: "center", flex: 1, padding: "8px", background: "#F9FAFB", borderRadius: 8 }}>
                        <div style={{ fontSize: 20, fontWeight: 700, color: "#52525B" }}>{completionPct}%</div>
                        <div style={{ fontSize: 10, color: "#A1A1AA", textTransform: "uppercase", letterSpacing: 0.3 }}>Completed</div>
                      </div>
                    </div>
                  )}
                  {wks.length > 0 && (
                    <div style={{ marginTop: 8 }}>
                      <div style={{ display: "flex", gap: 2 }}>
                        {wks.map((w, i) => <div key={i} style={{ flex: 1, height: 6, borderRadius: 3, background: w.status === "completed" ? "#16A34A" : w.status === "missed" ? "#DC2626" : "#E4E4E7" }} />)}
                      </div>
                      {(completed > 0 || missed > 0) && <div style={{ fontSize: 11, color: "#71717A", marginTop: 4 }}>{completed > 0 && <span style={{ color: "#16A34A", fontWeight: 600 }}>{completed} done</span>}{completed > 0 && missed > 0 && " · "}{missed > 0 && <span style={{ color: "#DC2626", fontWeight: 600 }}>{missed} missed</span>}</div>}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  /*
    One session from the In-Season Menu: the same card, filed under this visit's own label
    (lib/menu.js), with everything that counts, dates or chases him left out.
  */
  const weeks = menu
    ? [{ ...prog.weeks[0], label: menu.label, days: (prog.weeks[0].days || []).filter(d => d.id === menu.dayId) }]
    : (prog.weeks || []);
  const week = weeks[menu ? 0 : aw];
  // A program can hide the pillar badges from the athlete (week.hidePillars, set on every
  // week by the coach toggle), e.g. a family week where MVT/PWR/STR labels only confuse.
  // Display only: the categories still drive logging prompts and coach views.
  const hidePillars = !!(week && week.hidePillars);
  const inputStyle = { width: "100%", padding: "7px", border: "1px solid #E4E4E7", borderRadius: 6, fontSize: 16, fontFamily: "inherit", marginTop: 2, boxSizing: "border-box" };

  return (
    <div style={{ maxWidth: "100%", overflowX: "hidden" }}>
      {menu && (
        <div style={{ marginBottom: 12 }}>
          <BackBar onBack={menu.onBack} />
          <h2 style={{ margin: "4px 0 0", fontSize: isMobile ? 22 : 28, fontFamily: "'Space Mono', monospace", lineHeight: 1.25 }}>{week.days[0]?.label}</h2>
          <div style={{ fontSize: 14, color: "#52525B", marginTop: 4 }}>{[menu.minutes, menu.legs].filter(Boolean).join(". ")}</div>
        </div>
      )}
      {!menu && <>
      <button onClick={() => setSelectedProg(null)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 14, color: "#71717A", marginBottom: 8, fontFamily: "inherit" }}>← All programs{programs.length > 1 ? ` (${programs.length})` : ""}</button>
      {canPersist && <PushPrompt athleteId={athlete.id} compact={isMobile} />}
      <h2 style={{ margin: "0 0 6px", fontSize: isMobile ? 16 : 24, fontFamily: "'Space Mono', monospace", wordBreak: "break-word", lineHeight: 1.3 }}>{prog.name}</h2>
      {(() => { const grp = (groups || []).find(g => g.id === prog.group_id); return grp ? <div style={{ marginBottom: 6 }}><Badge color="#16A34A">{grp.name}</Badge></div> : null; })()}
      {prog.description && <ProgramBrief text={prog.description} compact />}

      {/* Attendance & Completion stats */}
      {(() => {
        let cs = 0, ms = 0, ts = 0;
        (prog.weeks || []).forEach(w => {
          (w.days || []).forEach(d => {
            if (d.blocks && d.blocks.length > 0) {
              ts++;
              const ds = d.status || w.status || "";
              if (ds === "completed") cs++;
              else if (ds === "missed") ms++;
            }
          });
        });
        const tr = cs + ms;
        if (ts === 0) return null;
        return (
          <div style={{ display: "flex", gap: 10, marginBottom: 12 }}>
            {tr > 0 && (
              <div style={{ flex: 1, textAlign: "center", padding: "8px", background: "#F9FAFB", borderRadius: 8, border: "1px solid #E4E4E7" }}>
                <div style={{ fontSize: 20, fontWeight: 700, color: Math.round((cs / tr) * 100) >= 80 ? "#16A34A" : "#F97316" }}>{Math.round((cs / tr) * 100)}%</div>
                <div style={{ fontSize: 10, color: "#A1A1AA", textTransform: "uppercase", letterSpacing: 0.3 }}>Attendance</div>
              </div>
            )}
            <div style={{ flex: 1, textAlign: "center", padding: "8px", background: "#F9FAFB", borderRadius: 8, border: "1px solid #E4E4E7" }}>
              <div style={{ fontSize: 20, fontWeight: 700, color: "#52525B" }}>{Math.round((cs / ts) * 100)}%</div>
              <div style={{ fontSize: 10, color: "#A1A1AA", textTransform: "uppercase", letterSpacing: 0.3 }}>Program Completed</div>
            </div>
            <div style={{ flex: 1, textAlign: "center", padding: "8px", background: "#F9FAFB", borderRadius: 8, border: "1px solid #E4E4E7" }}>
              <div style={{ fontSize: 20, fontWeight: 700, color: "#52525B" }}>{cs}<span style={{ fontSize: 13, fontWeight: 400, color: "#A1A1AA" }}>/{ts}</span></div>
              <div style={{ fontSize: 10, color: "#A1A1AA", textTransform: "uppercase", letterSpacing: 0.3 }}>Sessions Done</div>
            </div>
          </div>
        );
      })()}

      {saved && <div style={{ background: "#F0FDF4", color: "#16A34A", padding: "10px 14px", borderRadius: 8, marginBottom: 10, fontWeight: 600, fontSize: 14 }}>Workout logged!</div>}

      {/* ------------------------------------------------------------------
          MISSING NUMBERS

          A session can be marked complete with nothing in it. That is not a
          hypothetical - on 25 and 28 Aug fourteen and seventeen exercises went in
          empty. The athlete had no way of knowing, because a completed day looks
          identical whether or not it holds a single number.

          Data-driven on purpose: it lists whatever is actually empty and disappears
          on its own as each session gets filled in. Nothing is hard-coded to a date.
          ------------------------------------------------------------------ */}
      {(() => {
        if (gaps.length === 0) return null;
        return (
          <div style={{ background: "#FEF2F2", border: "3px solid #DC2626", borderRadius: 12, padding: isMobile ? 14 : 18, marginBottom: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
              <span style={{ fontSize: 22 }}>{"⚠️"}</span>
              <span style={{ fontSize: isMobile ? 16 : 18, fontWeight: 800, color: "#991B1B" }}>
                {gaps.length === 1 ? "One session is missing your numbers" : `${gaps.length} sessions are missing your numbers`}
              </span>
            </div>
            <div style={{ fontSize: 14, color: "#7F1D1D", lineHeight: 1.55, marginBottom: 10 }}>
              The exercises listed below are marked done but have no weights, sets or reps
              saved. Your coach needs them to set your next loads. Tap a session, enter what
              you actually lifted, and watch for <b>{"✓ Saved"}</b> next to each one.
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {gaps.map(g => (
                <button
                  key={`${g.wi}-${g.day.id}`}
                  onClick={() => goToDay(g.wi, g.day.id)}
                  style={{
                    display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10,
                    width: "100%", textAlign: "left", padding: "12px 14px", borderRadius: 10,
                    background: "#fff", border: "2px solid #FCA5A5", cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 14, fontWeight: 700, color: "#18181B", wordBreak: "break-word" }}>
                      {g.day.label}
                    </span>
                    <span style={{ display: "block", fontSize: 12, color: "#71717A", marginTop: 1 }}>
                      {weekNumberLabel(g.weekLabel, g.wi)} · {g.count} of {g.total} to fill in
                    </span>
                    {/*
                      Name them. "3 exercises with nothing recorded" told an athlete a session
                      was wrong and left him to hunt through it for which part; these are the
                      three he has to open, and nothing else.
                    */}
                    <span style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6 }}>
                      {g.missing.map(mv => (
                        <span
                          key={mv.id || mv.name}
                          style={{
                            fontSize: 12, fontWeight: 600, color: "#7F1D1D", background: "#FEF2F2",
                            border: "1px solid #FECACA", borderRadius: 6, padding: "2px 7px", wordBreak: "break-word",
                          }}
                        >
                          <span style={{ fontWeight: 800, opacity: 0.6, marginRight: 4 }}>{mv.category}</span>
                          {mv.name}
                        </span>
                      ))}
                    </span>
                  </span>
                  <span style={{ flexShrink: 0, fontSize: 13, fontWeight: 800, color: "#DC2626", whiteSpace: "nowrap" }}>
                    Add numbers {"→"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      </>}

      {/*
        Unread coach notes, top of the page. Current and past weeks only. One tap lands on
        the first unread session with its note open at the top of the card.
      */}
      {!menu && prog && (() => {
        const unread = [];
        weeks.forEach((w, wi) => {
          if (wi > currentWeekIndex) return;
          (w.days || []).forEach(d => { if (isNoteUnread(noteReads, prog.id, d)) unread.push({ wi, d, w }); });
        });
        if (!unread.length) return null;
        // Today's week first, then most recent.
        unread.sort((a, b) => b.wi - a.wi);
        const first = unread[0];
        return (
          <button onClick={() => goToDay(first.wi, first.d.id)} style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, margin: "0 0 12px", padding: "12px 14px", background: "#FEF2F2", border: "2px solid #DC2626", borderRadius: 10, cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
            <span>
              <span style={{ display: "block", fontSize: 14, fontWeight: 800, color: "#991B1B" }}>
                📝 Your coach left you {unread.length === 1 ? "a note" : `${unread.length} notes`} to read
              </span>
              <span style={{ display: "block", fontSize: 12, color: "#7F1D1D", marginTop: 2 }}>
                {weekNumberLabel(first.w.label, first.wi)} · {(first.d.label || "").split("·").slice(0, 2).join("·").trim()}
              </span>
            </span>
            <span style={{ flexShrink: 0, fontSize: 13, fontWeight: 800, color: "#DC2626", whiteSpace: "nowrap" }}>Read it {"→"}</span>
          </button>
        );
      })()}

      {/* Notes Board */}
      {!menu && <NotesBoard athleteId={athlete.id} authorName={athlete.name} authorRole="athlete" isMobile={isMobile} />}

      {/* Week tabs — current and past only */}
      {!menu && (() => {
        const currentWi = weekCurrentIndex(weeks, prog?.start_date);
        return (
          <>
          <div style={{ display: "flex", gap: 4, marginBottom: 4, flexWrap: "wrap", alignItems: "center" }}>
            {weeks.map((w, i) => {
              const st = w.status || "";
              const isActive = aw === i;
              const isCurrent = i === currentWeekIndex;
              const isUpcoming = currentWi >= 0 && i > currentWi;
              const bg = isActive ? "#18181B" : st === "completed" ? "#16A34A" : st === "missed" ? "#DC2626" : "#fff";
              const fg = isActive || st === "completed" || st === "missed" ? "#fff" : isUpcoming ? "#A1A1AA" : "#52525B";
              const bd = isActive ? "#18181B" : isCurrent && !isActive ? "#F59E0B" : st === "completed" ? "#16A34A" : st === "missed" ? "#DC2626" : isUpcoming ? "#D4D4D8" : "#E4E4E7";
              const weekStart = weekStartFromLabel(w.label, i, prog.start_date);
              const weekEnd = new Date(weekStart); weekEnd.setDate(weekStart.getDate() + 4);
              const fmt = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
              // Unread coach note in this week. Current and past weeks only: every future
              // week has notes the athlete hasn't reached yet, and dotting them all is noise.
              const weekUnread = i <= currentWeekIndex && (w.days || []).some(d => isNoteUnread(noteReads, prog.id, d));
              return <button key={w.id} onClick={() => setAw(i)} style={{ position: "relative", padding: "4px 8px", borderRadius: 6, border: `2px solid ${bd}`, background: bg, color: fg, fontWeight: 600, fontSize: 11, cursor: "pointer", fontFamily: "inherit", lineHeight: 1.2, textAlign: "center", opacity: isUpcoming && !isActive ? 0.7 : 1 }}>
                {weekUnread && <span title="Unread coach note" style={{ position: "absolute", top: -5, right: -5, width: 11, height: 11, borderRadius: "50%", background: "#DC2626", border: "2px solid #fff" }} />}
                {st === "completed" ? "✓" : st === "missed" ? "✗" : ""}{isCurrent ? "→ " : ""}{weekNumberLabel(w.label, i)}
                <div style={{ fontSize: 8, fontWeight: 500, opacity: 0.75, marginTop: 1 }}>{fmt(weekStart)}–{fmt(weekEnd)}</div>
              </button>;
            })}
          </div>
          {/*
            Logging into the wrong week. A log is filed under the week on screen, not the
            date it was typed, so numbers entered while an old week is open land in that old
            week and the coach never sees them where he looks. Josh logged his Oct 9 bench
            into Week 4 this way. On a calendar program a past week gets a loud warning
            with a one-tap way back; backfilling a missed week on purpose still works.
          */}
          {aw !== currentWeekIndex && prog?.start_date && aw < currentWeekIndex ? (
            <div style={{ margin: "6px 0 10px", padding: "10px 12px", background: "#FEF2F2", border: "2px solid #DC2626", borderRadius: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: "#991B1B", marginBottom: 2 }}>
                You're looking at {weekNumberLabel(weeks[aw]?.label, aw)}, not this week
              </div>
              <div style={{ fontSize: 12, color: "#7F1D1D", lineHeight: 1.4, marginBottom: 8 }}>
                Anything you log here saves to {weekNumberLabel(weeks[aw]?.label, aw)}. This week is {weekNumberLabel(weeks[currentWeekIndex]?.label, currentWeekIndex)}.
              </div>
              <button onClick={() => setAw(currentWeekIndex)} style={{ width: "100%", padding: "10px 12px", background: "#DC2626", color: "#fff", border: "none", borderRadius: 8, fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
                Go to this week ({weekNumberLabel(weeks[currentWeekIndex]?.label, currentWeekIndex)})
              </button>
            </div>
          ) : aw !== currentWeekIndex && (
            <button onClick={() => setAw(currentWeekIndex)} style={{ marginBottom: 8, padding: "4px 12px", background: "#FEF3C7", color: "#92400E", border: "1px solid #FDE68A", borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
              ← Back to Current Week ({weekNumberLabel(weeks[currentWeekIndex]?.label, currentWeekIndex)})
            </button>
          )}
          {/*
            One session at a time. The whole week used to render as five stacked cards of
            12-14 exercises; the athlete scrolled past Monday to find Thursday. Each chip
            is a session; "Today" marks the one on the calendar for today.
          */}
          {week && (week.days || []).length > 1 && (() => {
            const today = new Date(); today.setHours(0, 0, 0, 0);
            return (
              <div style={{ display: "flex", gap: 6, margin: "0 0 10px", overflowX: "auto", paddingTop: 6, paddingRight: 6, paddingBottom: 2, WebkitOverflowScrolling: "touch" }}>
                {week.days.map(d => {
                  const dt = sessionDate(week.label, aw, d.label, prog.start_date);
                  // A session with no date in its label (A / B / C programs) is not tied to a
                  // calendar day: show its name, no date, and never mark it "Today".
                  const dated = hasSessionDate(d.label);
                  const isToday = dated && dt.getTime() === today.getTime();
                  const ids = week.days.map(x => x.id);
                  const shownId = ids.includes(activeDay) ? activeDay : defaultDayId(week, aw, aw === currentWeekIndex, prog.start_date);
                  const on = !showWholeWeek && shownId === d.id;
                  const st = d.status || week.status || "";
                  const wd = dated ? dt.toLocaleDateString("en-US", { weekday: "short" }) : sessionTag(d.label);
                  const dayUnread = isNoteUnread(noteReads, prog.id, d);
                  return (
                    <button key={d.id} onClick={() => { setShowWholeWeek(false); setActiveDay(d.id); }} style={{
                      position: "relative", flexShrink: 0, minWidth: 58, padding: "6px 10px", borderRadius: 10, cursor: "pointer", fontFamily: "inherit", textAlign: "center",
                      border: on ? "2px solid #18181B" : isToday ? "2px solid #F59E0B" : "1px solid #E4E4E7",
                      background: on ? "#18181B" : "#fff", color: on ? "#fff" : "#18181B",
                    }}>
                      {dayUnread && <span title="Unread coach note" style={{ position: "absolute", top: -5, right: -5, width: 12, height: 12, borderRadius: "50%", background: "#DC2626", border: "2px solid #fff" }} />}
                      <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: 0.5, color: on ? "#FCD34D" : isToday ? "#B45309" : "#A1A1AA", height: 11 }}>{isToday ? "TODAY" : dayUnread ? "📝 NOTE" : ""}</div>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>
                        {st === "completed" ? "✓ " : st === "missed" ? "✗ " : ""}{wd}
                      </div>
                      <div style={{ fontSize: 10, opacity: 0.7, minHeight: 12 }}>{dated ? dt.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""}</div>
                    </button>
                  );
                })}
                <button onClick={() => setShowWholeWeek(!showWholeWeek)} style={{
                  flexShrink: 0, padding: "6px 10px", borderRadius: 10, cursor: "pointer", fontFamily: "inherit", fontSize: 11, fontWeight: 700,
                  border: showWholeWeek ? "2px solid #18181B" : "1px dashed #D4D4D8", background: showWholeWeek ? "#18181B" : "#fff", color: showWholeWeek ? "#fff" : "#71717A",
                }}>Whole<br />week</button>
              </div>
            );
          })()}
          </>
        );
      })()}

      {week && (() => {
        // Never render an empty week: if the chosen day is not in this week, show its default.
        const ids = (week.days || []).map(d => d.id);
        const shownId = ids.includes(activeDay) ? activeDay : defaultDayId(week, aw, aw === currentWeekIndex, prog.start_date);
        return week.days.filter(day => showWholeWeek || ids.length <= 1 || day.id === shownId);
      })().map(day => {
        const dayStatus = menu ? "" : (day.status || week.status || "");
        const weekLabel = week.label || "";
        const dayLabel = day.label || "";
        const normalize = (s) => (s || "").toLowerCase().replace(/[-–—]/g, " ").replace(/\s+/g, " ").trim();

        // STRICT: Only match logs for this exact week+day
        const scopedLogs = (logs || []).filter(l =>
          l.athlete_id === athlete.id && l.day_label === dayLabel && l.week_label === weekLabel
        );

        const blockLogMap = {};
        const usedIds = new Set();
        const matchByName = (log, block) => {
          const dn = getDisplayName(block, day.id);
          if (log.exercise_id && block.exerciseId && log.exercise_id === block.exerciseId) return true;
          if (log.exercise_name === dn) return true;
          if (block.exerciseName && log.exercise_name === block.exerciseName) return true;
          if (normalize(log.exercise_name) === normalize(dn)) return true;
          if (block.exerciseName && normalize(log.exercise_name) === normalize(block.exerciseName)) return true;
          return false;
        };

        day.blocks.forEach(block => {
          const m = scopedLogs.find(l => !usedIds.has(l.id) && matchByName(l, block));
          if (m) { blockLogMap[block.id] = m; usedIds.add(m.id); }
        });

        const isFocusDay = dayGlow === day.id;
        // This session's calendar date: "Last time" never reaches forward past it.
        const sessionDateISO = (() => {
          const today = localDateISO();
          if (menu) return today; // undated: "last time" is simply the last time
          const iso = scheduledSessionISO(week.label, aw, day.label, prog.start_date);
          return iso < today ? iso : today;
        })();
        return (
          // Wrapper carries the ref - Card is a plain function component and does not
          // forward refs.
          <div key={day.id} ref={isFocusDay ? focusDayRef : undefined} style={{ scrollMarginTop: 70 }}>
          <Card style={{ padding: isMobile ? 10 : 14, marginBottom: 10, overflow: "hidden", border: isFocusDay ? "3px solid #F59E0B" : dayStatus === "completed" ? "2px solid #16A34A" : dayStatus === "missed" ? "2px solid #DC2626" : "1px solid #E4E4E7", boxShadow: isFocusDay ? "0 0 0 5px rgba(245,158,11,.2)" : undefined, transition: "box-shadow .4s ease, border-color .4s ease", background: dayStatus === "missed" ? "#FEF2F218" : "#fff" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {dayStatus === "completed" && <span style={{ color: "#16A34A", fontWeight: 700, fontSize: 14 }}>✓</span>}
                {dayStatus === "missed" && <span style={{ color: "#DC2626", fontWeight: 700, fontSize: 14 }}>✗</span>}
                <h4 style={{ margin: 0, fontSize: 15 }}>{menu ? "The session" : day.label}
                  {hasSessionDate(day.label) && <span style={{ fontWeight: 400, fontSize: 12, color: "#71717A", marginLeft: 6 }}>
                    {sessionDate(week.label, aw, day.label, prog.start_date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                  </span>}
                </h4>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {dayStatus === "missed" && <span style={{ fontSize: 11, fontWeight: 600, color: "#DC2626" }}>Missed</span>}
                {dayStatus === "completed" && <span style={{ fontSize: 11, fontWeight: 600, color: "#16A34A" }}>Done</span>}
                <span style={{ fontSize: 11, color: "#A1A1AA" }}>
                  {day.blocks.length} exercises{(() => { const k = day.blocks.filter(b => MUST_LOG_CATS.has(b.category)).length; return k && !menu ? ` · ${k} to log` : ""; })()}
                </span>
              </div>
            </div>

            {/*
              Coach note, top of the session.

              It used to render at the very bottom, under every exercise, as a small amber
              box - easy to finish a session without ever scrolling to it. Now it is the first
              thing in the card and stays loud until the athlete taps "Got it". Once read it
              folds to one line they can reopen. Edit the note and it flags again.

              View As Athlete shows it exactly as the athlete sees it, with the button inert:
              reading the note is the athlete's acknowledgement, not the coach's.
            */}
            {(() => {
              const text = sharedNote(day);
              if (!text) return null;
              const preview = !addLog;
              // On the menu a note is just there to read: no badge, nothing to acknowledge.
              if (menu) return <div style={{ marginBottom: 10, padding: "11px 13px", background: "#FEF3C7", borderRadius: 10, fontSize: 14, lineHeight: 1.5, color: "#713F12", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{text}</div>;
              const unread = isNoteUnread(noteReads, prog.id, day);
              const read = noteReads[`${prog.id}:${day.id}`];
              if (!unread && !noteOpen[day.id]) {
                return (
                  <button onClick={() => setNoteOpen(prev => ({ ...prev, [day.id]: true }))} style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8, padding: "8px 10px", background: "#FFFBEB", border: "1px solid #FDE68A", borderRadius: 8, cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: "#92400E" }}>📝 Coach note for this session</span>
                    <span style={{ fontSize: 11, fontWeight: 600, color: "#16A34A", whiteSpace: "nowrap" }}>
                      ✓ Read{read?.read_at ? ` ${new Date(read.read_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""} · <span style={{ color: "#B45309", textDecoration: "underline" }}>Reopen</span>
                    </span>
                  </button>
                );
              }
              return (
                <div style={{ marginBottom: 10, padding: isMobile ? "10px 11px" : "12px 14px", background: "#FFFBEB", border: unread ? "2px solid #DC2626" : "1px solid #FDE68A", borderRadius: 10, boxShadow: unread ? "0 0 0 4px rgba(220,38,38,.12)" : undefined }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 800, color: unread ? "#991B1B" : "#92400E", textTransform: "uppercase", letterSpacing: 0.5 }}>
                      📝 {unread ? "Coach note · Read before you start" : "Coach note"}
                    </span>
                    {unread && <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 800, color: "#fff", background: "#DC2626", padding: "2px 7px", borderRadius: 999, letterSpacing: 0.5 }}>{read ? "UPDATED" : "NEW"}</span>}
                  </div>
                  <div style={{ fontSize: 14, color: "#78350F", whiteSpace: "pre-wrap", lineHeight: 1.5, wordBreak: "break-word" }}>{text}</div>
                  {unread ? (
                    <button disabled={preview || markingNote === day.id} onClick={() => acknowledgeNote(prog.id, day)} style={{ width: "100%", marginTop: 10, padding: "11px 12px", background: preview ? "#D4D4D8" : "#16A34A", color: "#fff", border: "none", borderRadius: 8, fontSize: 14, fontWeight: 700, cursor: preview ? "default" : "pointer", fontFamily: "inherit" }}>
                      {markingNote === day.id ? "Saving…" : preview ? "Got it (athlete taps this)" : "✓ Got it, I've read this"}
                    </button>
                  ) : (
                    <button onClick={() => setNoteOpen(prev => ({ ...prev, [day.id]: false }))} style={{ marginTop: 8, background: "none", border: "none", padding: 0, color: "#B45309", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Hide note</button>
                  )}
                </div>
              );
            })()}

            {/* Where are you training today? One pick re-writes every exercise in this session. */}
            {(() => {
              const dayOpts = EQUIP_OPTIONS.filter(o =>
                (day.blocks || []).some(b => { const e = exerciseFor(b); return e && e.variants && e.variants[o.value]; })
              );
              if (dayOpts.length <= 1 || menu?.where === "home") return null;
              const cur = tierForDay(day.id);
              const overridden = (day.blocks || []).filter(b => blockTier[b.id] && blockTier[b.id] !== cur).length;
              return (
                <div style={{ marginBottom: 8, padding: isMobile ? "8px 9px" : "9px 11px", background: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: 9 }}>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: "#64748B", textTransform: "uppercase", letterSpacing: ".07em" }}>
                      Where are you training today?
                    </span>
                    <span style={{ fontSize: 11, color: "#94A3B8" }}>Sets every exercise below</span>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                    {dayOpts.map(o => {
                      const active = cur === o.value;
                      return (
                        <button key={o.value} onClick={() => setDayTier(day, o.value)} style={{
                          padding: isMobile ? "6px 11px" : "5px 12px", borderRadius: 999,
                          border: active ? "2px solid #2563EB" : "1px solid #CBD5E1",
                          background: active ? "#2563EB" : "#fff",
                          color: active ? "#fff" : "#475569",
                          fontSize: 11.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit",
                        }}>{o.label}</button>
                      );
                    })}
                  </div>
                  {overridden > 0 && (
                    <div style={{ fontSize: 11, color: "#92400E", marginTop: 6 }}>
                      {overridden} exercise{overridden === 1 ? " is" : "s are"} swapped individually.{" "}
                      <button onClick={() => setDayTier(day, cur)} style={{ background: "none", border: "none", padding: 0, color: "#B45309", fontSize: 11, fontWeight: 700, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit" }}>
                        Reset all to {EQUIP_LABEL[cur] || cur}
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            {(() => { const wu = warmupForDay(day.label); if (!wu || !/hypertroph/i.test((prog && prog.name) || "")) return null; return (
              <details style={{ marginBottom: 8 }}>
                <summary style={{ cursor: "pointer", fontSize: 12, fontWeight: 700, color: "#1E3A8A" }}>🔥 Warm-up (8–10 min)</summary>
                <div style={{ marginTop: 6, padding: "8px 10px", background: "#EFF6FF", border: "1px solid #BFDBFE", borderRadius: 8, fontSize: 12, color: "#1E3A8A", lineHeight: 1.5 }}>
                  {wu}
                  <div style={{ marginTop: 6, color: "#52525B", fontStyle: "italic" }}>{WARMUP_NOTE}</div>
                </div>
              </details>
            ); })()}
            {day.blocks.map((block, bi) => {
              const cc = hidePillars ? null : colors[block.category];
              const videoUrl = getVideoUrl(block, day.id);
              const swapVideo = !!getSwapVideoUrl(block, day.id);
              const isOpen = expandedBlock === block.id;
              const result = blockResults[block.id] || {};
              const hasInput = result.sets || result.reps || result.load || result.rir;
              const loggedResult = blockLogMap[block.id] || null;
              // Effective values: user input > logged result > programmed value
              const effSets = result.sets ?? loggedResult?.sets ?? "";
              const effReps = result.reps ?? loggedResult?.reps ?? "";
              const effLoad = result.load ?? loggedResult?.load ?? "";
              const effRir = result.rir ?? loggedResult?.rir ?? "";
              const effNotes = result.notes ?? loggedResult?.notes ?? "";
              // A test block gets one unmistakable score box instead of a Load field
              // it shares with four other inputs. See lib/logging.js.
              const spec = scoreSpecFor(block);
              const sideVals = spec.sides ? parseSides(effLoad) : null;

              const exStatus = result.status ?? loggedResult?.exercise_status ?? null;
              const borderLeftColor = exStatus === "completed" ? "#16A34A" : exStatus === "missed" ? "#DC2626" : (cc?.bg || "#999");
              const bgColor = exStatus === "completed" ? "#F0FDF4" : exStatus === "missed" ? "#FEF2F2" : (cc?.light || "#F9FAFB");

              const isFocusBlock = blockGlow === block.id;
              // What they did last time on this movement, from a different session.
              const last = (NUDGE_CATS.has(block.category) || block.category === "COND")
                ? lastPerformance(logs, block, { displayName: getDisplayName(block, day.id), weekLabel: week.label, dayLabel: day.label, onOrBefore: sessionDateISO })
                : null;
              // The coach's last feedback on this movement from an earlier session (video
              // feedback, a reply to a log note, a comment). Shown on the row itself.
              const coachWord = (() => {
                const dn = getDisplayName(block, day.id);
                const { earlier } = buildMovementTopics({
                  athleteId: athlete.id, blockId: block.id,
                  names: [dn, block.exerciseName, getSubstitution(block, day.id)].filter(Boolean),
                  relatedNames: cuesForBlock(cues, block, dn).flatMap(c => c.exercise_names || []),
                  weekLabel: week.label, dayLabel: day.label,
                  comments: allComments, videos: videoSubs, logs, currentLogId: loggedResult?.id,
                });
                return latestCoachWords(earlier);
              })();
              const coachWordWhen = coachWord ? [shortWeek(coachWord.where), coachWord.at ? new Date(coachWord.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""].filter(Boolean).join(" · ") : "";
              const coachWordUnseen = coachWord ? coachWord.items.filter(i => !i.readAt) : [];
              const coachWordPreview = coachWord ? (coachWord.items.map(i => i.text).filter(Boolean).join("\n\n") || "Sent you a photo or clip. Tap to see it.") : "";
              const coachWordHasMedia = coachWord ? coachWord.items.some(i => i.media.length) : false;
              const clamp = (n) => ({ display: "-webkit-box", WebkitLineClamp: n, WebkitBoxOrient: "vertical", overflow: "hidden" });
              const gh = groupHeader(day.blocks, bi);
              const gTag = groupTag(day.blocks, bi);
              const inGroup = isInGroup(day.blocks, bi);
              return (
                <Fragment key={block.id}>
                {gh && (
                  <div style={{ margin: "10px 0 6px", padding: "8px 10px", background: gh.type === "superset" ? "#F5F3FF" : "#FFF7ED", border: `1px solid ${gh.type === "superset" ? "#C4B5FD" : "#FDBA74"}`, borderRadius: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 800, color: gh.type === "superset" ? "#5B21B6" : "#9A3412" }}>{gh.type === "superset" ? "\u21C4 " : "\u21BB "}{gh.title}</div>
                    <div style={{ fontSize: 11.5, color: "#3F3F46", marginTop: 2, lineHeight: 1.4 }}>{gh.how}</div>
                  </div>
                )}
                <div
                  key={block.id}
                  ref={isFocusBlock ? focusBlockRef : undefined}
                  style={{
                    background: bgColor,
                    border: isFocusBlock ? "2px solid #2563EB" : `1px solid ${cc?.border || "#E5E7EB"}`,
                    boxShadow: isFocusBlock ? "0 0 0 4px rgba(37,99,235,.15)" : undefined,
                    transition: "box-shadow .4s ease, border-color .4s ease",
                    borderRadius: 8, marginBottom: 6, marginLeft: inGroup ? 10 : 0,
                    borderLeft: `3px solid ${borderLeftColor}`,
                    overflow: "hidden", opacity: exStatus === "missed" ? 0.6 : 1,
                    scrollMarginTop: 70,
                  }}
                >
                  {/* Collapsed row */}
                  {/*
                    No per-exercise tick box.

                    Twenty-four of them per session asked the athlete to account for every
                    leg swing, which is not what any of this is for - and the one thing that
                    actually matters, a number against a lift, got no more emphasis than a
                    checkbox on a mobility drill. Attendance is now one decision at the foot
                    of the day; the only per-exercise cue left is the LOG IT pill, on the
                    movements whose numbers set the next load. A green dot still marks an
                    exercise that HAS a number, so progress through a session is visible.
                  */}
                  <div style={{ display: "flex", alignItems: "center", padding: "8px 8px", gap: 6 }}>
                    <div onClick={() => setExpandedBlock(isOpen ? null : block.id)} style={{ display: "flex", alignItems: "center", flex: 1, minWidth: 0, cursor: "pointer", gap: 6 }}>
                      {!hidePillars && <Badge color={cc?.bg || "#999"}>{block.category}</Badge>}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {gTag && <div style={{ fontSize: 10, fontWeight: 800, color: (block.groupType || "circuit") === "superset" ? "#6D28D9" : "#C2410C", letterSpacing: 0.3, textTransform: "uppercase" }}>{gTag}</div>}
                        <div style={{ fontWeight: 600, fontSize: 13, lineHeight: 1.3, textDecoration: exStatus === "missed" ? "line-through" : "none", wordBreak: "break-word" }}>{getDisplayName(block, day.id)}{(block.progress === "new" || block.progress === "prog") && <> <ProgressTag value={block.progress} /></>}</div>
                        {!isOpen && cuesForBlock(cues, block, getDisplayName(block, day.id)).length > 0 && (
                          <div style={{ fontSize: 11, color: "#B45309", fontWeight: 700, marginTop: 1 }}>★ Coach cue: tap to read before you start</div>
                        )}
                        {(() => {
                          // Equipment swap shown UNDER the prescription, never instead of it.
                          const sub = getSubstitution(block, day.id);
                          if (!sub) return null;
                          return <div style={{ fontSize: 11.5, color: "#B45309", lineHeight: 1.35, marginTop: 2, wordBreak: "break-word" }}>↳ {sub}</div>;
                        })()}
                        {!isOpen && <div style={{ fontSize: 11, color: "#71717A" }}>{[block.sets && block.reps ? `${block.sets}×${block.reps}` : null, block.load ? `@ ${block.load}` : null].filter(Boolean).join(" ") || ""}</div>}
                        {!isOpen && last && <div style={{ fontSize: 11, color: "#1D4ED8", fontWeight: 600 }}>Last time: {describeLog(last)}</div>}
                        {/*
                          Exercise notes on the row, no tap needed. The coach's note for this
                          exercise, and his feedback from the last time this movement was done.
                          Both used to sit inside the expanded card (the feedback two levels
                          down, under "Earlier on this movement"), so most sessions went by
                          without them being read. Clamped here; full text when opened.
                        */}
                        {!isOpen && block.notes && (
                          <div style={{ fontSize: 12, color: "#3F3F46", lineHeight: 1.4, marginTop: 3, wordBreak: "break-word", ...clamp(2) }}>
                            <span style={{ fontWeight: 700, color: "#92400E" }}>📝 </span>{block.notes}
                          </div>
                        )}
                        {!isOpen && coachWord && (
                          <div style={{ marginTop: 4, padding: "5px 8px", background: "#EFF6FF", borderLeft: "3px solid #2563EB", borderRadius: 6 }}>
                            <div style={{ fontSize: 10, fontWeight: 800, color: "#1E40AF", textTransform: "uppercase", letterSpacing: 0.4 }}>💬 Coach, last time{coachWordWhen ? ` · ${coachWordWhen}` : ""}{coachWordUnseen.length > 0 && <span style={{ marginLeft: 6, color: "#fff", background: "#DC2626", borderRadius: 999, padding: "0 6px", letterSpacing: 0 }}>NEW</span>}</div>
                            <div style={{ fontSize: 12, color: "#1E3A8A", lineHeight: 1.4, marginTop: 1, wordBreak: "break-word", whiteSpace: "pre-wrap", ...clamp(3) }}>{coachWordPreview}</div>
                            {coachWordHasMedia && <div style={{ fontSize: 11, color: "#1E40AF", marginTop: 2, fontWeight: 700 }}>📷 Includes a photo or clip. Tap to see it.</div>}
                          </div>
                        )}
                      </div>
                      {hasInput && <span style={{ width: 7, height: 7, borderRadius: 4, background: "#16A34A", flexShrink: 0 }} />}
                      {!hasInput && loggedResult && <span style={{ width: 7, height: 7, borderRadius: 4, background: "#16A34A", flexShrink: 0 }} />}
                      {/*
                        A lift or a measurable power effort with nothing against it.
                        NUDGE_CATS, not MUST_LOG_CATS: power work still gets the pill in front
                        of the athlete at the moment he could log it, it just no longer raises
                        a session-level alert to the coach on its own.
                      */}
                      {!menu && NUDGE_CATS.has(block.category) && !hasInput &&
                        !(loggedResult && ((loggedResult.load || "") !== "" || (loggedResult.sets || "") !== "" || (loggedResult.rir || "") !== "" || (loggedResult.rpe || "") !== "")) && (
                        <span style={{
                          fontSize: 10, fontWeight: 800, color: "#fff",
                          // STR and FIN are the ones the coach chases; PWR is a nice-to-have.
                          // Same pill, quieter colour, so the athlete can tell them apart at a glance.
                          background: MUST_LOG_CATS.has(block.category) ? "#DC2626" : "#F59E0B",
                          padding: "2px 7px", borderRadius: 999, flexShrink: 0, whiteSpace: "nowrap",
                          letterSpacing: 0.3,
                        }}>
                          {block.category === "PWR" ? "MEASURE" : "LOG IT"}
                        </span>
                      )}
                      {videoUrl && <button onClick={e => { e.stopPropagation(); setExpandedBlock(block.id); setShowDemo(block.id); }} aria-label="Play demo" style={{ fontSize: 10, color: "#fff", background: "#2563EB", border: "none", fontWeight: 700, padding: "2px 7px", borderRadius: 999, flexShrink: 0, cursor: "pointer", fontFamily: "inherit" }}>▶</button>}
                      <span style={{ fontSize: 10, color: "#A1A1AA", transform: isOpen ? "rotate(180deg)" : "none", transition: "transform .15s", flexShrink: 0 }}>▼</span>
                    </div>
                  </div>

                  {/* Expanded */}
                  {isOpen && (
                    <div style={{ padding: "0 8px 10px", borderTop: `1px solid ${cc?.border || "#E4E4E7"}` }}>
                      {coachWord && (
                        <CoachLastTime words={coachWord} when={coachWordWhen} readOnly={readOnly} />
                      )}
                      {/* Equipment options — athlete picks what they have today */}
                      {(() => {
                        const exo = exerciseFor(block);
                        if (!exo || !exo.variants) return null;
                        const dayCur = tierForDay(day.id);
                        const cur = tierFor(block, day.id);
                        const opts = EQUIP_OPTIONS.filter(o => exo.variants[o.value]);
                        if (opts.length <= 1 || menu?.where === "home") return null;
                        const isOverride = !!blockTier[block.id] && blockTier[block.id] !== dayCur;
                        return (
                          <details style={{ marginTop: 8 }} open={isOverride}>
                            <summary style={{ cursor: "pointer", fontSize: 11, fontWeight: 700, color: isOverride ? "#B45309" : "#71717A", listStyle: "revert" }}>
                              {isOverride ? `Swapped — ${EQUIP_LABEL[cur] || cur}` : "Swap just this exercise"}
                            </summary>
                            <div style={{ marginTop: 6, padding: "8px", background: "#fff", border: `1px solid ${isOverride ? "#FDE68A" : "#E4E4E7"}`, borderRadius: 8 }}>
                              <div style={{ fontSize: 10.5, color: "#71717A", marginBottom: 6, lineHeight: 1.45 }}>
                                Your day is set to <b>{EQUIP_LABEL[dayCur] || dayCur}</b>. Change this one only if a single piece of kit is unavailable.
                              </div>
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                                {opts.map(o => {
                                  const active = cur === o.value;
                                  return (
                                    <button key={o.value} onClick={() => (o.value === dayCur ? clearTier(block.id) : setTier(block.id, o.value))} style={{ padding: "4px 10px", borderRadius: 999, border: active ? "2px solid #2563EB" : "1px solid #D4D4D8", background: active ? "#EFF6FF" : "#fff", color: active ? "#1E3A8A" : "#52525B", fontSize: 11, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
                                      {o.label}{o.value === dayCur ? " ·" : ""}
                                    </button>
                                  );
                                })}
                              </div>
                              <div style={{ fontSize: 13, color: "#18181B", marginTop: 6, fontWeight: 600 }}>{exo.variants[cur] || exo.name}</div>
                              {isOverride && (
                                <button onClick={() => clearTier(block.id)} style={{ marginTop: 6, background: "none", border: "none", padding: 0, color: "#B45309", fontSize: 11, fontWeight: 700, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit" }}>
                                  Back to {EQUIP_LABEL[dayCur] || dayCur}
                                </button>
                              )}
                            </div>
                          </details>
                        );
                      })()}
                      {/* Programmed values */}
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4, marginTop: 8 }}>
                        {block.sets && <div><div style={{ fontSize: 9, color: "#71717A", fontWeight: 700 }}>SETS</div><div style={{ fontSize: 16, fontWeight: 700 }}>{block.sets}</div></div>}
                        {block.reps && <div><div style={{ fontSize: 9, color: "#71717A", fontWeight: 700 }}>REPS</div><div style={{ fontSize: 16, fontWeight: 700 }}>{block.reps}</div></div>}
                        {block.load && <div><div style={{ fontSize: 9, color: "#71717A", fontWeight: 700 }}>LOAD</div><div style={{ fontSize: 16, fontWeight: 700 }}>{block.load}</div></div>}
                      </div>
                      {(block.tempo || block.rest) && (
                        <div style={{ display: "flex", gap: 12, marginTop: 4, fontSize: 12, flexWrap: "wrap" }}>
                          {block.tempo && <span style={{ color: "#71717A" }}>Tempo: <b>{block.tempo}</b></span>}
                          {block.rest && <span style={{ color: "#71717A" }}>Rest: <b>{block.rest}s</b></span>}
                        </div>
                      )}
                      {(() => {
                        // Tempo in words, so "3-0-1" means something to a 14-year-old.
                        const t = explainTempo(block.tempo);
                        if (!t) return null;
                        return <div style={{ fontSize: 11.5, color: "#0F766E", marginTop: 2, lineHeight: 1.4 }}>⏱ {t.sentence}</div>;
                      })()}
                      {/*
                        The athlete cue comes first: one or two lines, the thing to think about
                        mid-set. The coach's full note (which can include set-up meant for the
                        coach) is behind a tap. block.coachNote is never rendered here.
                      */}
                      {cuesForBlock(cues, block, getDisplayName(block, day.id)).map(c => {
                        const src = (videoSubs || []).find(v => v.id === c.source_video_id);
                        return (
                          <div key={c.id} style={{ marginTop: 8, padding: "8px 10px", background: "#FFFBEB", border: "1px solid #FCD34D", borderLeft: "4px solid #F59E0B", borderRadius: 8 }}>
                            <div style={{ fontSize: 10, fontWeight: 800, color: "#B45309", textTransform: "uppercase", letterSpacing: 0.5 }}>★ Coach cue{c.source_label ? ` · from your ${c.source_label} video` : ""}</div>
                            <div style={{ fontSize: 14, color: "#78350F", fontWeight: 700, lineHeight: 1.45, marginTop: 2, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{c.cue}</div>
                            {(src?.coach_feedback || mediaList(src?.coach_feedback_media).length > 0) && (
                              <details style={{ marginTop: 4 }}>
                                <summary style={{ cursor: "pointer", fontSize: 11.5, fontWeight: 700, color: "#92400E" }}>Full video feedback{mediaList(src.coach_feedback_media).length ? " 📎" : ""}</summary>
                                {src.coach_feedback && <div style={{ marginTop: 4, fontSize: 12, color: "#52525B", whiteSpace: "pre-wrap", lineHeight: 1.45, wordBreak: "break-word" }}>{src.coach_feedback}</div>}
                                <AttachmentDisplay media={src.coach_feedback_media} size={64} />
                              </details>
                            )}
                          </div>
                        );
                      })}
                      {block.cue && (
                        <div style={{ marginTop: 8, padding: "8px 10px", background: "#EFF6FF", border: "1px solid #BFDBFE", borderRadius: 8, fontSize: 13.5, color: "#1E3A8A", fontWeight: 600, lineHeight: 1.45, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                          {block.cue}
                        </div>
                      )}
                      {block.notes && (block.cue ? (
                        <details style={{ marginTop: 6 }}>
                          <summary style={{ cursor: "pointer", fontSize: 11.5, fontWeight: 700, color: "#71717A" }}>Coach's full notes</summary>
                          <div style={{ marginTop: 4, padding: "6px 8px", background: "#fff", borderRadius: 6, border: "1px solid #E4E4E7", fontSize: 12, color: "#52525B", whiteSpace: "pre-wrap", lineHeight: 1.45, wordBreak: "break-word" }}>{block.notes}</div>
                        </details>
                      ) : (
                        <div style={{ marginTop: 8, padding: "8px 10px", background: "#FFFBEB", border: "1px solid #FDE68A", borderRadius: 8 }}>
                          <div style={{ fontSize: 10, fontWeight: 800, color: "#92400E", textTransform: "uppercase", letterSpacing: 0.5 }}>📝 Coach's note</div>
                          <div style={{ fontSize: 13.5, color: "#78350F", lineHeight: 1.5, marginTop: 2, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{block.notes}</div>
                        </div>
                      ))}
                      {videoUrl && (showDemo === block.id ? (
                        <div>
                          <VideoPlayer url={videoUrl} title={swapVideo ? getSubstitution(block, day.id) : getDisplayName(block, day.id)} compact={isMobile} />
                          <button onClick={() => setShowDemo(null)} style={{ display: "block", marginTop: 4, background: "none", border: "none", padding: 0, color: "#71717A", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>Hide demo</button>
                        </div>
                      ) : (
                        <button onClick={() => setShowDemo(block.id)} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "#fff", background: "#2563EB", border: "none", fontWeight: 700, padding: "6px 14px", borderRadius: 999, marginTop: 8, cursor: "pointer", fontFamily: "inherit" }}>{swapVideo ? "▶ Watch swap demo" : "▶ Watch demo"}</button>
                      ))}

                      {/* Log / Edit inputs */}
                      <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px dashed #D4D4D8" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                          <span style={{ fontSize: 10, fontWeight: 700, color: loggedResult ? "#16A34A" : "#71717A", textTransform: "uppercase", letterSpacing: 0.5 }}>
                            {loggedResult ? "Your Results" : "Log Your Results"}
                          </span>
                          {/* He should be able to see each number land, not trust that it did. */}
                          {saveState[block.id] === "saving" && <span style={{ fontSize: 10, color: "#A1A1AA", fontWeight: 600 }}>Saving…</span>}
                          {saveState[block.id] === "saved" && <span style={{ fontSize: 10, color: "#16A34A", fontWeight: 700 }}>✓ Saved</span>}
                          {saveState[block.id] === "error" && <span style={{ fontSize: 10, color: "#DC2626", fontWeight: 700 }}>Not saved — check signal</span>}
                        </div>
                        {last && (
                          <div style={{ marginBottom: 8, padding: "6px 9px", borderRadius: 7, background: "#F1F5F9", border: "1px solid #E2E8F0", fontSize: 12, color: "#334155" }}>
                            <b>Last time</b> <span style={{ color: "#64748B" }}>({shortDate(last.date)})</span>: <b style={{ color: "#0F172A" }}>{describeLog(last)}</b>
                            {last.notes ? <div style={{ fontSize: 11, color: "#64748B", marginTop: 2, fontStyle: "italic" }}>"{last.notes}"</div> : null}
                          </div>
                        )}
                        {/* THE SCORE. On a test block this is the only place the number
                            goes, it says what unit it is in, and a two-sided test gets two
                            boxes so the sides can never collapse into one string. */}
                        {spec.isTest && !spec.sides && (
                          <ScoreField unit={spec.unit} value={effLoad}
                            onChange={e => updateResult(block.id, "load", e.target.value, block, day, week.label)}
                            onBlur={() => flushSave(block, day, week.label)} />
                        )}
                        {spec.isTest && spec.sides && (
                          <SideScoreField unit={spec.unit} left={sideVals.left} right={sideVals.right} raw={sideVals.raw}
                            onLeft={e => updateResult(block.id, "load", formatSides(e.target.value, sideVals.right), block, day, week.label)}
                            onRight={e => updateResult(block.id, "load", formatSides(sideVals.left, e.target.value), block, day, week.label)}
                            onBlur={() => flushSave(block, day, week.label)} />
                        )}
                        {/* Conditioning: one score box that asks for the right thing (rounds + reps
                            for an AMRAP, time for a for-time piece). Same `load` column as before. */}
                        {spec.isCond && (
                          <ScoreField label="Score" unit={spec.unit} value={effLoad} placeholder={spec.placeholder} inputMode="text"
                            onChange={e => updateResult(block.id, "load", e.target.value, block, day, week.label)}
                            onBlur={() => flushSave(block, day, week.label)} />
                        )}
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                          {!spec.isCond && <label style={{ fontSize: 10, color: "#71717A" }}>Sets<input type="number" value={effSets} onChange={e => updateResult(block.id, "sets", e.target.value, block, day, week.label)} onBlur={() => flushSave(block, day, week.label)} placeholder={block.sets || ""} style={inputStyle} /></label>}
                          {!spec.isCond && <label style={{ fontSize: 10, color: "#71717A" }}>Reps<AutoGrow singleLine value={effReps} onChange={e => updateResult(block.id, "reps", e.target.value, block, day, week.label)} onBlur={() => flushSave(block, day, week.label)} placeholder={block.reps || ""} style={inputStyle} /></label>}
                          {!spec.isTest && !spec.isCond && (
                            <label style={{ fontSize: 10, color: "#71717A" }}>{spec.label}{spec.unit ? ` (${spec.unit})` : ""}<AutoGrow singleLine value={effLoad} onChange={e => updateResult(block.id, "load", e.target.value, block, day, week.label)} onBlur={() => flushSave(block, day, week.label)} placeholder={block.category === "PWR" ? (block.load || "e.g. 30in box, 7ft") : (block.load || spec.unit || "lbs")} style={inputStyle} /></label>
                          )}
                          {/* Effort is RIR: clean-form reps left. It means nothing on a conditioning piece or a
                              max test, so those blocks don't ask for it. */}
                          {!spec.isCond && !spec.isTest && (
                            <label style={{ fontSize: 10, color: "#71717A" }} title="Reps in reserve: how many more clean reps you could have done">RIR (reps left)<AutoGrow singleLine value={effRir} onChange={e => updateResult(block.id, "rir", e.target.value, block, day, week.label)} onBlur={() => flushSave(block, day, week.label)} placeholder={RIR_PLACEHOLDER} style={inputStyle} /></label>
                          )}
                        </div>
                        <label style={{ fontSize: 10, color: "#71717A", display: "block", marginTop: 6 }}>Notes<AutoGrow value={effNotes} onChange={e => updateResult(block.id, "notes", e.target.value, block, day, week.label)} onBlur={() => flushSave(block, day, week.label)} placeholder="How did it feel?" style={inputStyle} /></label>
                        {loggedResult && <div style={{ fontSize: 10, color: "#A1A1AA", marginTop: 4 }}>Logged {new Date(loggedResult.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}</div>}
                        {/* The coach's answer to a note left here now sits in the conversation
                            below, where the athlete can reply to it. */}
                      </div>

                      {/* Conversation with the coach about this exercise */}
                      {canPersist && (
                        <ExerciseThread
                          athleteId={athlete.id}
                          programId={prog?.id}
                          weekLabel={week.label}
                          dayLabel={day.label}
                          dayId={day.id}
                          blockId={block.id}
                          exerciseName={getDisplayName(block, day.id)}
                          role="athlete"
                          authorName={athlete.name}
                          compact
                          autoOpen={focusBlockId === block.id}
                          names={[block.exerciseName, getSubstitution(block, day.id)].filter(Boolean)}
                          relatedNames={cuesForBlock(cues, block, getDisplayName(block, day.id)).flatMap(c => c.exercise_names || [])}
                          comments={allComments}
                          videos={videoSubs}
                          logs={logs}
                          currentLogId={loggedResult?.id}
                          onChanged={reloadComments}
                        />
                      )}

                      {/*
                        Film this set. One tap opens the camera; an optional question goes with
                        the clip, and the clip carries which session and exercise it came from
                        so the coach's answer lands back here.
                      */}
                      {addVideoSub && (
                        <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px dashed #D4D4D8" }}>
                          {videoSuccess === block.id ? (
                            <div style={{ background: "#F0FDF4", padding: "8px 10px", borderRadius: 6, fontSize: 12, color: "#16A34A", fontWeight: 600, textAlign: "center" }}>✓ Sent to your coach. Their feedback will show up right here.</div>
                          ) : uploadingVideo === block.id ? (
                            <div style={{ background: "#EFF6FF", padding: "8px 10px", borderRadius: 6, fontSize: 12, color: "#2563EB", fontWeight: 600, textAlign: "center" }}>{uploadPct != null ? `Uploading ${uploadPct}%` : "Uploading…"} keep the app open</div>
                          ) : filmOpen !== block.id ? (
                            <button onClick={() => setFilmOpen(block.id)} style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "10px", border: "1px dashed #BFDBFE", borderRadius: 8, background: "#F8FAFF", cursor: "pointer", fontSize: 13, fontWeight: 700, color: "#2563EB", fontFamily: "inherit" }}>
                              <span>🎥</span> Film this set for your coach
                            </button>
                          ) : (
                            <div style={{ padding: 10, border: "1px solid #BFDBFE", borderRadius: 8, background: "#F8FAFF" }}>
                              <label style={{ fontSize: 11, fontWeight: 700, color: "#1E3A8A", display: "block" }}>What should your coach look at? <span style={{ fontWeight: 500, color: "#64748B" }}>(optional)</span>
                                <AutoGrow value={filmQuestion[block.id] || ""} onChange={e => setFilmQuestion(prev => ({ ...prev, [block.id]: e.target.value }))} placeholder="e.g. Is my back staying flat at the bottom?" style={{ ...inputStyle, marginTop: 4, background: "#fff" }} />
                              </label>
                              <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                                <label style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "10px", borderRadius: 8, background: "#2563EB", color: "#fff", cursor: "pointer", fontSize: 13, fontWeight: 700 }}>
                                  🎥 Record or choose video
                                  <input type="file" accept="video/*" onChange={e => { const inp = e.target; const f = inp.files?.[0]; if (f) handleVideoUpload(f, block, day, week.label).finally(() => { inp.value = ""; }); }} style={{ display: "none" }} />
                                </label>
                                <button onClick={() => setFilmOpen(null)} style={{ padding: "10px 12px", borderRadius: 8, border: "1px solid #E4E4E7", background: "#fff", color: "#71717A", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>Cancel</button>
                              </div>
                              <div style={{ fontSize: 10.5, color: "#64748B", marginTop: 6 }}>Side-on, whole body in frame. Under 100 MB (about a minute).</div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Previous video submissions for this exercise */}
                      {(() => {
                        const exName = getDisplayName(block, day.id);
                        // Filmed from this exact block, or (older clips with no block) same movement.
                        const exVideos = (videoSubs || []).filter(v => v.block_id ? v.block_id === block.id : v.exercise_name === exName);
                        if (exVideos.length === 0) return null;
                        const statusColors = { pending: { bg: "#FFF7ED", color: "#F97316", label: "Pending Review" }, reviewed: { bg: "#F0FDF4", color: "#16A34A", label: "Reviewed ✓" }, "needs-work": { bg: "#FEF2F2", color: "#DC2626", label: "Needs Work" } };
                        return (
                          <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px dashed #D4D4D8" }}>
                            <div style={{ fontSize: 10, fontWeight: 700, color: "#71717A", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>My Submissions ({exVideos.length})</div>
                            {exVideos.map(v => {
                              const sc = statusColors[v.status] || statusColors.pending;
                              return (
                                <div key={v.id} style={{ padding: "8px", background: "#F9FAFB", borderRadius: 8, border: "1px solid #E4E4E7", marginBottom: 6 }}>
                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                                    <MediaLink url={v.video_url} title={v.exercise_name} style={{ fontSize: 12, color: "#2563EB", fontWeight: 600, textDecoration: "none" }}>▶ Watch Video</MediaLink>
                                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                                      <span style={{ fontSize: 10, fontWeight: 600, color: sc.color, background: sc.bg, padding: "2px 8px", borderRadius: 4 }}>{sc.label}</span>
                                      {deleteVideoSub && <button onClick={() => deleteVideoSub(v.id)} style={{ background: "none", border: "none", cursor: "pointer", color: "#D4D4D8", fontSize: 14 }} title="Delete video">✕</button>}
                                    </div>
                                  </div>
                                  <div style={{ fontSize: 11, color: "#A1A1AA" }}>
                                    {new Date(v.date || v.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                                  </div>
                                  {(v.coach_feedback || mediaList(v.coach_feedback_media).length > 0) && (
                                    <div style={{ marginTop: 3, fontSize: 11, color: "#15803D", fontWeight: 600 }}>Feedback and replies are in the conversation above ↑</div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
                </Fragment>
              );
            })}

            {/* Shared coach note now renders at the top of the session - see above. */}

            {/*
              The key numbers, not every number.

              This strip used to count all 24 blocks in a session, which was fair when the
              athlete ticked each one. Now that they only type where numbers are wanted,
              "3 of 24" would be what a well-logged session looks like and would read as
              failure. It counts the lifts and finishers - the LOG IT movements - so
              finishing it is both achievable and the thing the coach actually needs.
            */}
            {!menu && day.blocks.length > 0 && dayStatus !== "missed" && (() => {
              const { done, total, complete } = mustLogProgress(day, blockLogMap);
              if (total === 0) return null;
              const pct = Math.round((done / total) * 100);
              return (
                <div style={{ marginTop: 8, padding: "7px 10px", borderRadius: 8, background: complete ? "#F0FDF4" : "#FFFBEB", border: `1px solid ${complete ? "#BBF7D0" : "#FDE68A"}` }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: complete ? "#16A34A" : "#92400E" }}>
                      {complete ? "✓ Key numbers all in" : `Key numbers: ${done} of ${total}`}
                    </span>
                    {!complete && <span style={{ fontSize: 11, color: "#92400E" }}>These set your next loads</span>}
                  </div>
                  <div style={{ marginTop: 5, height: 5, borderRadius: 3, background: "#E4E4E7", overflow: "hidden" }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: complete ? "#16A34A" : "#F59E0B", transition: "width .3s ease" }} />
                  </div>
                </div>
              );
            })()}

            {/*
              Attendance: one decision for the whole session.

              Showing up is the thing worth recording, and it should cost one tap, not
              twenty-four. Same field the coach writes from their own view (`day.status` in
              the program JSON), so both sides see one answer rather than two accounts of
              the same session. Tapping the state it is already in clears it - the coach's
              buttons behave the same way, and an athlete who taps Missed by mistake needs
              a way back.

              Numbers are already saved by the time this is pressed: they autosave as they
              are typed. Any block still inside its debounce window is flushed first, so
              a number typed a second before the tap is not lost.

              Shown in View As Athlete too, disabled. A preview that hides a control is not
              a preview - the coach opens this to see what the athlete sees, and the athlete
              sees these. They stay inert there because attendance is the athlete's answer,
              and the coach already has their own Completed/Missed on the same day in
              Programs.js, writing the same field.
            */}
            {menu && <BankButton menu={menu} disabled={!addLog} />}
            {!menu && day.blocks.length > 0 && (() => {
              const preview = !addLog;
              const busy = submitting === day.id;
              const dim = busy || preview;
              return (
                <div style={{ marginTop: 6 }}>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      onClick={() => { if (!preview) setDayStatus(day, week.label, "completed"); }}
                      disabled={dim}
                      style={{
                        flex: 2, padding: "12px 10px", borderRadius: 8, fontSize: 14, fontWeight: 700,
                        fontFamily: "inherit", cursor: dim ? "default" : "pointer",
                        border: dayStatus === "completed" ? "2px solid #16A34A" : "none",
                        background: dayStatus === "completed" ? "#F0FDF4" : "#18181B",
                        color: dayStatus === "completed" ? "#16A34A" : "#fff",
                        opacity: dim ? 0.5 : 1,
                      }}
                    >
                      {busy ? "Saving…" : dayStatus === "completed" ? "✓ Completed" : "Mark completed"}
                    </button>
                    <button
                      onClick={() => { if (!preview) setDayStatus(day, week.label, "missed"); }}
                      disabled={dim}
                      style={{
                        flex: 1, padding: "12px 10px", borderRadius: 8, fontSize: 14, fontWeight: 700,
                        fontFamily: "inherit", cursor: dim ? "default" : "pointer",
                        border: dayStatus === "missed" ? "2px solid #DC2626" : "1px solid #E4E4E7",
                        background: dayStatus === "missed" ? "#FEF2F2" : "#fff",
                        color: dayStatus === "missed" ? "#DC2626" : "#71717A",
                        opacity: dim ? 0.5 : 1,
                      }}
                    >
                      {dayStatus === "missed" ? "✗ Missed" : "Missed"}
                    </button>
                  </div>
                  {preview && (
                    <div style={{ marginTop: 4, fontSize: 11, color: "#A1A1AA", textAlign: "center" }}>
                      Preview — the athlete taps these. Mark attendance from the program view.
                    </div>
                  )}
                </div>
              );
            })()}
          </Card>
          </div>
        );
      })}

      {/* Weekly Recap from coach */}
      {week.coachRecap && (
        <div style={{ marginTop: 12, padding: "12px 14px", background: "#EFF6FF", borderRadius: 10, border: "1px solid #BFDBFE" }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#1E40AF", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 }}>📋 Weekly Recap</div>
          <div style={{ fontSize: 13, color: "#1E3A5F", whiteSpace: "pre-wrap", lineHeight: 1.5 }}>{week.coachRecap}</div>
        </div>
      )}
    </div>
  );
}

// The only button at the end of a menu session. There is no "missed" to choose.
function BankButton({ menu, disabled }) {
  const [busy, setBusy] = useState(false);
  const tap = async () => {
    setBusy(true);
    try { await menu.onBank(); } catch (e) {
      console.error("bank session failed", e);
      setBusy(false);
      window.alert("Could not save that. Your numbers are safe, please try again.");
    }
  };
  return (
    <div style={{ marginTop: 10 }}>
      <button type="button" disabled={disabled || busy} onClick={tap} style={{ width: "100%", minHeight: 54, border: "none", borderRadius: 12, background: "#15803D", color: "#fff", fontSize: 16, fontWeight: 700, fontFamily: "inherit", cursor: "pointer", opacity: disabled || busy ? 0.6 : 1 }}>
        {busy ? "Saving…" : menu.done ? "Banked. See your Winter Log" : "Done, bank it"}
      </button>
      <p style={{ margin: "10px 0 0", fontSize: 13, lineHeight: 1.45, color: "#52525B", textAlign: "center" }}>Logging is optional. The date saves by itself, and everything you log is in your Winter Log.</p>
    </div>
  );
}

function MyLogs({ logs, colors, cats, isMobile, deleteLog, deleteDayLogs }) {
  const [expandedDay, setExpandedDay] = useState(null);
  const [expandedExercise, setExpandedExercise] = useState(null);

  const formatDate = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

  // Group logs by date + day_label + week_label
  const grouped = {};
  logs.forEach(l => {
    const key = `${l.date}-${l.day_label || ""}-${l.week_label || ""}`;
    if (!grouped[key]) { grouped[key] = { date: l.date, week_label: l.week_label || "", day_label: l.day_label || "", entries: [], categories: new Set(), rooms: new Set() }; }
    grouped[key].entries.push(l);
    if (l.equipment_tier) grouped[key].rooms.add(l.equipment_tier);
    if (l.category) grouped[key].categories.add(l.category);
  });
  // Deduplicate: keep most recent per exercise within each day
  Object.values(grouped).forEach(day => {
    const seen = {};
    const deduped = [];
    day.entries.sort((a, b) => new Date(b.logged_at || b.date) - new Date(a.logged_at || a.date));
    day.entries.forEach(l => {
      const norm = (l.exercise_name || "").toLowerCase().replace(/[-–—]/g, " ").replace(/\s+/g, " ").trim();
      if (!seen[norm]) { seen[norm] = true; deduped.push(l); }
    });
    day.entries = deduped;
  });
  const sortedDays = Object.values(grouped).sort((a, b) => new Date(b.date) - new Date(a.date));

  return (
    <div>
      <h2 style={{ margin: "0 0 20px", fontSize: isMobile ? 22 : 28, fontFamily: "'Space Mono', monospace" }}>Completed Workouts</h2>
      {sortedDays.length === 0 ? <EmptyState icon="◇" title="No completed workouts yet" sub="Log your first workout to see it here." /> : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {sortedDays.map(day => {
            const isExpanded = expandedDay === `${day.date}-${day.day_label}`;
            const catArray = Array.from(day.categories);
            return (
              <Card key={`${day.date}-${day.day_label}`} style={{ padding: 0, overflow: "hidden" }}>
                <div onClick={() => { setExpandedDay(isExpanded ? null : `${day.date}-${day.day_label}`); setExpandedExercise(null); }} style={{ padding: "12px 16px", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", background: isExpanded ? "#F9FAFB" : "#fff", borderBottom: isExpanded ? "1px solid #E4E4E7" : "none" }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontWeight: 600, fontSize: 14 }}>{formatDate(day.date)}</span>
                      {(day.week_label || day.day_label) && (
                        <span style={{ fontSize: 11, fontWeight: 700, color: "#F97316", background: "#FFF7ED", padding: "1px 8px", borderRadius: 4 }}>
                          {day.week_label ? day.week_label.replace(/WEEK\s*/i, "W").split("—")[0].trim() : ""}{day.day_label ? ` ${day.day_label}` : ""}
                        </span>
                      )}
                      {(() => {
                        const rooms = Array.from(day.rooms || []).map(roomLabel).filter(Boolean);
                        if (!rooms.length) return null;
                        return <span style={{ fontSize: 11, fontWeight: 700, color: "#0F766E", background: "#F0FDFA", border: "1px solid #99F6E4", padding: "1px 8px", borderRadius: 4 }}>{rooms.join(" \u00b7 ")}</span>;
                      })()}
                    </div>
                    <div style={{ fontSize: 12, color: "#71717A", marginTop: 2 }}>{day.entries.length} exercise{day.entries.length !== 1 ? "s" : ""}</div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {catArray.map(c => <Badge key={c} color={colors[c]?.bg || "#71717A"}>{c}</Badge>)}
                    <span style={{ fontSize: 16, color: "#A1A1AA", transform: isExpanded ? "rotate(180deg)" : "none", transition: "transform .2s" }}>▼</span>
                  </div>
                </div>
                {isExpanded && (
                  <div style={{ padding: "8px 16px 14px" }}>
                    {(cats || Object.keys(colors)).filter(c => day.entries.some(e => e.category === c)).map(cat => {
                      const cc = colors[cat];
                      return (
                        <div key={cat} style={{ marginBottom: 10 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                            <div style={{ width: 4, height: 14, borderRadius: 2, background: cc?.bg || "#999" }} />
                            <span style={{ fontSize: 11, fontWeight: 700, color: cc?.text || "#52525B", textTransform: "uppercase", letterSpacing: 0.5 }}>{cat}</span>
                          </div>
                          {day.entries.filter(e => e.category === cat).map(l => {
                            const isExOpen = expandedExercise === l.id;
                            return (
                              <div key={l.id} style={{ marginBottom: 2 }}>
                                <div
                                  onClick={(e) => { e.stopPropagation(); setExpandedExercise(isExOpen ? null : l.id); }}
                                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0 6px 12px", borderBottom: "1px solid #F4F4F5", gap: 8, cursor: "pointer" }}
                                >
                                  <div style={{ flex: 1 }}>
                                    <div style={{ fontWeight: 600, fontSize: 13 }}>{l.exercise_name}</div>
                                    <div style={{ fontSize: 12, color: "#71717A" }}>
                                      {[l.sets && l.reps ? `${l.sets}×${l.reps}` : l.reps || l.sets || null, l.load ? `@ ${l.load}` : null, effortText(l) || null].filter(Boolean).join(" · ") || "—"}
                                    </div>
                                    {l.notes && !isExOpen && <div style={{ fontSize: 11, color: "#A1A1AA", marginTop: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>📝 {l.notes}</div>}
                                  </div>
                                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
                                    <span style={{ fontSize: 12, color: "#A1A1AA" }}>{isExOpen ? "▲" : "▸"}</span>
                                    <button onClick={(e) => { e.stopPropagation(); if (!deleteLog) return; if (confirm("Delete this exercise?")) deleteLog(l.id); }} style={{ background: "none", border: "none", cursor: "pointer", color: "#D4D4D8", fontSize: 14 }} title="Delete">✕</button>
                                  </div>
                                </div>
                                {isExOpen && (
                                  <div style={{ padding: "10px 12px", background: "#FAFAFA", borderRadius: "0 0 8px 8px", marginBottom: 4 }}>
                                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 8, marginBottom: 10 }}>
                                      <div style={{ background: "#fff", padding: "6px 8px", borderRadius: 6, border: "1px solid #E4E4E7" }}>
                                        <div style={{ fontSize: 10, color: "#A1A1AA", textTransform: "uppercase" }}>Sets</div>
                                        <div style={{ fontSize: 16, fontWeight: 700 }}>{l.sets || "—"}</div>
                                      </div>
                                      <div style={{ background: "#fff", padding: "6px 8px", borderRadius: 6, border: "1px solid #E4E4E7" }}>
                                        <div style={{ fontSize: 10, color: "#A1A1AA", textTransform: "uppercase" }}>Reps</div>
                                        <div style={{ fontSize: 16, fontWeight: 700 }}>{l.reps || "—"}</div>
                                      </div>
                                      <div style={{ background: "#fff", padding: "6px 8px", borderRadius: 6, border: "1px solid #E4E4E7" }}>
                                        <div style={{ fontSize: 10, color: "#A1A1AA", textTransform: "uppercase" }}>Load</div>
                                        <div style={{ fontSize: 16, fontWeight: 700 }}>{l.load || "—"}</div>
                                      </div>
                                      <div style={{ background: "#fff", padding: "6px 8px", borderRadius: 6, border: "1px solid #E4E4E7" }}>
                                        <div style={{ fontSize: 10, color: "#A1A1AA", textTransform: "uppercase" }}>{effortOf(l).label}</div>
                                        <div style={{ fontSize: 16, fontWeight: 700 }}>{effortOf(l).value || "—"}</div>
                                      </div>
                                    </div>
                                    {l.notes && (
                                      <div style={{ padding: "8px 10px", background: "#fff", borderRadius: 6, border: "1px solid #E4E4E7", marginBottom: 6 }}>
                                        <div style={{ fontSize: 10, color: "#A1A1AA", textTransform: "uppercase", marginBottom: 2 }}>Notes</div>
                                        <div style={{ fontSize: 13, color: "#18181B", whiteSpace: "pre-wrap", lineHeight: 1.4 }}>{l.notes}</div>
                                      </div>
                                    )}
                                    <div style={{ fontSize: 11, color: "#A1A1AA" }}>{formatDate(l.date)} · {l.category}</div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                    <div style={{ marginTop: 8, paddingTop: 10, borderTop: "1px solid #E4E4E7" }}>
                      <button onClick={(e) => { e.stopPropagation(); if (!deleteDayLogs) return; if (confirm(`Delete all ${day.entries.length} exercises for this workout?`)) { deleteDayLogs(day.date, day.day_label); setExpandedDay(null); } }} style={{ width: "100%", padding: "8px", background: "#FEE2E2", color: "#DC2626", border: "none", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
                        Delete Entire Workout ({day.entries.length} exercises)
                      </button>
                    </div>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MyVideos({ videoSubs, addVideoSub, deleteVideoSub, athlete, exercises, cats, colors, isMobile, focusId, onFocusDone }) {
  // Deep link from the notification bell: scroll the named submission into view and
  // ring it, so the coach's feedback is the thing on screen rather than something to
  // scroll for. The ring fades after a few seconds.
  const focusRefEl = useRef(null);
  const [glow, setGlow] = useState(null);
  useEffect(() => {
    if (!focusId) return;
    setGlow(focusId);
    const t1 = setTimeout(() => {
      focusRefEl.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    const t2 = setTimeout(() => { setGlow(null); if (onFocusDone) onFocusDone(); }, 4000);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [focusId, onFocusDone]);
  const [modal, setModal] = useState(false);
  const [form, setForm] = useState({ exercise_name: "", video_url: "", notes: "" });
  const [uploadMode, setUploadMode] = useState("upload"); // "upload" or "link"
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [selectedBlob, setSelectedBlob] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const maxSize = 100 * 1024 * 1024; // 100MB
    if (file.size > maxSize) {
      alert("Video must be under 100MB. Try trimming the clip or lowering the resolution.");
      return;
    }
    // Materialise the bytes now — see handleVideoUpload for why.
    try {
      setSelectedBlob(await readVideo(file));
    } catch (readErr) {
      alert(readErr.message + " Or switch to the Link tab.");
      return;
    }
    setSelectedFile(file);
  };

  const uploadAndSubmit = async () => {
    if (!addVideoSub) return;
    if (uploadMode === "link") {
      if (!form.video_url.trim()) return;
      await addVideoSub({
        athlete_id: athlete.id, athlete_name: athlete.name,
        exercise_name: form.exercise_name, video_url: form.video_url,
        notes: form.notes, date: localDateISO(),
      });
    } else {
      if (!selectedFile) return;
      setUploading(true);
      setUploadProgress("Uploading video…");
      try {
        const fileName = athleteUploadPath(athlete.id, selectedFile.name);
        const body = selectedBlob || selectedFile;
        const { error } = await uploadVideo("videos", fileName, body, {
          contentType: body.type || "video/mp4",
          onProgress: (pct) => setUploadProgress(`Uploading video… ${pct}%`),
        });
        if (error) { alert("Upload failed: " + error.message); setUploading(false); setUploadProgress(""); return; }
        const { data: urlData } = supabase.storage.from("videos").getPublicUrl(fileName);
        const publicUrl = urlData.publicUrl;
        setUploadProgress("Saving…");
        await addVideoSub({
          athlete_id: athlete.id, athlete_name: athlete.name,
          exercise_name: form.exercise_name, video_url: publicUrl,
          notes: form.notes, date: localDateISO(),
        });
      } catch (err) {
        alert("Upload error: " + (err.message || "Unknown error"));
      }
      setUploading(false);
      setUploadProgress("");
    }
    setForm({ exercise_name: "", video_url: "", notes: "" });
    setSelectedFile(null);
    setSelectedBlob(null);
    setModal(false);
  };

  const statusColor = { pending: "#F97316", reviewed: "#16A34A", "needs-work": "#DC2626" };
  const statusLabel = { pending: "Pending Review", reviewed: "Reviewed ✓", "needs-work": "Needs Work" };
  const fileSizeMB = selectedFile ? (selectedFile.size / (1024 * 1024)).toFixed(1) : 0;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24, gap: 12 }}>
        <h2 style={{ margin: 0, fontSize: isMobile ? 22 : 28, fontFamily: "'Space Mono', monospace" }}>My Videos</h2>
        {addVideoSub && <Btn onClick={() => { setForm({ exercise_name: exercises[0]?.name || "", video_url: "", notes: "" }); setSelectedFile(null); setUploadMode("upload"); setModal(true); }} small={isMobile}>+ Submit Video</Btn>}
      </div>

      <Card style={{ marginBottom: 20, padding: 16, background: "#F9FAFB" }}>
        <p style={{ fontSize: 14, color: "#52525B", margin: 0, lineHeight: 1.6 }}>
          Upload a video directly from your phone or paste a link from YouTube or Google Drive. Your coach will review your form and provide feedback.
        </p>
      </Card>

      {videoSubs.length === 0 ? (
        <EmptyState icon="▶" title="No videos submitted" sub="Submit a movement video for coach review." action="+ Submit Video" onAction={() => { setForm({ exercise_name: exercises[0]?.name || "", video_url: "", notes: "" }); setSelectedFile(null); setUploadMode("upload"); setModal(true); }} />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {videoSubs.map(v => (
            // Wrapper div carries the ref: Card is a plain function component and does
            // not forward refs, so a ref on it would silently do nothing.
            <div key={v.id} ref={v.id === focusId ? focusRefEl : undefined} style={{ scrollMarginTop: 80 }}>
            <Card
              style={{
                padding: 16,
                border: glow === v.id ? "2px solid #16A34A" : undefined,
                boxShadow: glow === v.id ? "0 0 0 4px rgba(22,163,74,.15)" : undefined,
                transition: "box-shadow .4s ease, border-color .4s ease",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", flexWrap: "wrap", gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{v.exercise_name || "Movement Video"}</div>
                  <div style={{ fontSize: 12, color: "#71717A", marginTop: 2 }}>{new Date(v.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</div>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: statusColor[v.status] || "#71717A", background: `${statusColor[v.status] || "#71717A"}15`, padding: "3px 10px", borderRadius: 999 }}>
                    {statusLabel[v.status] || v.status}
                  </span>
                  {deleteVideoSub && <button onClick={() => deleteVideoSub(v.id)} style={{ background: "none", border: "none", cursor: "pointer", color: "#D4D4D8", fontSize: 16 }} title="Delete video">✕</button>}
                </div>
              </div>
              {(v.week_label || v.day_label) && <div style={{ fontSize: 11, color: "#71717A", marginTop: 4 }}>From {[v.week_label ? v.week_label.split(/[·—]/)[0].trim() : "", v.day_label].filter(Boolean).join(" · ")}</div>}
              <MediaLink url={v.video_url} title={v.exercise_name} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 13, color: "#fff", background: "#2563EB", textDecoration: "none", fontWeight: 700, padding: "5px 14px", borderRadius: 999, marginTop: 10 }}>▶ Watch Video</MediaLink>
              {v.notes && <div style={{ fontSize: 13, color: "#52525B", marginTop: 8, fontStyle: "italic" }}>{v.notes}</div>}
              {(v.coach_feedback || mediaList(v.coach_feedback_media).length > 0) && (
                <div style={{ marginTop: 10, padding: "10px 14px", background: "#F0FDF4", borderRadius: 8, border: "1px solid #4ADE80" }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "#16A34A", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 }}>Coach Feedback</div>
                  {v.coach_feedback && <div style={{ fontSize: 13, color: "#18181B", whiteSpace: "pre-wrap" }}>{v.coach_feedback}</div>}
                  <AttachmentDisplay media={v.coach_feedback_media} size={88} />
                  {/* Shown here in full, so it counts as seen. Not in the coach's read-only preview. */}
                  {deleteVideoSub && !v.feedback_read_at && <MarkSeen source={{ table: "video_submissions", id: v.id, col: "feedback_read_at" }} />}
                </div>
              )}
              {/* Answer the feedback right here; it also shows on the exercise card. */}
              {(v.coach_feedback || mediaList(v.coach_feedback_media).length > 0) && (
                <VideoReplies video={v} role="athlete" authorName={athlete?.name} />
              )}
            </Card>
            </div>
          ))}
        </div>
      )}

      <Modal open={modal} onClose={() => setModal(false)} title="Submit Movement Video">
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <SearchableSelect
              label="Exercise"
              value={form.exercise_name}
              onChange={e => setForm({ ...form, exercise_name: e.target.value })}
              options={[
                ...exercises.map(ex => ({ value: ex.name, label: ex.name, group: ex.category })),
                { value: "Other", label: "Other", group: "Other" },
              ]}
              placeholder="Search exercises…"
              groupBy
            />
          </div>

          {/* Upload mode toggle */}
          <div style={{ display: "flex", borderRadius: 8, overflow: "hidden", border: "1px solid #E4E4E7" }}>
            <button onClick={() => setUploadMode("upload")} style={{ flex: 1, padding: "10px", border: "none", background: uploadMode === "upload" ? "#18181B" : "#fff", color: uploadMode === "upload" ? "#fff" : "#52525B", fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
              Upload from Phone
            </button>
            <button onClick={() => setUploadMode("link")} style={{ flex: 1, padding: "10px", border: "none", borderLeft: "1px solid #E4E4E7", background: uploadMode === "link" ? "#18181B" : "#fff", color: uploadMode === "link" ? "#fff" : "#52525B", fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
              Paste Link
            </button>
          </div>

          {uploadMode === "upload" ? (
            <div>
              <label style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, padding: "24px 16px", border: "2px dashed #D4D4D8", borderRadius: 10, cursor: "pointer", background: selectedFile ? "#F0FDF4" : "#FAFAFA", transition: "background .2s" }}>
                <input type="file" accept="video/*" onChange={handleFileSelect} style={{ display: "none" }} />
                {selectedFile ? (
                  <>
                    <span style={{ fontSize: 28 }}>✓</span>
                    <span style={{ fontWeight: 600, fontSize: 14, color: "#16A34A" }}>{selectedFile.name}</span>
                    <span style={{ fontSize: 12, color: "#71717A" }}>{fileSizeMB} MB</span>
                  </>
                ) : (
                  <>
                    <span style={{ fontSize: 28 }}>🎥</span>
                    <span style={{ fontWeight: 600, fontSize: 14, color: "#52525B" }}>Tap to choose from library or record</span>
                    <span style={{ fontSize: 12, color: "#A1A1AA" }}>MP4, MOV, WebM · Max 100MB</span>
                  </>
                )}
              </label>
            </div>
          ) : (
            <Input label="Video Link" value={form.video_url} onChange={e => setForm({ ...form, video_url: e.target.value })} placeholder="Paste YouTube, Google Drive, or any video link" />
          )}

          <Input label="Notes for Coach" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="Any questions or concerns about this movement?" />

          {uploading ? (
            <div style={{ textAlign: "center", padding: "12px", color: "#F97316", fontWeight: 600, fontSize: 14 }}>
              <div style={{ marginBottom: 6 }}>{uploadProgress}</div>
              <div style={{ height: 4, background: "#E4E4E7", borderRadius: 2, overflow: "hidden" }}>
                <div style={{ height: "100%", background: "#F97316", borderRadius: 2, width: "60%", animation: "pulse 1.5s ease-in-out infinite" }} />
              </div>
            </div>
          ) : (
            <Btn onClick={uploadAndSubmit} disabled={uploadMode === "upload" ? !selectedFile : !form.video_url.trim()} style={{ marginTop: 8, opacity: (uploadMode === "upload" ? !selectedFile : !form.video_url.trim()) ? 0.5 : 1 }}>
              {uploadMode === "upload" ? "Upload & Submit" : "Submit for Review"}
            </Btn>
          )}
        </div>
      </Modal>
    </div>
  );
}

function MyBaselines({ baselines, groups, programs, athleteId, updateBaseline, isMobile }) {
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({});

  // One heading per PROGRAM. Without this an athlete who has run more than one
  // block sees every battery merged into a single list, with shared movements
  // appearing once per block and no way to tell which is which.
  const groupById = {};
  (groups || []).forEach(g => { groupById[g.id] = g; });
  const byBlock = {};
  (baselines || []).forEach(b => {
    const key = b.block || "__unassigned__";
    (byBlock[key] = byBlock[key] || []).push(b);
  });
  const sections = Object.keys(byBlock).map(key => {
    const g = groupById[key];
    return {
      key,
      title: (g && g.name) || (key === "__unassigned__" ? "Benchmarks" : key),
      started: (g && g.created_at) || null,
      rows: byBlock[key].slice().sort((x, y) => (x.sort_order ?? 0) - (y.sort_order ?? 0)),
      labels: baselineColumnLabels(programs, key, athleteId),
    };
  }).sort((a, b) => {
    if (!a.started && !b.started) return a.title.localeCompare(b.title);
    if (!a.started) return 1;
    if (!b.started) return -1;
    return new Date(a.started) - new Date(b.started);
  });

  const startEdit = (b) => {
    if (!updateBaseline) return;
    setEditing(b.id);
    setForm({ week1_result: b.week1_result || "", week1_notes: b.week1_notes || "", week12_result: b.week12_result || "", week12_notes: b.week12_notes || "" });
  };

  const save = async (id) => {
    if (!updateBaseline) return;
    await updateBaseline(id, form);
    setEditing(null);
  };

  return (
    <div>
      <h2 style={{ margin: "0 0 6px", fontSize: isMobile ? 22 : 28, fontFamily: "'Space Mono', monospace" }}>My Baselines</h2>
      <p style={{ fontSize: 13, color: "#71717A", margin: "0 0 20px" }}>Enter your results for your start-of-block test and your retest.</p>

      {baselines.length === 0 ? (
        <EmptyState icon="◎" title="No baselines set up yet" sub="Your coach will set up your baseline movements." />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {sections.map(section => (
          <div key={section.key} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
              <h3 style={{ margin: 0, fontSize: isMobile ? 16 : 18, fontFamily: "'Space Mono', monospace" }}>{section.title}</h3>
              <span style={{ fontSize: 12, color: "#A1A1AA" }}>
                {section.rows.length} movement{section.rows.length === 1 ? "" : "s"}
                {section.rows.filter(r => r.week1_result || r.week12_result).length > 0 && ` · ${section.rows.filter(r => r.week1_result || r.week12_result).length} recorded`}
              </span>
            </div>
          {section.rows.map(b => {
            const isEditing = editing === b.id;
            const hasW1 = b.week1_result;
            const hasW12 = b.week12_result;
            return (
              <Card key={b.id} style={{ padding: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>{b.movement}</div>
                    <div style={{ fontSize: 12, color: "#71717A", marginTop: 2 }}>Target: <strong>{b.target}</strong> <span style={{ color: "#A1A1AA" }}>({b.units})</span></div>
                  </div>
                  {!isEditing && updateBaseline && (
                    <button onClick={() => startEdit(b)} style={{ background: "none", border: "1px solid #E4E4E7", borderRadius: 6, padding: "4px 12px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", color: "#52525B", fontWeight: 600 }}>
                      {hasW1 || hasW12 ? "Edit" : "Add Results"}
                    </button>
                  )}
                </div>

                {isEditing ? (
                  <div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
                      <div style={{ padding: "10px", background: "#FFF7ED", borderRadius: 8, border: "1px solid #FED7AA" }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: "#F97316", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>{section.labels.start}</div>
                        <label style={{ fontSize: 11, color: "#71717A", display: "block", marginBottom: 6 }}>Result
                          <AutoGrow singleLine value={form.week1_result} onChange={e => setForm({ ...form, week1_result: e.target.value })} placeholder={`e.g. ${b.target}`} style={{ width: "100%", padding: "8px", border: "1px solid #FED7AA", borderRadius: 6, fontSize: 16, fontFamily: "inherit", marginTop: 2, boxSizing: "border-box" }} />
                        </label>
                        <label style={{ fontSize: 11, color: "#71717A", display: "block" }}>Notes
                          <AutoGrow value={form.week1_notes} onChange={e => setForm({ ...form, week1_notes: e.target.value })} placeholder="How did it feel?" style={{ width: "100%", padding: "8px", border: "1px solid #FED7AA", borderRadius: 6, fontSize: 14, fontFamily: "inherit", marginTop: 2, boxSizing: "border-box" }} />
                        </label>
                      </div>
                      <div style={{ padding: "10px", background: "#F0FDF4", borderRadius: 8, border: "1px solid #BBF7D0" }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: "#16A34A", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>{section.labels.end}</div>
                        <label style={{ fontSize: 11, color: "#71717A", display: "block", marginBottom: 6 }}>Result
                          <AutoGrow singleLine value={form.week12_result} onChange={e => setForm({ ...form, week12_result: e.target.value })} placeholder={`e.g. ${b.target}`} style={{ width: "100%", padding: "8px", border: "1px solid #BBF7D0", borderRadius: 6, fontSize: 16, fontFamily: "inherit", marginTop: 2, boxSizing: "border-box" }} />
                        </label>
                        <label style={{ fontSize: 11, color: "#71717A", display: "block" }}>Notes
                          <AutoGrow value={form.week12_notes} onChange={e => setForm({ ...form, week12_notes: e.target.value })} placeholder="How did it feel?" style={{ width: "100%", padding: "8px", border: "1px solid #BBF7D0", borderRadius: 6, fontSize: 14, fontFamily: "inherit", marginTop: 2, boxSizing: "border-box" }} />
                        </label>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <Btn onClick={() => save(b.id)} small>Save</Btn>
                      <button onClick={() => setEditing(null)} style={{ padding: "6px 14px", background: "none", border: "1px solid #E4E4E7", borderRadius: 6, fontSize: 13, cursor: "pointer", fontFamily: "inherit", color: "#71717A", fontWeight: 600 }}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <div style={{ padding: "10px", background: "#FFF7ED", borderRadius: 8, border: "1px solid #FED7AA" }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#F97316", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 }}>{section.labels.start}</div>
                      <div style={{ fontSize: 20, fontWeight: 700, color: hasW1 ? "#18181B" : "#D4D4D8" }}>{hasW1 || "—"}</div>
                      {b.week1_notes && <div style={{ fontSize: 12, color: "#71717A", fontStyle: "italic", marginTop: 4 }}>{b.week1_notes}</div>}
                    </div>
                    <div style={{ padding: "10px", background: "#F0FDF4", borderRadius: 8, border: "1px solid #BBF7D0" }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#16A34A", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 }}>{section.labels.end}</div>
                      <div style={{ fontSize: 20, fontWeight: 700, color: hasW12 ? "#18181B" : "#D4D4D8" }}>{hasW12 || "—"}</div>
                      {b.week12_notes && <div style={{ fontSize: 12, color: "#71717A", fontStyle: "italic", marginTop: 4 }}>{b.week12_notes}</div>}
                    </div>
                  </div>
                )}
              </Card>
            );
          })}
          </div>
          ))}
        </div>
      )}
    </div>
  );
}
