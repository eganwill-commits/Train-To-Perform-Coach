"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { Btn, Card, BlurInput } from "./ui";

/*
  Coach "Merch" page: runs the public shop at traintoperform.fit/shop.html.
    Products  — set each item's price, turn it on/off, order it. Custom Ink cost is shown
                for reference (single-item price from the saved design; "est." when
                Custom Ink had no quote saved and the style's 1-piece price was used).
    Orders    — paid orders, read live from Stripe. Track each one: New → Ordered on
                Custom Ink → Shipped. Each line links back to the Custom Ink design.
    Settings  — store open/closed, flat shipping, free-shipping threshold, banner text.
*/

const money = (n) => (n == null || n === "" ? "—" : `$${Number(n).toFixed(2)}`);
const STATUS = [
  { value: "new", label: "New", color: "#F97316" },
  { value: "ordered", label: "Ordered from supplier", color: "#2563EB" },
  { value: "shipped", label: "Shipped", color: "#16A34A" },
  { value: "cancelled", label: "Cancelled", color: "#71717A" },
];

async function authFetch(path, opts = {}) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  const res = await fetch(path, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

export default function Merch({ isMobile }) {
  const [tab, setTab] = useState("products");
  return (
    <div style={{ maxWidth: 1100 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap", marginBottom: 18 }}>
        <h2 style={{ margin: 0, fontSize: isMobile ? 22 : 28, fontFamily: "'Space Mono', monospace" }}>Merch</h2>
        <a href="https://traintoperform.fit/shop.html" target="_blank" rel="noreferrer" style={{ fontSize: 13, color: "#F97316", fontWeight: 600 }}>View shop ↗</a>
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 18 }}>
        {[["products", "Products"], ["orders", "Orders"], ["settings", "Store settings"]].map(([id, label]) => (
          <Btn key={id} small variant={tab === id ? "primary" : "secondary"} onClick={() => setTab(id)}>{label}</Btn>
        ))}
      </div>
      {tab === "products" && <Products isMobile={isMobile} />}
      {tab === "orders" && <Orders isMobile={isMobile} />}
      {tab === "settings" && <StoreSettings />}
    </div>
  );
}

function Products({ isMobile }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("merch_products").select("*").order("sort").order("name");
    if (error) setErr(error.message); else setRows(data);
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async (id, patch) => {
    setRows(rs => rs.map(r => (r.id === id ? { ...r, ...patch } : r)));
    const { error } = await supabase.from("merch_products").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) { setErr(error.message); load(); }
  };

  const importImages = async () => {
    setBusy("Copying images…");
    try {
      const r = await authFetch("/api/shop/import-images", { method: "POST" });
      setBusy(`Copied ${r.copied} image${r.copied === 1 ? "" : "s"}${r.failed?.length ? `, ${r.failed.length} failed` : ""}.`);
      load();
    } catch (e) { setBusy(""); setErr(e.message); }
  };

  if (!rows) return <p style={{ color: "#71717A" }}>{err || "Loading…"}</p>;
  const live = rows.filter(r => r.active && r.price != null).length;
  const onCustomInk = rows.some(r => r.images?.some(u => u.includes("customink.com")));

  return (
    <>
      {err && <p style={{ color: "#DC2626", fontSize: 13 }}>{err}</p>}
      <p style={{ fontSize: 13, color: "#71717A", margin: "0 0 14px" }}>
        {live} of {rows.length} products are live in the shop. Prices save when you leave the box. Custom Ink cost is what one item costs to order on Custom Ink.
      </p>
      {onCustomInk && (
        <Card style={{ marginBottom: 14, padding: 14, background: "#FFF7ED", borderColor: "#FED7AA" }}>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: 13, flex: 1, minWidth: 220 }}>Product photos are still loading from Custom Ink's servers. Copy them to T2P's own storage so the shop keeps working if Custom Ink changes them.</span>
            <Btn small variant="accent" onClick={importImages} disabled={!!busy && busy.startsWith("Copying")}>Copy images</Btn>
          </div>
          {busy && <div style={{ fontSize: 12, marginTop: 6, color: "#9A3412" }}>{busy}</div>}
        </Card>
      )}
      <div style={{ display: "grid", gap: 10 }}>
        {rows.map(r => {
          const margin = r.price != null && r.base_cost != null ? Number(r.price) - Number(r.base_cost) : null;
          return (
            <Card key={r.id} style={{ padding: 12, opacity: r.active ? 1 : 0.6 }}>
              <div style={{ display: "flex", gap: 12, alignItems: isMobile ? "flex-start" : "center", flexWrap: isMobile ? "wrap" : "nowrap" }}>
                <img src={r.images?.[0]} alt="" style={{ width: 64, height: 64, objectFit: "contain", background: "#F4F4F5", borderRadius: 8, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 180 }}>
                  <BlurInput value={r.name} onSave={v => v.trim() && save(r.id, { name: v.trim() })} style={{ fontWeight: 700, fontSize: 14, border: "1px solid transparent", borderRadius: 6, padding: "2px 4px", width: "100%", fontFamily: "inherit" }} />
                  <div style={{ fontSize: 12, color: "#71717A", padding: "0 4px" }}>{r.style} · {r.color}</div>
                  <div style={{ fontSize: 11, color: "#A1A1AA", padding: "0 4px" }}>
                    {r.sizes?.join(" ")}{r.customink_cid ? <> · <a href={`https://www.customink.com/lab?cid=${r.customink_cid}`} target="_blank" rel="noreferrer" style={{ color: "#A1A1AA" }}>Custom Ink design ↗</a></> : r.brand ? ` · ${r.brand}` : ""}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
                  <div style={{ fontSize: 12, color: "#71717A", minWidth: 86 }}>
                    <div>Cost {money(r.base_cost)}{r.base_cost_estimated ? " est." : ""}</div>
                    <div style={{ color: margin == null ? "#A1A1AA" : margin < 0 ? "#DC2626" : "#16A34A", fontWeight: 600 }}>
                      {margin == null ? "Margin —" : `Margin ${margin < 0 ? "-" : ""}$${Math.abs(margin).toFixed(2)}`}
                    </div>
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 13, fontWeight: 700 }}>
                    $<BlurInput inputMode="decimal" value={r.price == null ? "" : String(Number(r.price))}
                      onSave={v => { const n = v === "" ? null : Number(v); if (n === null || (isFinite(n) && n >= 0)) save(r.id, { price: n }); }}
                      style={{ width: 70, border: "1px solid #E4E4E7", borderRadius: 8, padding: "7px 8px", fontSize: 14, fontFamily: "inherit" }} />
                  </label>
                  <label title="Show in shop" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
                    <input type="checkbox" checked={r.active} onChange={e => save(r.id, { active: e.target.checked })} /> Live
                  </label>
                  <label title="Lower numbers show first" style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "#71717A" }}>
                    Order <BlurInput inputMode="numeric" value={String(r.sort)} onSave={v => { const n = parseInt(v, 10); if (isFinite(n)) save(r.id, { sort: n }); }}
                      style={{ width: 46, border: "1px solid #E4E4E7", borderRadius: 8, padding: "6px", fontSize: 12, fontFamily: "inherit" }} />
                  </label>
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    </>
  );
}

function Orders({ isMobile }) {
  const [orders, setOrders] = useState(null);
  const [err, setErr] = useState("");
  const [cids, setCids] = useState({});
  const [filter, setFilter] = useState("open");

  const load = useCallback(async () => {
    setErr("");
    try {
      const [{ orders }, { data: prods }] = await Promise.all([
        authFetch("/api/shop/orders"),
        supabase.from("merch_products").select("id, customink_cid, name, brand"),
      ]);
      setOrders(orders);
      setCids(Object.fromEntries((prods || []).map(p => [p.id, p])));
    } catch (e) { setErr(e.message); setOrders([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const setStatus = async (id, patch) => {
    setOrders(os => os.map(o => (o.id === id ? { ...o, ...patch } : o)));
    const cur = orders.find(o => o.id === id) || {};
    const { error } = await supabase.from("merch_order_status").upsert({ session_id: id, status: patch.status ?? cur.status, notes: patch.notes ?? cur.notes, updated_at: new Date().toISOString() });
    if (error) setErr(error.message);
  };

  // What to order on Custom Ink right now: every New order, totalled by design and size.
  const toOrder = useMemo(() => {
    const t = {};
    for (const o of orders || []) {
      if (o.status !== "new") continue;
      for (const c of o.cart) { const k = `${c.id}|${c.size}`; t[k] = (t[k] || 0) + c.qty; }
    }
    return Object.entries(t).map(([k, qty]) => { const [id, size] = k.split("|"); return { id, size, qty }; }).sort((a, b) => a.id.localeCompare(b.id));
  }, [orders]);

  if (!orders) return <p style={{ color: "#71717A" }}>Loading orders from Stripe…</p>;
  const shown = orders.filter(o => (filter === "open" ? o.status === "new" || o.status === "ordered" : true));

  return (
    <>
      {err && <Card style={{ marginBottom: 14, padding: 14, background: "#FEF2F2", borderColor: "#FECACA", fontSize: 13 }}>{err}</Card>}
      {toOrder.length > 0 && (
        <Card style={{ marginBottom: 14, padding: 14 }}>
          <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>To order from suppliers</h3>
          <div style={{ display: "grid", gap: 4, fontSize: 13 }}>
            {toOrder.map(t => (
              <div key={`${t.id}${t.size}`}>
                <b>{t.qty}×</b> {cids[t.id]?.name || t.id}{t.size && t.size !== "One Size" ? ` — ${t.size}` : ""}{" "}
                {cids[t.id]?.customink_cid ? <a href={`https://www.customink.com/lab?cid=${cids[t.id].customink_cid}`} target="_blank" rel="noreferrer" style={{ color: "#F97316", fontSize: 12 }}>open design ↗</a> : cids[t.id]?.brand ? <span style={{ color: "#71717A", fontSize: 12 }}>({cids[t.id].brand})</span> : null}
              </div>
            ))}
          </div>
          <p style={{ fontSize: 12, color: "#71717A", margin: "8px 0 0" }}>Mark those orders "Ordered from supplier" once you've placed them.</p>
        </Card>
      )}
      <div style={{ display: "flex", gap: 6, marginBottom: 12, alignItems: "center" }}>
        <Btn small variant={filter === "open" ? "primary" : "secondary"} onClick={() => setFilter("open")}>Open</Btn>
        <Btn small variant={filter === "all" ? "primary" : "secondary"} onClick={() => setFilter("all")}>All</Btn>
        <Btn small variant="ghost" onClick={load}>↻ Refresh</Btn>
      </div>
      {shown.length === 0 && <p style={{ color: "#71717A", fontSize: 14 }}>{orders.length ? "No open orders." : "No orders yet."}</p>}
      <div style={{ display: "grid", gap: 10 }}>
        {shown.map(o => {
          const st = STATUS.find(s => s.value === o.status) || STATUS[0];
          const a = o.address || {};
          return (
            <Card key={o.id} style={{ padding: 14, borderLeft: `4px solid ${st.color}` }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div style={{ minWidth: 200 }}>
                  <div style={{ fontWeight: 700 }}>{o.name || o.email}</div>
                  <div style={{ fontSize: 12, color: "#71717A" }}>{new Date(o.created).toLocaleString()} · {money(o.total)}</div>
                  <div style={{ fontSize: 12, color: "#52525B", marginTop: 6, lineHeight: 1.4 }}>
                    {a.line1}{a.line2 ? `, ${a.line2}` : ""}<br />{a.city}, {a.state} {a.postal_code}<br />
                    {o.email}{o.phone ? ` · ${o.phone}` : ""}
                  </div>
                </div>
                <div style={{ flex: 1, minWidth: 200, fontSize: 13 }}>
                  {o.cart.length ? o.cart.map((c, i) => (
                    <div key={i}>{c.qty}× {cids[c.id]?.name || c.id}{c.size && c.size !== "One Size" ? ` — ${c.size}` : ""}</div>
                  )) : o.lines.map((l, i) => <div key={i}>{l.qty}× {l.name}</div>)}
                  <div style={{ fontSize: 12, color: "#71717A", marginTop: 4 }}>Items {money(o.subtotal)} · Shipping {money(o.shipping)}</div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: isMobile ? "100%" : 200 }}>
                  <select value={o.status} onChange={e => setStatus(o.id, { status: e.target.value })}
                    style={{ border: "1px solid #E4E4E7", borderRadius: 8, padding: "7px 8px", fontSize: 13, fontFamily: "inherit", color: st.color, fontWeight: 700 }}>
                    {STATUS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                  <BlurInput value={o.notes} placeholder="Notes (tracking #, Custom Ink order #…)" onSave={v => setStatus(o.id, { notes: v })}
                    style={{ border: "1px solid #E4E4E7", borderRadius: 8, padding: "7px 8px", fontSize: 12, fontFamily: "inherit" }} />
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    </>
  );
}

function StoreSettings() {
  const [s, setS] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    supabase.from("merch_settings").select("*").eq("id", 1).single().then(({ data, error }) => (error ? setErr(error.message) : setS(data)));
  }, []);
  const save = async (patch) => {
    setS(x => ({ ...x, ...patch }));
    const { error } = await supabase.from("merch_settings").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) setErr(error.message);
  };
  if (!s) return <p style={{ color: "#71717A" }}>{err || "Loading…"}</p>;
  const num = (v) => (v === "" ? null : Number(v));
  const field = { border: "1px solid #E4E4E7", borderRadius: 8, padding: "9px 12px", fontSize: 14, fontFamily: "inherit", width: 120 };
  return (
    <Card style={{ maxWidth: 520 }}>
      {err && <p style={{ color: "#DC2626", fontSize: 13 }}>{err}</p>}
      <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, fontWeight: 600, marginBottom: 16 }}>
        <input type="checkbox" checked={s.store_open} onChange={e => save({ store_open: e.target.checked })} /> Store is open for orders
      </label>
      <div style={{ display: "grid", gap: 14 }}>
        <label style={{ fontSize: 13, fontWeight: 600, color: "#52525B", display: "grid", gap: 4 }}>
          Flat shipping per order ($)
          <BlurInput inputMode="decimal" value={String(s.shipping_flat ?? "")} onSave={v => { const n = num(v); if (n != null && n >= 0) save({ shipping_flat: n }); }} style={field} />
        </label>
        <label style={{ fontSize: 13, fontWeight: 600, color: "#52525B", display: "grid", gap: 4 }}>
          Free shipping on orders over ($) — leave blank for never
          <BlurInput inputMode="decimal" value={s.free_shipping_over == null ? "" : String(s.free_shipping_over)} onSave={v => { const n = num(v); if (n === null || n >= 0) save({ free_shipping_over: n }); }} style={field} />
        </label>
        <label style={{ fontSize: 13, fontWeight: 600, color: "#52525B", display: "grid", gap: 4 }}>
          Banner on the shop page (optional)
          <BlurInput value={s.announcement || ""} placeholder="e.g. Orders ship in 2–3 weeks" onSave={v => save({ announcement: v || null })} style={{ ...field, width: "100%" }} />
        </label>
      </div>
    </Card>
  );
}
