import { supabase } from "./supabase";

/*
  Keep a list of programs current without downloading all of them.

  The coach app used to re-download every program in full (8 MB) every 30 seconds. This
  asks only for ids and updated_at, then fetches the programs that actually changed.
  updated_at is kept by a database trigger (20261227_programs_updated_at.sql).

  Returns the new list, or null when nothing changed or the check failed.
*/
export async function syncPrograms(current, athleteId) {
  let q = supabase.from("programs").select("id,updated_at").order("created_at", { ascending: true });
  if (athleteId) q = q.eq("athlete_id", athleteId);
  const { data: index, error } = await q;
  if (error || !index) return null;

  const have = new Map(current.map(p => [p.id, p]));
  const stale = index.filter(r => have.get(r.id)?.updated_at !== r.updated_at).map(r => r.id);
  if (!stale.length && index.length === current.length) return null;

  const fresh = new Map();
  if (stale.length) {
    const { data, error: e2 } = await supabase.from("programs").select("*").in("id", stale);
    if (e2 || !data) return null;
    data.forEach(p => fresh.set(p.id, p));
  }
  return index.map(r => fresh.get(r.id) || have.get(r.id)).filter(Boolean);
}
