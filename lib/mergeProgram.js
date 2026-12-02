/*
  Three-way merge for a program's weeks.

  The editor saves the whole `weeks` array. If the program changed in the database after
  the editor loaded it (an edit made straight to the database, another tab, an athlete
  marking a day done), saving the editor's copy as-is silently undid that change. That
  is how Scott's row tempo for Weeks 8-12 disappeared in Nov 2026.

  base    what the editor loaded (the last version this screen knew about)
  mine    what the editor wants to save
  theirs  what is in the database right now

  Rules, applied at every level of weeks -> days -> blocks -> fields:
  - Only I changed it: keep mine.
  - Only the database changed it: keep the database.
  - Both changed the same thing differently: the database wins and the path is reported
    as a conflict. A change saved to the database is deliberate; a stale screen is not.
  Arrays of objects with an `id` (weeks, days, blocks) merge item by item, so editing one
  block never touches another.
*/

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const isIdArray = (a) => Array.isArray(a) && a.every(x => isObj(x) && x.id != null);
const ids = (a) => (a || []).map(x => String(x.id));

function mergeIdArrays(base, mine, theirs, path, conflicts) {
  const byId = (a) => new Map((a || []).map(x => [String(x.id), x]));
  const b = byId(base), m = byId(mine), t = byId(theirs);

  // Order: if I reordered, keep my order; otherwise the database's.
  const order = !same(ids(mine), ids(base)) ? ids(mine) : ids(theirs);
  for (const id of [...ids(mine), ...ids(theirs)]) if (!order.includes(id)) order.push(id);

  const out = [];
  for (const id of order) {
    const inB = b.has(id), inM = m.has(id), inT = t.has(id);
    const item = t.get(id) || m.get(id) || b.get(id);
    const p = [...path, item.exerciseName || item.label || id];
    if (inM && inT) { out.push(merge3(b.get(id), m.get(id), t.get(id), p, conflicts)); continue; }
    if (inM && !inT) {
      if (!inB) { out.push(m.get(id)); continue; }                 // I added it
      if (same(m.get(id), b.get(id))) continue;                    // database removed it, I didn't touch it
      conflicts.push(p.join(" › ") + " (removed in the saved version, kept removed)");
      continue;                                                    // database removed it, I edited it: database wins
    }
    if (!inM && inT) {
      if (!inB) { out.push(t.get(id)); continue; }                 // database added it
      if (same(t.get(id), b.get(id))) continue;                    // I removed it, database didn't touch it
      conflicts.push(p.join(" › ") + " (changed in the saved version, kept)");
      out.push(t.get(id));                                         // I removed it, database edited it: database wins
    }
  }
  return out;
}

export function merge3(base, mine, theirs, path = [], conflicts = []) {
  if (same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  if (same(mine, theirs)) return mine;

  if (isObj(base) && isObj(mine) && isObj(theirs)) {
    const out = {};
    for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs), ...Object.keys(base)])) {
      const v = merge3(base[k], mine[k], theirs[k], [...path, k], conflicts);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (isIdArray(base) && isIdArray(mine) && isIdArray(theirs)) {
    return mergeIdArrays(base, mine, theirs, path, conflicts);
  }
  conflicts.push(path.join(" › "));
  return theirs;
}

// Returns the weeks to save and any places where the database's version was kept over mine.
export function mergeWeeks(base, mine, theirs) {
  if (!Array.isArray(base) || !Array.isArray(theirs)) return { weeks: mine, conflicts: [], changedElsewhere: false };
  const conflicts = [];
  const weeks = merge3(base, mine, theirs, [], conflicts);
  return { weeks, conflicts, changedElsewhere: !same(base, theirs) };
}
