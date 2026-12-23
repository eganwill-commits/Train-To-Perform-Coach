"use client";
import { useState } from "react";
import { Card, Btn } from "./ui";
import { menuOf, isMenuProgram, lastProgramFor } from "../lib/menu";

/*
  Coach side: what this athlete's app opens on. Only shown for an athlete who has a menu
  program. Everything here is saved on the menu program itself (weeks[0].menu), so turning
  the menu off puts the athlete's app back exactly as it was, and nothing is deleted.
*/
function Toggle({ on, onChange, label, sub, disabled }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, padding: "12px 0", borderTop: "1px solid #E4E4E7" }}>
      <div><div style={{ fontSize: 14, fontWeight: 600 }}>{label}</div><div style={{ fontSize: 12, color: "#71717A", marginTop: 2, lineHeight: 1.4 }}>{sub}</div></div>
      <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} style={{ flexShrink: 0, width: 52, height: 30, padding: 3, display: "flex", justifyContent: on ? "flex-end" : "flex-start", border: "none", borderRadius: 15, background: on ? "#15803D" : "#A1A1AA", cursor: "pointer", opacity: disabled ? 0.6 : 1 }}>
        <span style={{ width: 24, height: 24, borderRadius: 12, background: "#fff" }} />
      </button>
    </div>
  );
}

export default function SeasonSwitch({ athlete, programs, updateProgram, onViewAs, isMobile }) {
  const [busy, setBusy] = useState(false);
  const mine = (programs || []).filter(p => p.athlete_id === athlete.id);
  const menus = mine.filter(p => isMenuProgram(p) && !p.archived_at);
  const prog = menus.find(p => menuOf(p).on) || menus[menus.length - 1];
  if (!prog) return null;
  const m = menuOf(prog);
  const regular = mine.filter(p => !isMenuProgram(p));
  const first = (athlete.name || "").split(" ")[0];
  const last = lastProgramFor(mine, prog);
  const save = async (patch) => {
    setBusy(true);
    const weeks = prog.weeks.map((w, i) => (i === 0 ? { ...w, menu: { ...w.menu, ...patch } } : w));
    const { error } = (await updateProgram(prog.id, { weeks })) || {};
    setBusy(false);
    if (error) window.alert("Could not save that. Try again.");
  };
  const choice = (on, title, sub) => {
    const sel = !!m.on === on;
    return (
      <button type="button" aria-pressed={sel} disabled={busy} onClick={() => { if (!sel) save({ on }); }} style={{ padding: 14, textAlign: "left", borderRadius: 12, border: sel ? "2px solid #18181B" : "1px solid #A1A1AA", background: sel ? "#18181B" : "#fff", color: sel ? "#fff" : "#18181B", fontFamily: "inherit", cursor: "pointer" }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>{title}</div>
        <div style={{ fontSize: 13, lineHeight: 1.4, marginTop: 4, color: sel ? "#D4D4D8" : "#52525B" }}>{sub}</div>
      </button>
    );
  };
  return (
    <Card style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: 16, fontFamily: "'Space Mono', monospace" }}>What {first} sees</h3>
        {onViewAs && <Btn small variant="secondary" onClick={() => onViewAs(athlete)}>View as {first}</Btn>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 10, marginBottom: 14 }}>
        {choice(true, "In-Season Menu", `Opens on ${prog.name}. No dates.`)}
        {choice(false, "Regular program", "Opens on today's session. Normal tracking.")}
      </div>
      {m.on && (
        <>
          <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap", padding: "12px 0", borderTop: "1px solid #E4E4E7", fontSize: 14, fontWeight: 600 }}>
            Last program {first} can look back at
            <select disabled={busy} value={last?.id || ""} onChange={e => save({ lastProgramId: e.target.value })} style={{ padding: "8px 10px", border: "1px solid #D4D4D8", borderRadius: 8, fontSize: 14, fontFamily: "inherit", background: "#fff", maxWidth: "100%" }}>
              {regular.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <Toggle disabled={busy} on={m.hideScores !== false} onChange={v => save({ hideScores: v })} label="Hide attendance and streaks" sub="On My Progress. The menu and last program never show them." />
          <Toggle disabled={busy} on={!!m.quiet} onChange={v => save({ quiet: v })} label="Quiet phone notifications" sub={`Only replies to ${first}'s notes, comments and videos buzz the phone. Messages and session notes wait in the app.`} />
        </>
      )}
    </Card>
  );
}
