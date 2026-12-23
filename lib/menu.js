import { describeLog } from "./history";

/*
  In-Season Menu.

  A menu program is an ordinary program with one week and `weeks[0].menu` on it. Its
  sessions have no dates, no order and nothing to miss: the athlete picks one when he has
  time. Built for athletes whose season is the training (first: Tucker Carr, winter 2026-27).

    weeks[0].menu = { on, quiet, hideScores, lastProgramId, lastLabel }
    day.menu      = { minutes, where: "gym" | "home", legs, rotate }

  Repeats. Logs are matched to a session by week_label + day_label, so doing Gym 1 twice
  under one label would overwrite the first visit. Each visit therefore gets its own
  week_label, "Winter Menu · Jan 6, 2027". Opening the session on another day starts clean
  on its own, and every earlier visit stays as it was logged.

  A visit with no numbers (mobility) still has to be recorded, so "Done, bank it" writes one
  log row named DONE_NAME. The Winter Log is read entirely from `logs`.
*/

export const DONE_NAME = "Session done";

export const menuOf = (p) => (p && p.weeks && p.weeks[0] && p.weeks[0].menu) || null;
export const isMenuProgram = (p) => !!menuOf(p);

// The menu the athlete is on right now, or null when he is on a regular program.
export function activeMenuProgram(programs) {
  return (programs || []).find(p => !p.archived_at && menuOf(p)?.on) || null;
}

// The regular program he can look back at: the one the coach picked, else the latest.
export function lastProgramFor(programs, menuProgram) {
  const regular = (programs || []).filter(p => !isMenuProgram(p) && (p.weeks || []).length > 0);
  const picked = regular.find(p => p.id === menuOf(menuProgram)?.lastProgramId);
  if (picked) return picked;
  return regular.slice().sort((a, b) => String(b.start_date || b.created_at || "").localeCompare(String(a.start_date || a.created_at || "")))[0] || null;
}

const noon = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00`);

export function visitLabel(program, iso) {
  const base = program?.weeks?.[0]?.label || "Menu";
  return `${base} · ${noon(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
}

export const isVisitOf = (program, weekLabel) =>
  isMenuProgram(program) && String(weekLabel || "").startsWith(`${program.weeks[0].label} · `);

const hasNumbers = (l) => ["sets", "reps", "load", "rir"].some(k => (l[k] ?? "") !== "");

/*
  Every visit, newest first: { key, date, weekLabel, dayLabel, lifts, rows, done }.
  `lifts` are the rows with numbers, in program order. A visit counts once anything was
  saved for it, so numbers typed without tapping Done are never hidden from him.
*/
export function menuVisits(logs, program) {
  if (!isMenuProgram(program)) return [];
  const order = {};
  (program.weeks[0].days || []).forEach(d => (d.blocks || []).forEach((b, i) => { order[`${d.label}|${b.exerciseName}`] = i; }));
  const by = new Map();
  (logs || []).forEach(l => {
    if (l.athlete_id !== program.athlete_id || !isVisitOf(program, l.week_label)) return;
    const key = `${l.week_label}|${l.day_label}`;
    if (!by.has(key)) by.set(key, { key, date: l.date, weekLabel: l.week_label, dayLabel: l.day_label, rows: [], done: false });
    const v = by.get(key);
    v.rows.push(l);
    if (l.exercise_name === DONE_NAME) v.done = true;
  });
  return [...by.values()].map(v => {
    const seen = new Set();
    v.lifts = v.rows
      .filter(l => l.exercise_name !== DONE_NAME && hasNumbers(l))
      .filter(l => (seen.has(l.exercise_name) ? false : seen.add(l.exercise_name)))
      .sort((a, b) => (order[`${v.dayLabel}|${a.exercise_name}`] ?? 99) - (order[`${v.dayLabel}|${b.exercise_name}`] ?? 99));
    v.at = v.rows.reduce((m, l) => ((l.logged_at || "") > m ? l.logged_at : m), "");
    return v;
  }).sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.at.localeCompare(a.at));
}

// The latest numbers for each movement, strength first.
const CAT_ORDER = ["STR", "PWR", "SKL", "FIN", "COND"];
export function latestByLift(visits) {
  const by = new Map();
  (visits || []).forEach(v => v.lifts.forEach(l => { if (!by.has(l.exercise_name)) by.set(l.exercise_name, l); }));
  const rank = (l) => { const i = CAT_ORDER.indexOf(l.category); return i < 0 ? 99 : i; };
  return [...by.values()].sort((a, b) => rank(a) - rank(b) || a.exercise_name.localeCompare(b.exercise_name));
}

/*
  Which rotating session to point at: the one not done last, so Gym 1 and Gym 2 alternate.
  Nothing done yet: no pointer. It is a hint, never a next-in-line.
*/
export function suggestedDayId(program, visits) {
  const pair = (program?.weeks?.[0]?.days || []).filter(d => d.menu?.rotate);
  if (pair.length < 2) return null;
  const lastOf = (d) => visits.find(v => v.dayLabel === d.label);
  if (!pair.some(lastOf)) return null;
  return pair.slice().sort((a, b) => String(lastOf(a)?.date || "").localeCompare(String(lastOf(b)?.date || "")))[0].id;
}

// "3×5 at 150 lb". A bare number on a lift is pounds; anything he typed in words stays as is.
export function numbersText(l) {
  if (l.category === "COND") return String(l.load || "").trim() || describeLog(l);
  const sr = l.sets && l.reps ? `${l.sets}×${l.reps}` : (l.reps || l.sets || "");
  const load = String(l.load || "").trim();
  if (!load) return sr;
  const unit = /^\+?\d+(\.\d+)?$/.test(load) && l.category !== "PWR" ? " lb" : "";
  if (!sr) return `${load}${unit}`;
  // "3×5 at 150 lb", but "4×5, Red kettlebell".
  return /^\+?\d|^(bw|body ?weight)$/i.test(load) ? `${sr} at ${load}${unit}` : `${sr}, ${load}`;
}

export const niceDate = (iso, weekday) => noon(iso).toLocaleDateString("en-US", { ...(weekday ? { weekday: "short" } : {}), month: "short", day: "numeric" });
