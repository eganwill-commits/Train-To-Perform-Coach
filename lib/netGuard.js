/*
  Protects the database from the app.

  On 2026-12-26 the database slowed down, and open coach tabs kept sending their timed
  checks without waiting for earlier ones. Requests stacked up until every connection was
  taken and the app was down for 18 hours. When the database came back, one computer
  released more than 1,500 queued requests in a minute.

  Every Supabase request goes through guardedFetch, which:
    - gives reads and session refreshes a time limit, so none hang for minutes;
    - shares one request between identical reads that are in flight together;
    - stops sending after repeated failures, waits, then tries ONE request before letting
      the rest through. The wait grows to a minute and is randomised, so devices do not
      all come back at the same moment.

  Writes are never cancelled, shared or held back: an athlete's log must always be tried,
  and cancelling one that did reach the database would invite a duplicate.
*/

const FAILS_TO_OPEN = 4;
const BASE_WAIT = 5000;
const MAX_WAIT = 60000;

export function createBreaker({ now = Date.now, random = Math.random } = {}) {
  let fails = 0, trips = 0, openUntil = 0, probe = null;
  const settle = (ok) => {
    if (ok) { fails = 0; trips = 0; openUntil = 0; return; }
    fails++;
    // Requests already in flight when the breaker opened must not lengthen the wait.
    if (fails >= FAILS_TO_OPEN && now() >= openUntil) {
      const wait = Math.min(MAX_WAIT, BASE_WAIT * 2 ** trips);
      trips++;
      openUntil = now() + wait * (0.75 + random() * 0.5);
    }
  };
  return {
    waitMs: () => Math.max(0, openUntil - now()),
    reset: () => { openUntil = 0; },
    // Runs send() if allowed. Resolves to null when the request was held back.
    async run(send, isOk) {
      if (now() < openUntil) return null;
      if (fails >= FAILS_TO_OPEN) {
        if (probe) { if (!(await probe)) return null; }
        else {
          let done;
          probe = new Promise(r => { done = r; });
          let ok = false;
          try { const res = await send(); ok = isOk(res); return res; }
          finally { settle(ok); probe = null; done(ok); }
        }
      }
      let ok = false;
      try { const res = await send(); ok = isOk(res); return res; }
      finally { settle(ok); }
    },
  };
}

const unavailable = (message) => new Response(
  JSON.stringify({ code: "T2P_UNAVAILABLE", message, details: null, hint: null }),
  // 504, not 503: supabase-js retries a 503 three more times by itself.
  { status: 504, headers: { "Content-Type": "application/json" } }
);

export function createGuardedFetch({ fetchImpl, readTimeout = 20000, breakerOptions } = {}) {
  const send = fetchImpl || ((...a) => fetch(...a));
  const reads = createBreaker(breakerOptions);
  const refreshes = createBreaker(breakerOptions);
  const inFlight = new Map();
  const isOk = (res) => res.status < 500;

  // The time limit covers the body too: a stalled download is as stuck as a stalled reply.
  const timed = async (input, init) => {
    const ctrl = new AbortController();
    const outer = init?.signal;
    const onAbort = () => ctrl.abort();
    if (outer) { if (outer.aborted) ctrl.abort(); else outer.addEventListener("abort", onAbort); }
    const t = setTimeout(onAbort, readTimeout);
    try {
      const res = await send(input, { ...init, signal: ctrl.signal });
      const body = await res.arrayBuffer();
      const empty = res.status === 204 || res.status === 205 || res.status === 304;
      return new Response(empty ? null : body, { status: res.status, statusText: res.statusText, headers: res.headers });
    } finally {
      clearTimeout(t);
      if (outer) outer.removeEventListener("abort", onAbort);
    }
  };

  const guarded = async (input, init = {}) => {
    const url = typeof input === "string" ? input : (input?.url || String(input));
    const method = (init.method || input?.method || "GET").toUpperCase();

    if (url.includes("/auth/v1/token") && url.includes("grant_type=refresh_token")) {
      const res = await refreshes.run(() => timed(input, init), isOk);
      // supabase-js treats this as temporary and keeps the person signed in.
      return res || unavailable("Waiting before retrying the server");
    }

    if (!url.includes("/rest/v1/")) return send(input, init);

    if (method !== "GET") {
      // A read started before a write may hold the old value; later reads must not join it.
      inFlight.clear();
      try { return await send(input, init); } finally { inFlight.clear(); }
    }

    const h = new Headers(init.headers);
    const key = [url, h.get("authorization"), h.get("accept"), h.get("prefer"), h.get("range")].join("\n");
    let p = init.signal ? null : inFlight.get(key);
    if (!p) {
      p = reads.run(() => timed(input, init), isOk)
        .then(res => res || unavailable("Waiting before retrying the server"),
          () => unavailable("The server did not respond"));
      if (!init.signal) {
        inFlight.set(key, p);
        p.finally(() => { if (inFlight.get(key) === p) inFlight.delete(key); });
      }
    }
    return (await p).clone();
  };

  return { fetch: guarded, waitMs: () => Math.max(reads.waitMs(), refreshes.waitMs()), reset: () => { reads.reset(); refreshes.reset(); } };
}

const guard = createGuardedFetch();
export const guardedFetch = guard.fetch;
export const serverWaitMs = guard.waitMs;

// Back online after losing signal: try again now instead of sitting out the wait.
if (typeof window !== "undefined") window.addEventListener("online", guard.reset);
