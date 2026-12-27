import { serverWaitMs } from "./netGuard";

/*
  Repeat fn every `ms`. Use this for every timed database check, never setInterval.

  setInterval fires whether or not the last run finished, so a slow database gets more and
  more requests exactly when it can least handle them (see lib/netGuard.js). Here:
    - the next run is scheduled only after the last one finishes, so runs cannot overlap;
    - nothing runs while the tab is hidden, unless hiddenMs gives a slower background rate;
    - coming back to the tab runs it straight away;
    - while the server is failing, runs wait until requests are allowed again.

  Returns a function that stops it.
*/
export function startPoll(fn, ms, { immediate = false, hiddenMs = null } = {}) {
  let stopped = false, running = false, timer = null, lastEnd = Date.now();
  const hidden = () => typeof document !== "undefined" && document.hidden;

  const schedule = () => {
    clearTimeout(timer);
    if (stopped || (hidden() && !hiddenMs)) return;
    const every = hidden() ? hiddenMs : ms;
    timer = setTimeout(run, Math.max(every * (0.9 + Math.random() * 0.2), serverWaitMs()));
  };
  const run = async () => {
    if (stopped || running) return;
    clearTimeout(timer);
    running = true;
    try { await fn(); } catch (e) { console.error("poll failed", e); }
    running = false;
    lastEnd = Date.now();
    schedule();
  };
  const onVis = () => {
    if (running) return;
    // The short gap stops quick tab switching from becoming a burst of requests.
    if (!hidden() && Date.now() - lastEnd > 3000 && serverWaitMs() === 0) run();
    else schedule();
  };

  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
  if (immediate) run(); else schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
  };
}

/*
  Run an initial load until it succeeds. load() must throw on failure.
  onFail is called after each failed try so the screen can say what is happening.
*/
export function loadWithRetry(load, onFail) {
  let stopped = false, timer = null, tries = 0;
  const attempt = async () => {
    try { await load(() => stopped); }
    catch (e) {
      if (stopped) return;
      console.error("load failed, will retry", e);
      tries++;
      onFail(e);
      timer = setTimeout(attempt, Math.max(Math.min(30000, 3000 * 2 ** (tries - 1)), serverWaitMs()));
    }
  };
  attempt();
  return () => { stopped = true; clearTimeout(timer); };
}
