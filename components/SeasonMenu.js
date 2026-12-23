"use client";
import { Fragment, useEffect, useMemo, useState } from "react";
import VideoPlayer from "./VideoPlayer";
import ExerciseThread from "./ExerciseThread";
import NotesBoard from "./NotesBoard";
import { fetchAllComments } from "../lib/comments";
import { sharedNote } from "../lib/noteReads";
import { weekNumberLabel } from "../lib/weeks";
import { menuVisits, latestByLift, suggestedDayId, numbersText, niceDate, menuOf } from "../lib/menu";

/*
  The athlete's in-season screens: the menu, his Winter Log, and his last program to look
  back on. See lib/menu.js for how a menu program is stored.

  House rule for everything in this file: nothing may tell him he is behind. No attendance,
  no streak, no "missed", no unread badges, no red. Only what he has done, and what is here
  when he wants it.
*/

const INK = "#18181B";
const SOFT = "#52525B";
const LINE = "#E4E4E7";
const mono = "'Space Mono', monospace";
const btnReset = { fontFamily: "inherit", cursor: "pointer", textAlign: "left" };
const wrap = { maxWidth: 640, display: "flex", flexDirection: "column", gap: 14 };

export function SeasonToggle({ view, onView, lastLabel }) {
  const tab = (id, label) => {
    const on = view === id;
    return (
      <button key={id} type="button" aria-pressed={on} onClick={() => onView(id)} style={{ minHeight: 44, border: "none", borderRadius: 9, background: on ? INK : "transparent", color: on ? "#fff" : "#3F3F46", fontSize: 14, fontWeight: on ? 700 : 600, fontFamily: "inherit", cursor: "pointer" }}>{label}</button>
    );
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, padding: 4, background: LINE, borderRadius: 12 }}>
      {tab("menu", "In-Season Menu")}
      {tab("last", lastLabel)}
    </div>
  );
}

export function BackBar({ onBack, label = "In-Season Menu" }) {
  return (
    <button type="button" onClick={onBack} style={{ ...btnReset, minHeight: 44, display: "inline-flex", alignItems: "center", gap: 8, background: "none", border: "none", padding: 0, fontSize: 15, fontWeight: 700, color: INK }}>
      <svg width="9" height="16" viewBox="0 0 9 16" aria-hidden="true"><path d="M8 1L1 8l7 7" fill="none" stroke={INK} strokeWidth="2" /></svg>
      {label}
    </button>
  );
}

const PLACES = [["gym", "At the gym"], ["home", "Home, hotel or Airbnb"]];

export function MenuHome({ program, logs, athlete, isMobile, onOpen, onView, onLog, lastProgram }) {
  const visits = useMemo(() => menuVisits(logs, program), [logs, program]);
  const nextId = suggestedDayId(program, visits);
  const days = (program.weeks[0].days || []).filter(d => (d.blocks || []).length > 0);
  const card = (d) => {
    const m = d.menu || {};
    const last = visits.find(v => v.dayLabel === d.label);
    const next = d.id === nextId;
    const tail = next ? "Good one to do next" : last ? `Last done ${niceDate(last.date)}` : "";
    return (
      <button key={d.id} type="button" onClick={() => onOpen(d)} style={{ ...btnReset, width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: next ? "12px 13px" : "13px 14px", background: "#fff", border: next ? `2px solid ${INK}` : `1px solid ${LINE}`, borderRadius: 12, color: INK }}>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontSize: 16, fontWeight: 700, lineHeight: 1.3 }}>{d.label}</span>
          <span style={{ display: "block", fontSize: 13, color: SOFT, marginTop: 3, lineHeight: 1.4 }}>{[m.legs, tail].filter(Boolean).join(". ")}</span>
        </span>
        {m.minutes && <span style={{ fontSize: 14, fontWeight: 700, whiteSpace: "nowrap" }}>{m.minutes}</span>}
      </button>
    );
  };
  const known = new Set(PLACES.map(p => p[0]));
  const rest = days.filter(d => !known.has(d.menu?.where));
  return (
    <div style={wrap}>
      {lastProgram && <SeasonToggle view="menu" onView={onView} lastLabel={menuOf(program)?.lastLabel || "Last program"} />}
      <div>
        <h2 style={{ margin: 0, fontFamily: mono, fontSize: isMobile ? 22 : 28, lineHeight: 1.25 }}>Got time? Pick one.</h2>
        <p style={{ margin: "6px 0 0", fontSize: 14, lineHeight: 1.45, color: SOFT }}>{program.description || "These are here when you want them. You can't fall behind."}</p>
      </div>
      {PLACES.map(([id, title]) => {
        const list = days.filter(d => d.menu?.where === id);
        return list.length > 0 && (
          <div key={id} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 13, fontWeight: 700, color: SOFT }}>{title}</h3>
            {list.map(card)}
          </div>
        );
      })}
      {rest.length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>{rest.map(card)}</div>}
      <button type="button" onClick={onLog} style={{ ...btnReset, minHeight: 52, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "8px 14px", background: "#DCFCE7", border: "none", borderRadius: 12, color: "#14532D" }}>
        {visits.length > 0
          ? <span><b style={{ fontSize: 20, marginRight: 8 }}>{visits.length}</b><span style={{ fontSize: 14, fontWeight: 600 }}>session{visits.length === 1 ? "" : "s"} banked this winter</span></span>
          : <span style={{ fontSize: 14, fontWeight: 600 }}>What you do gets saved here</span>}
        <span style={{ fontSize: 14, fontWeight: 700, textDecoration: "underline", whiteSpace: "nowrap" }}>Winter Log</span>
      </button>
      <NotesBoard athleteId={athlete.id} authorName={athlete.name} authorRole="athlete" isMobile={isMobile} />
    </div>
  );
}

export function WinterLog({ program, logs, isMobile, onBack, onRemove, title = "Winter Log" }) {
  const [view, setView] = useState("date");
  const [picked, setPicked] = useState(null); // tap a session to be able to remove it
  const visits = useMemo(() => menuVisits(logs, program), [logs, program]);
  const lifts = useMemo(() => latestByLift(visits), [visits]);
  const tab = (id, label) => (
    <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)} style={{ height: 44, border: "none", borderRadius: 9, background: view === id ? INK : "transparent", color: view === id ? "#fff" : "#3F3F46", fontSize: 14, fontWeight: 700, fontFamily: "inherit", cursor: "pointer" }}>{label}</button>
  );
  return (
    <div style={wrap}>
      {onBack && <BackBar onBack={onBack} />}
      <div>
        <h2 style={{ margin: 0, fontFamily: mono, fontSize: isMobile ? 22 : 28, lineHeight: 1.25 }}>{title}</h2>
        <p style={{ margin: "5px 0 0", fontSize: 14, lineHeight: 1.45, color: SOFT }}>
          {visits.length ? `${visits.length} session${visits.length === 1 ? "" : "s"} banked. What ${onBack ? "you" : "he"} did and what ${onBack ? "you" : "he"} lifted.` : "Nothing here yet. Each finished session shows up with its date and weights."}
        </p>
      </div>
      {visits.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4, padding: 4, background: LINE, borderRadius: 12 }}>{tab("date", "By date")}{tab("lift", "By lift")}</div>
      )}
      {view === "date" ? visits.map(v => (
        <div key={v.key} style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, padding: "13px 14px" }}>
          <div onClick={onRemove ? () => setPicked(picked === v.key ? null : v.key) : undefined} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, cursor: onRemove ? "pointer" : "default" }}>
            <span style={{ fontSize: 16, fontWeight: 700 }}>{v.dayLabel}</span>
            <span style={{ fontSize: 14, fontWeight: 600, color: SOFT, whiteSpace: "nowrap" }}>{niceDate(v.date, true)}</span>
          </div>
          {v.lifts.map(l => (
            <div key={l.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 14, marginTop: 8 }}>
              <span style={{ color: "#3F3F46", minWidth: 0 }}>{l.exercise_name}</span>
              <span style={{ fontWeight: 700, textAlign: "right" }}>{numbersText(l)}</span>
            </div>
          ))}
          {onRemove && picked === v.key && (
            <button type="button" onClick={() => { if (window.confirm(`Remove ${v.dayLabel} on ${niceDate(v.date)} from your log?`)) onRemove(v); }} style={{ marginTop: 6, minHeight: 32, background: "none", border: "none", padding: 0, fontSize: 12, color: "#71717A", fontFamily: "inherit", cursor: "pointer", textDecoration: "underline" }}>Remove from my log</button>
          )}
        </div>
      )) : (
        lifts.length === 0
          ? <p style={{ margin: 0, fontSize: 14, color: SOFT }}>No weights logged yet.</p>
          : <div style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12 }}>
              {lifts.map((l, i) => (
                <div key={l.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "13px 14px", borderTop: i ? `1px solid ${LINE}` : "none" }}>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 15, fontWeight: 700 }}>{l.exercise_name}</span>
                    <span style={{ display: "block", fontSize: 13, color: SOFT, marginTop: 2 }}>Last done {niceDate(l.date)}</span>
                  </span>
                  <span style={{ fontSize: 14, fontWeight: 800, textAlign: "right" }}>{numbersText(l)}</span>
                </div>
              ))}
            </div>
      )}
    </div>
  );
}

const norm = (x) => (x || "").toLowerCase().replace(/[-–—]/g, " ").replace(/\s+/g, " ").trim();

/*
  His last program, to look back on. Every session as written, with what he did beside it.
  Read-only: no completion, no logging. A reply from the coach on one of these exercises
  still opens here, on that exercise, with the conversation.
*/
export function LastProgram({ program, menuProgram, logs, exercises, videoSubs, colors, athlete, isMobile, onView, focusBlockId, onFocusDone }) {
  const weeks = program.weeks || [];
  const rowsFor = (w, d) => (logs || []).filter(l => l.week_label === w.label && l.day_label === d.label);
  const find = (blockId) => {
    for (let wi = 0; wi < weeks.length; wi++) for (const d of weeks[wi].days || []) if ((d.blocks || []).some(b => b.id === blockId)) return { wi, dayId: d.id };
    return null;
  };
  // Open on the last week he trained, not a blank one at the end.
  const start = () => {
    for (let i = weeks.length - 1; i >= 0; i--) if ((weeks[i].days || []).some(d => rowsFor(weeks[i], d).length)) return i;
    return 0;
  };
  const [wi, setWi] = useState(start);
  const [openDay, setOpenDay] = useState(null);
  const [openBlock, setOpenBlock] = useState(null);
  const [demo, setDemo] = useState(null);
  const [fullPlan, setFullPlan] = useState({});   // day.id -> show the exercises he did not log too
  const [comments, setComments] = useState([]);
  const reload = () => fetchAllComments(athlete.id).then(rows => setComments(rows || []));
  useEffect(() => { reload(); }, [athlete.id]);
  useEffect(() => {
    if (!focusBlockId) return;
    const at = find(focusBlockId);
    if (at) { setWi(at.wi); setOpenDay(at.dayId); setOpenBlock(focusBlockId); setFullPlan(x => ({ ...x, [at.dayId]: true })); }
    if (onFocusDone) onFocusDone();
  }, [focusBlockId]);
  const week = weeks[wi] || { days: [] };
  const days = (week.days || []).filter(d => (d.blocks || []).length > 0);
  // Open on a session he did, not simply the first of the week.
  const firstOpen = (days.find(d => rowsFor(week, d).length) || days[0])?.id;
  return (
    <div style={wrap}>
      <SeasonToggle view="last" onView={onView} lastLabel={menuOf(menuProgram)?.lastLabel || "Last program"} />
      <div>
        <h2 style={{ margin: 0, fontFamily: mono, fontSize: isMobile ? 22 : 28, lineHeight: 1.25 }}>{program.name.replace(`${athlete.name} `, "")}</h2>
        <p style={{ margin: "6px 0 0", fontSize: 14, lineHeight: 1.45, color: SOFT }}>Your last program and numbers, to look back on. Nothing here to finish. We build from this after the season.</p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(8, Math.max(4, weeks.length))}, minmax(0, 1fr))`, gap: 5 }}>
        {weeks.map((w, i) => (
          <button key={w.id || i} type="button" aria-pressed={i === wi} onClick={() => { setWi(i); setOpenDay(null); setOpenBlock(null); }} style={{ height: 44, padding: 0, borderRadius: 8, border: i === wi ? `1px solid ${INK}` : "1px solid #D4D4D8", background: i === wi ? INK : "#fff", color: i === wi ? "#fff" : "#3F3F46", fontSize: 14, fontWeight: 700, fontFamily: "inherit", cursor: "pointer" }}>{weekNumberLabel(w.label, i)}</button>
        ))}
      </div>
      <div style={{ fontSize: 13, fontWeight: 600, color: SOFT }}>{week.label}</div>
      {days.map(d => {
        const rows = rowsFor(week, d);
        const open = (openDay || firstOpen) === d.id;
        const note = sharedNote(d);
        const trained = rows[0]?.date;
        const didOf = (b) => rows.find(l => (l.exercise_id && l.exercise_id === b.exerciseId) || norm(l.exercise_name) === norm(b.exerciseName));
        const all = d.blocks || [];
        const logged = all.filter(b => { const l = didOf(b); return l && numbersText(l); });
        // What he did comes first; the rest of the plan is one tap away.
        const short = logged.length > 0 && logged.length < all.length && !fullPlan[d.id];
        return (
          <div key={d.id} style={{ background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, overflow: "hidden" }}>
            <button type="button" aria-expanded={open} onClick={() => setOpenDay(open ? "none" : d.id)} style={{ ...btnReset, width: "100%", minHeight: 56, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "12px 14px", background: "none", border: "none", color: INK }}>
              <span>
                <span style={{ display: "block", fontSize: 15, fontWeight: 700, lineHeight: 1.35 }}>{d.label}</span>
                {trained && <span style={{ display: "block", fontSize: 13, color: SOFT, marginTop: 2 }}>You did this {niceDate(trained)}</span>}
              </span>
              <svg width="16" height="9" viewBox="0 0 16 9" aria-hidden="true" style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : "none" }}><path d="M1 1l7 7 7-7" fill="none" stroke={INK} strokeWidth="2" /></svg>
            </button>
            {open && note && (
              <details style={{ padding: "10px 14px", borderTop: `1px solid ${LINE}`, background: "#FFFBEB", fontSize: 13, lineHeight: 1.5, color: "#713F12" }}>
                <summary style={{ cursor: "pointer", fontWeight: 700 }}>Coach note for this session</summary>
                <div style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>{note}</div>
              </details>
            )}
            {open && (short ? logged : all).map(b => {
              const did = didOf(b);
              const didText = did ? numbersText(did) : "";
              const plan = [b.sets && b.reps ? `${b.sets}×${b.reps}` : b.reps, b.load].filter(Boolean).join(", ");
              const isOpen = openBlock === b.id;
              const url = (exercises || []).find(e => e.id === b.exerciseId)?.video_url;
              return (
                <Fragment key={b.id}>
                  <button type="button" aria-expanded={isOpen} onClick={() => { setOpenBlock(isOpen ? null : b.id); setDemo(null); }} style={{ ...btnReset, width: "100%", minHeight: 44, display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", background: isOpen ? "#F4F4F5" : "none", border: "none", borderTop: `1px solid ${LINE}`, color: INK }}>
                    <span style={{ width: 46, flexShrink: 0, textAlign: "center", padding: "3px 0", borderRadius: 5, background: colors[b.category]?.bg || "#71717A", color: "#fff", fontSize: 10, fontWeight: 700 }}>{b.category}</span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: "block", fontSize: 14, fontWeight: 600, lineHeight: 1.35 }}>{b.exerciseName}</span>
                      <span style={{ display: "block", fontSize: 12, color: SOFT, marginTop: 1 }}>Plan: {plan || "as written"}</span>
                    </span>
                    {didText && <span style={{ fontSize: 13, fontWeight: 700, textAlign: "right", maxWidth: "42%" }}>{didText}</span>}
                  </button>
                  {isOpen && (
                    <div style={{ padding: "4px 14px 14px", background: "#F4F4F5" }}>
                      {b.notes && <div style={{ fontSize: 13, lineHeight: 1.5, color: "#3F3F46", whiteSpace: "pre-wrap" }}>{b.notes}</div>}
                      {did?.notes && <div style={{ fontSize: 13, lineHeight: 1.5, color: "#3F3F46", marginTop: 6 }}>Your note: {did.notes}</div>}
                      {url && (demo === b.id
                        ? <div style={{ marginTop: 8 }}><VideoPlayer url={url} title={b.exerciseName} compact={isMobile} /></div>
                        : <button type="button" onClick={() => setDemo(b.id)} style={{ marginTop: 10, minHeight: 40, padding: "0 16px", border: "none", borderRadius: 8, background: "#2563EB", color: "#fff", fontSize: 13, fontWeight: 700, fontFamily: "inherit", cursor: "pointer" }}>Watch demo</button>)}
                      <ExerciseThread athleteId={athlete.id} programId={program.id} weekLabel={week.label} dayLabel={d.label} dayId={d.id} blockId={b.id} exerciseName={b.exerciseName} role="athlete" authorName={athlete.name} compact comments={comments} videos={videoSubs} logs={logs} currentLogId={did?.id} onChanged={reload} />
                    </div>
                  )}
                </Fragment>
              );
            })}
            {open && short && <button type="button" onClick={() => setFullPlan(x => ({ ...x, [d.id]: true }))} style={{ width: "100%", minHeight: 44, border: "none", borderTop: `1px solid ${LINE}`, background: "none", fontSize: 14, fontWeight: 700, color: "#2563EB", fontFamily: "inherit", cursor: "pointer" }}>Show the full session ({all.length} exercises)</button>}
          </div>
        );
      })}
    </div>
  );
}
