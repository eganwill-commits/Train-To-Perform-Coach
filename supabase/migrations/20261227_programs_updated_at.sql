-- Lets the app ask "which programs changed?" instead of downloading all of them.
-- Additive: the app version already live ignores this column.
alter table public.programs add column if not exists updated_at timestamptz not null default now();

create or replace function public.programs_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists programs_touch_updated_at on public.programs;
create trigger programs_touch_updated_at
  before insert or update on public.programs
  for each row execute function public.programs_touch_updated_at();
