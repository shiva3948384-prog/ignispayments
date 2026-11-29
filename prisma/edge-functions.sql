-- Edge (Cloudflare Workers) helper functions for the Supabase PostgREST layer.
--
-- Run this ONCE against the database that backs the edge deployment. It is
-- idempotent (`create or replace`), so re-running it is safe.
--
-- Why these exist:
--   * next_counter      – PostgREST cannot do `col = col + 1`, so payment
--                         derivation-index allocation needs an atomic UPDATE…
--                         RETURNING server-side.
--   * cp_hash_password  – the Workers Free plan caps CPU at 10 ms/request, which
--   * cp_verify_password  a local password KDF would blow. bcrypt runs in
--                         Postgres instead (pgcrypto).
--
-- pgcrypto normally lives in Supabase's `extensions` schema; the explicit
-- search_path keeps these functions portable and safe.
--
-- Apply with:  npm run db:edge-functions   (needs SUPABASE_ACCESS_TOKEN)
-- Or paste this whole file into the Supabase SQL editor.

create or replace function public.next_counter(p_key text)
returns setof "Counter"
language sql
security definer
set search_path = public, extensions
as $$
  insert into "Counter" ("key", "value") values (p_key, 1)
  on conflict ("key") do update set "value" = "Counter"."value" + 1
  returning *;
$$;

create or replace function public.cp_hash_password(pw text)
returns text
language sql
security definer
set search_path = public, extensions
as $$
  select crypt(pw, gen_salt('bf', 10));
$$;

create or replace function public.cp_verify_password(pw text, hash text)
returns boolean
language sql
security definer
set search_path = public, extensions
as $$
  select coalesce(crypt(pw, hash) = hash, false);
$$;

-- These are internal helpers called only by the Worker (service_role). Revoke
-- them from the public/anon/authenticated roles so they cannot be used as a
-- password oracle by anyone holding the anon key.
revoke all on function public.next_counter(text) from public;
revoke all on function public.next_counter(text) from anon;
revoke all on function public.next_counter(text) from authenticated;
revoke all on function public.cp_hash_password(text) from public;
revoke all on function public.cp_hash_password(text) from anon;
revoke all on function public.cp_hash_password(text) from authenticated;
revoke all on function public.cp_verify_password(text, text) from public;
revoke all on function public.cp_verify_password(text, text) from anon;
revoke all on function public.cp_verify_password(text, text) from authenticated;

grant execute on function public.next_counter(text) to service_role;
grant execute on function public.cp_hash_password(text) to service_role;
grant execute on function public.cp_verify_password(text, text) to service_role;