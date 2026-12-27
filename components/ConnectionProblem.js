// Shown when data could not be loaded. An empty app would look like lost programs.
export default function ConnectionProblem() {
  return (
    <div className="t2p-root" role="status" style={{ display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'DM Sans', sans-serif", background: "#18181B", padding: 24 }}>
      <div style={{ textAlign: "center", maxWidth: 340 }}>
        <h1 style={{ fontFamily: "'Space Mono', monospace", fontSize: 48, color: "#fff", margin: 0 }}>T2P</h1>
        <p style={{ color: "#fff", fontWeight: 700, margin: "12px 0 4px" }}>Can’t reach the server</p>
        <p style={{ color: "#A1A1AA", fontSize: 14, lineHeight: 1.5, margin: 0 }}>Everything already saved is safe. This page keeps trying and will open by itself.</p>
        <button onClick={() => window.location.reload()} style={{ marginTop: 18, background: "#fff", color: "#18181B", border: "none", borderRadius: 8, padding: "10px 18px", fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Try now</button>
      </div>
    </div>
  );
}
