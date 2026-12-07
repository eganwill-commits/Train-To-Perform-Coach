/*
  What sits around an athlete's video: the program block it was filmed from, what they
  logged for it, and the demo video they were shown for it.

  Shared by every place the coach reviews a video (the Videos queue, the feedback
  window, and the athlete profile list), so all three show the same prescription and
  the same demo.
*/

export const normName = (s) => (s || "").toLowerCase().replace(/[-–—]/g, " ").replace(/\s+/g, " ").trim();

// The prescribed block a clip was filmed from, with the program, week and day around it.
// The indices place it in the program grid, so the same slot can be found in other weeks.
export function findPrescription(programs, v) {
  if (!v?.block_id) return null;
  for (const p of programs || []) {
    if (p.athlete_id && p.athlete_id !== v.athlete_id) continue;
    const weeks = p.weeks || [];
    for (let wi = 0; wi < weeks.length; wi++) {
      const days = weeks[wi].days || [];
      for (let di = 0; di < days.length; di++) {
        const blocks = days[di].blocks || [];
        for (let bi = 0; bi < blocks.length; bi++) {
          if (blocks[bi].id === v.block_id) return { program: p, week: weeks[wi], day: days[di], block: blocks[bi], wi, di, bi };
        }
      }
    }
  }
  return null;
}

// What the athlete logged for this exercise in that session, if anything.
export function findLogged(logs, v, rx) {
  const wl = rx?.week?.label || v.week_label;
  const dl = rx?.day?.label || v.day_label;
  const exId = rx?.block?.exerciseId;
  const names = [v.exercise_name, rx?.block?.exerciseName].filter(Boolean).map(normName);
  const hits = (logs || []).filter(l =>
    l.athlete_id === v.athlete_id && l.week_label === wl && l.day_label === dl &&
    ((exId && l.exercise_id === exId) || names.includes(normName(l.exercise_name)))
  );
  if (!hits.length) return null;
  /*
    One exercise in one session can have more than one log row (a save from the phone and
    another from a second tap). Taking the first one showed numbers but silently dropped the
    athlete's note when the note sat on the other row - "No 50 lb db" never reached review.
    Use the most recent row for the numbers and keep every distinct note.
  */
  const at = (l) => new Date(l.logged_at || (l.date ? l.date + "T12:00:00" : 0)).getTime() || 0;
  hits.sort((a, b) => at(b) - at(a));
  const withNumbers = hits.find(l => l.load || l.reps || l.sets) || hits[0];
  const notes = [...new Set(hits.map(l => (l.notes || "").trim()).filter(Boolean))];
  return { ...withNumbers, notes: notes.join("\n") };
}

// Equipment access tiers, as stored on logs.equipment_tier and exercises.variants.
export const TIER_SHORT = {
  no_barbell: "No barbell",
  no_machine: "No machines",
  hotel_gym: "Hotel gym",
  db_bodyweight: "DBs + bodyweight",
};

/*
  The demo video(s) for a submitted clip, so the coach can check his feedback against
  the same example the athlete was given.

  The library row is found the way the athlete's session finds it: the block's
  exerciseId, then the block's name, then the name on the clip (clips filmed outside a
  program have no block). When the athlete logged that session in a smaller room and
  the library has a swap demo for that room, the athlete was shown the swap, so it
  comes first; the standard demo is kept alongside it.

  Returns [] when nothing has a video.
*/
export function findDemos({ video, programs, exercises, logs }) {
  if (!video) return [];
  const rx = findPrescription(programs, video);
  const b = rx?.block;
  const lib = exercises || [];
  let ex = null;
  if (b?.exerciseId) ex = lib.find(e => e.id === b.exerciseId) || null;
  if (!ex && b?.exerciseName) ex = lib.find(e => normName(e.name) === normName(b.exerciseName)) || null;
  if (!ex && video.exercise_name) ex = lib.find(e => normName(e.name) === normName(video.exercise_name)) || null;
  if (!ex) return [];

  const out = [];
  const tier = findLogged(logs, video, rx)?.equipment_tier;
  if (tier && tier !== "full_gym") {
    const swapName = ex.variants?.[tier];
    const swapUrl = typeof ex.variant_videos?.[tier] === "string" ? ex.variant_videos[tier].trim() : "";
    if (swapUrl && swapName && swapName !== "As written" && swapName !== ex.name) {
      out.push({ url: swapUrl, name: swapName, note: `Swap shown for ${TIER_SHORT[tier] || tier}` });
    }
  }
  const main = (ex.video_url || "").trim();
  if (main && !out.some(d => d.url === main)) out.push({ url: main, name: ex.name, note: out.length ? "Standard demo" : "" });
  return out;
}
