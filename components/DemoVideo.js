"use client";
import { useState } from "react";
import VideoPlayer, { MediaLink } from "./VideoPlayer";

/*
  The library demo for the exercise an athlete filmed, shown beside their clip so the
  coach can check his feedback against the example the athlete was given.

  "inline" opens the demo in place under the button, so it can play next to the
  athlete's clip; "overlay" opens it full screen (used where there is no room inline).
*/
export default function DemoVideo({ demos, mode = "inline", isMobile, style }) {
  const [open, setOpen] = useState(null); // url
  if (!demos || !demos.length) {
    if (mode === "overlay") return null;
    return <span style={{ fontSize: 11, color: "#A1A1AA", ...style }}>No demo video in the library for this exercise</span>;
  }
  const pill = (active) => ({
    display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, fontWeight: 700, padding: "5px 12px",
    borderRadius: 999, cursor: "pointer", fontFamily: "inherit",
    color: active ? "#fff" : "#6D28D9", background: active ? "#6D28D9" : "#F5F3FF", border: "1px solid #C4B5FD",
  });
  const label = (d) => `${d.note ? `${d.note}: ` : "Demo: "}${d.name}`;

  if (mode === "overlay") {
    return (
      <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", ...style }}>
        {demos.map(d => (
          <MediaLink key={d.url} url={d.url} title={label(d)} style={pill(false)}>▶ {demos.length > 1 && d.note ? d.note : "Demo"}</MediaLink>
        ))}
      </span>
    );
  }

  const shown = demos.find(d => d.url === open);
  return (
    <div style={style}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        {demos.map(d => (
          <button key={d.url} type="button" onClick={() => setOpen(o => (o === d.url ? null : d.url))} style={pill(open === d.url)} title={label(d)}>
            {open === d.url ? "✕ Hide" : "▶"} {demos.length > 1 && d.note ? d.note.toLowerCase().startsWith("swap") ? "Swap demo" : "Standard demo" : "Demo video"}
          </button>
        ))}
      </div>
      {shown && (
        <div style={{ marginTop: 4 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "#6D28D9", marginTop: 6 }}>{label(shown)}</div>
          <VideoPlayer url={shown.url} title={label(shown)} compact={!isMobile} wide={isMobile} />
        </div>
      )}
    </div>
  );
}
