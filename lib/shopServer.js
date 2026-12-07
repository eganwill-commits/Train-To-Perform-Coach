// Server-side helpers for the T2P merch store (app/api/shop/*).
// The public shop page lives on the marketing site (traintoperform.fit/shop.html) and
// calls these routes cross-origin, so they answer CORS for the T2P domains only.
import { createClient } from "@supabase/supabase-js";
import { supabaseUrl, supabaseAnonKey } from "./publicConfig";

const ALLOWED_ORIGINS = [
  "https://traintoperform.fit",
  "https://www.traintoperform.fit",
  "https://app.traintoperform.fit",
];

export function corsHeaders(request) {
  const origin = request.headers.get("origin") || "";
  const ok = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin) || /\.vercel\.app$/.test(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
}

// Anonymous client: sees only what the public may see (active, priced products).
export function anonDb() {
  return createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

// Client that runs as the caller (the coach's own Supabase session), so RLS decides.
export function callerDb(request) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  return createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function requireCoach(request) {
  const db = callerDb(request);
  if (!db) return null;
  const { data, error } = await db.rpc("is_t2p_coach");
  return !error && data ? db : null;
}

// Stripe's API takes form-encoded bodies with bracketed keys: a[0][b]=c.
function encode(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") encode(v, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out;
}

export async function stripe(method, path, params) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw Object.assign(new Error("Checkout isn't switched on yet (STRIPE_SECRET_KEY not set)."), { status: 503 });
  const qs = params ? encode(params, "", []).join("&") : "";
  const url = `https://api.stripe.com/v1/${path}${method === "GET" && qs ? `?${qs}` : ""}`;
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: method === "GET" ? undefined : qs,
    cache: "no-store",
  });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json?.error?.message || "Stripe error"), { status: 502 });
  return json;
}
