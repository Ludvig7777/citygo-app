-- CITYGO secure MVP migration. Run only after taking a database backup.
-- The Worker uses the Supabase service-role key server-side. Never put that key in the browser.
create table if not exists public.courier_allowlist (
  telegram_id text primary key,
  display_name text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.courier_allowlist enable row level security;
alter table public.orders enable row level security;
-- Remove permissive client policies from the earlier prototype.
drop policy if exists "read orders" on public.orders;
drop policy if exists "create orders" on public.orders;
drop policy if exists "update orders" on public.orders;
drop policy if exists "Allow public read orders" on public.orders;
drop policy if exists "Allow public insert orders" on public.orders;
drop policy if exists "Allow public update orders" on public.orders;
-- No anon/authenticated direct access. Server-side Worker uses service_role (bypasses RLS).
revoke all on table public.orders from anon, authenticated;
revoke all on table public.courier_allowlist from anon, authenticated;


-- The prototype exposed claim_order as an RPC. The new Worker performs
-- conditional claims itself, so clients must not call the old RPC directly.
revoke all on function public.claim_order(uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_order(uuid, text, text) to service_role;
