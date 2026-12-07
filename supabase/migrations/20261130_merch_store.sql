-- T2P merch store.
--
-- merch_products: the catalog the public shop (traintoperform.fit/shop.html) shows.
--   Seeded from Will's Custom Ink saved designs. The coach sets price / active / sort
--   from the Merch page in the coach app. base_cost is what Custom Ink charges per
--   single item (reference only, never shown to shoppers).
-- merch_settings: one row of store-wide settings (shipping, store open/closed).
-- merch_order_status: fulfillment tracking. Orders themselves live in Stripe; the coach
--   Merch page lists paid Stripe Checkout sessions and stores its own status here
--   (new -> ordered on Custom Ink -> shipped).
-- Storage bucket "merch" (public) holds product mockup images.
--
-- Rollback: drop table merch_order_status, merch_settings, merch_products;
--           delete from storage.buckets where id = 'merch';

create table if not exists public.merch_products (
  id text primary key,
  customink_cid text,
  name text not null,
  description text,
  category text,
  style text,
  brand text,
  color text,
  color_hex text,
  sizes text[] not null default '{}',
  images text[] not null default '{}',
  features text[] not null default '{}',
  base_cost numeric(10,2),
  base_cost_estimated boolean not null default false,
  price numeric(10,2),
  active boolean not null default true,
  sort int not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.merch_settings (
  id int primary key default 1 check (id = 1),
  store_open boolean not null default true,
  shipping_flat numeric(10,2) not null default 8,
  free_shipping_over numeric(10,2),
  announcement text,
  updated_at timestamptz not null default now()
);
insert into public.merch_settings (id) values (1) on conflict do nothing;

create table if not exists public.merch_order_status (
  session_id text primary key,
  status text not null default 'new' check (status in ('new','ordered','shipped','cancelled')),
  notes text,
  updated_at timestamptz not null default now()
);

alter table public.merch_products enable row level security;
alter table public.merch_settings enable row level security;
alter table public.merch_order_status enable row level security;

create policy "public: read active products" on public.merch_products
  for select using (active and price is not null);
create policy "coach: all products" on public.merch_products
  for all using (public.is_t2p_coach()) with check (public.is_t2p_coach());

create policy "public: read settings" on public.merch_settings for select using (true);
create policy "coach: update settings" on public.merch_settings
  for update using (public.is_t2p_coach()) with check (public.is_t2p_coach());

create policy "coach: all order status" on public.merch_order_status
  for all using (public.is_t2p_coach()) with check (public.is_t2p_coach());

insert into storage.buckets (id, name, public) values ('merch', 'merch', true)
  on conflict (id) do nothing;
create policy "coach: read merch images" on storage.objects
  for select to authenticated using (bucket_id = 'merch' and public.is_t2p_coach());
create policy "coach: write merch images" on storage.objects
  for insert to authenticated with check (bucket_id = 'merch' and public.is_t2p_coach());
create policy "coach: update merch images" on storage.objects
  for update to authenticated using (bucket_id = 'merch' and public.is_t2p_coach());
create policy "coach: delete merch images" on storage.objects
  for delete to authenticated using (bucket_id = 'merch' and public.is_t2p_coach());
