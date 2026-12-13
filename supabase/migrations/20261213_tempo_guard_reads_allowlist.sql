-- Tempo guard could not see its own allow-list.
--
-- programs_require_notes_tempo() runs as whoever saves the program (the coach or athlete
-- app). t2p_tempo_note_allow has row level security on and no policies, so from the app
-- it reads as empty: every approved exception (21 rows, Nov 27 2026) counted as a
-- violation, and every save to a program holding one was rejected. On Dec 13 2026 that
-- made Completed / Missed and every edit on Mark Cashel's program fail (Wk 2 Day 2 Strict
-- Pull-up, allow-listed as "Conditional regression tempo only"), silently.
--
-- Run the guard with its owner's rights so it reads the full allow-list. The table stays
-- closed to the app; only the trigger reads it. The rule itself is unchanged.

alter function public.programs_require_notes_tempo() security definer;
alter function public.programs_require_notes_tempo() set search_path = public, pg_temp;
