# CITYGO database diagnostics and launch audit

This file is a safe operator checklist. It does not change the database.

## Current backend dependency

The Worker calls `courier_allowlist` during every authenticated `GET /api/me` request, including for ordinary customers and the owner. If that table is absent or its expected columns are absent, the app's initial profile request fails with HTTP 500.

The Worker also expects an `orders` table for order creation, order history, courier feed, claiming, and status updates.

## Important migration warning

The current `supabase_migration.sql` creates `courier_allowlist`, but it does **not** create `orders`. It also runs `ALTER TABLE public.orders` and revokes privileges on `public.orders`. If `public.orders` does not exist, the migration will fail. Do not run it until the existing schema, policies, and a restorable backup have been checked.

The migration also assumes a function named `public.claim_order(uuid, text, text)` exists. Its revoke/grant statements will fail if the signature is absent. The current Worker does not call this RPC; it claims orders with a conditional PostgREST PATCH.

## Read-only diagnostics

Run these statements individually in Supabase SQL Editor. They are SELECT-only and do not alter data.

### 1. Find the expected tables

```sql
SELECT table_schema, table_name
FROM information_schema.tables
WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY table_schema, table_name;
```

### 2. Inspect columns of the expected tables

```sql
SELECT table_name, ordinal_position, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('orders', 'courier_allowlist')
ORDER BY table_name, ordinal_position;
```

### 3. Inspect policies

```sql
SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('orders', 'courier_allowlist')
ORDER BY tablename, policyname;
```

### 4. Check whether the assumed RPC exists

```sql
SELECT n.nspname AS schema_name, p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS arguments
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'claim_order';
```

## Expected orders fields used by the Worker

The current Worker inserts: `customer_id`, `customer_name`, `point_a`, `point_b`, `description`, `price`, `contact`, `status`.

It reads: `id`, `customer_id`, `customer_name`, `courier_id`, `courier_name`, `point_a`, `point_b`, `description`, `price`, `contact`, `status`, `created_at`.

The courier allowlist expects: `telegram_id` (text primary key), `display_name`, `active` (boolean), `created_at`.

Do not create or alter these structures until the actual existing schema and any existing data have been inspected.

## Code review findings (static review; not a production test)

- The initial `/api/me` request calls `isCourier`, so a missing allowlist table can explain the startup error.
- The current SQL migration is incomplete if the `orders` table is absent and assumes the optional RPC exists.
- Telegram `auth_date` is currently accepted for up to 24 hours. Before public launch, consider a shorter freshness window and verify that Telegram Mini App launch/reopen behavior remains reliable.
- The Worker currently returns generic database errors to clients, which is good for not leaking database details, but production diagnostics should be available through restricted logs rather than public error messages.
- Keep service-role credentials only in Worker secrets. Never expose them in frontend code or SQL screenshots.

## Safe next step

Collect the read-only outputs above, confirm a database backup can be restored, then prepare a migration specifically for the schema that actually exists. Do not merge the draft pull request or run a migration solely on the basis of the missing-table check.
