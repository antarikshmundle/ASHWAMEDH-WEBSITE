-- ASHWAMEDH 2026 — Database-backed rate limits (Phase 0, track B). docs/architecture/admin-cms.md
-- Additive only: one new table and six functions. No existing object changes.
--
--   cms_rate_limits  fixed-window counters per (bucket, scope, subject, window_start)
--     scope 'ip'      subject = HMAC-SHA256 hex of the client IP (computed by the server; never a
--                     raw IP — RATE_LIMIT_HASH_SECRET)
--     scope 'global'  subject = the literal 'global' (one deterministic counter per bucket)
--
--   cms_rate_limit_hit(bucket, scope, subject, limit, window)         count one hit (atomic upsert)
--   cms_public_write_hit(bucket, ip_subject, ip_limit, global_limit, window)
--                                       IP hit, then — only if allowed — the global hit
--   cms_rate_limit_status(bucket, scope, subject, window)            read the window, no hit
--   cms_rate_limit_clear(bucket, subject)                            forget one subject's IP rows
--   cms_count_expired_rate_limits()                                  rows a purge would delete
--   cms_purge_rate_limits(batch)                                     delete at most `batch` rows
--
-- A hit NEVER deletes anything: expired rows are removed only by the manual, bounded purge
-- (/admin/retention, npm run cms:purge). Rows expire one hour after their window ends.
--
-- Access is stricter than the older CMS tables on purpose: no privileges at all for PUBLIC,
-- anon and authenticated; service_role gets exactly SELECT, INSERT, UPDATE and DELETE (what the
-- SECURITY INVOKER functions need) — no TRUNCATE, REFERENCES or TRIGGER. Functions: service role
-- only, SECURITY INVOKER, empty search_path.

create table public.cms_rate_limits (
  bucket         text        not null
                             check (bucket ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(bucket) <= 60),
  scope          text        not null check (scope in ('ip', 'global')),
  subject        text        not null,
  window_start   timestamptz not null,
  window_seconds integer     not null check (window_seconds between 1 and 86400),
  hits           integer     not null check (hits > 0),
  expires_at     timestamptz not null,
  primary key (bucket, scope, subject, window_start),
  constraint cms_rate_limits_subject check (
    (scope = 'ip' and subject ~ '^[0-9a-f]{64}$')
    or (scope = 'global' and subject = 'global')
  )
);

create index cms_rate_limits_expires on public.cms_rate_limits (expires_at);

alter table public.cms_rate_limits enable row level security;
revoke all on table public.cms_rate_limits from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.cms_rate_limits to service_role;

-- Counts one hit in the current fixed window and reports whether it is within p_limit.
-- One INSERT … ON CONFLICT DO UPDATE: concurrent calls for the same key are serialised on the
-- row, so N calls yield the distinct counts 1..N and exactly p_limit of them are allowed.
-- Errors: cms_invalid_payload (a bad argument), constraint errors (bad bucket / subject).
create or replace function public.cms_rate_limit_hit(
  p_bucket         text,
  p_scope          text,
  p_subject        text,
  p_limit          integer,
  p_window_seconds integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_reset timestamptz;
  v_hits  integer;
begin
  if p_limit is null or p_limit < 1 or p_limit > 100000
     or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'cms_invalid_payload';
  end if;
  v_start := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_reset := v_start + make_interval(secs => p_window_seconds);

  insert into public.cms_rate_limits as r
    (bucket, scope, subject, window_start, window_seconds, hits, expires_at)
  values (p_bucket, p_scope, p_subject, v_start, p_window_seconds, 1, v_reset + interval '1 hour')
  on conflict (bucket, scope, subject, window_start)
    do update set hits = least(r.hits, 2147483646) + 1
  returning r.hits into v_hits;

  return jsonb_build_object(
    'allowed', v_hits <= p_limit, 'hits', v_hits, 'limit', p_limit, 'reset_at', v_reset);
end;
$$;

-- Public form submission: the per-IP hit first; only when it is allowed, the global hit. A
-- blocked IP therefore never uses up the global budget. One transaction, one round trip.
-- Returns {allowed, reason: null | 'ip' | 'global', reset_at}.
create or replace function public.cms_public_write_hit(
  p_bucket         text,
  p_ip_subject     text,
  p_ip_limit       integer,
  p_global_limit   integer,
  p_window_seconds integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_ip     jsonb;
  v_global jsonb;
begin
  v_ip := public.cms_rate_limit_hit(p_bucket, 'ip', p_ip_subject, p_ip_limit, p_window_seconds);
  if not (v_ip ->> 'allowed')::boolean then
    return jsonb_build_object('allowed', false, 'reason', 'ip', 'reset_at', v_ip -> 'reset_at');
  end if;
  v_global := public.cms_rate_limit_hit(p_bucket, 'global', 'global', p_global_limit, p_window_seconds);
  if not (v_global ->> 'allowed')::boolean then
    return jsonb_build_object('allowed', false, 'reason', 'global', 'reset_at', v_global -> 'reset_at');
  end if;
  return jsonb_build_object('allowed', true, 'reason', null, 'reset_at', v_global -> 'reset_at');
end;
$$;

-- The current window's count for one subject, without counting a hit. Returns {hits, reset_at}.
create or replace function public.cms_rate_limit_status(
  p_bucket         text,
  p_scope          text,
  p_subject        text,
  p_window_seconds integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_hits  integer;
begin
  if p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'cms_invalid_payload';
  end if;
  v_start := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  select hits into v_hits from public.cms_rate_limits
   where bucket = p_bucket and scope = p_scope and subject = p_subject and window_start = v_start;
  return jsonb_build_object(
    'hits', coalesce(v_hits, 0), 'reset_at', v_start + make_interval(secs => p_window_seconds));
end;
$$;

-- Forgets one subject's IP-scope rows in a bucket (after a successful admin sign-in). The global
-- counter is never cleared here.
create or replace function public.cms_rate_limit_clear(p_bucket text, p_subject text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  delete from public.cms_rate_limits
   where bucket = p_bucket and scope = 'ip' and subject = p_subject;
end;
$$;

-- How many rows a purge would delete now (the retention page's dry run and completeness check).
create or replace function public.cms_count_expired_rate_limits()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return (select count(*)::integer from public.cms_rate_limits where expires_at < now());
end;
$$;

-- Deletes at most p_batch expired rows (oldest first) and returns how many. Rows locked by a
-- concurrent hit are skipped, never waited for. The caller loops a bounded number of times.
create or replace function public.cms_purge_rate_limits(p_batch integer default 1000)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  if p_batch is null or p_batch < 1 or p_batch > 10000 then
    raise exception 'cms_invalid_payload';
  end if;
  with doomed as (
    select ctid from public.cms_rate_limits
     where expires_at < now()
     order by expires_at
     limit p_batch
     for update skip locked
  )
  delete from public.cms_rate_limits r using doomed where r.ctid = doomed.ctid;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- ---------- access: service role only ----------

revoke execute on function public.cms_rate_limit_hit(text, text, text, integer, integer) from public, anon, authenticated;
revoke execute on function public.cms_public_write_hit(text, text, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.cms_rate_limit_status(text, text, text, integer) from public, anon, authenticated;
revoke execute on function public.cms_rate_limit_clear(text, text) from public, anon, authenticated;
revoke execute on function public.cms_count_expired_rate_limits() from public, anon, authenticated;
revoke execute on function public.cms_purge_rate_limits(integer) from public, anon, authenticated;

grant execute on function public.cms_rate_limit_hit(text, text, text, integer, integer) to service_role;
grant execute on function public.cms_public_write_hit(text, text, integer, integer, integer) to service_role;
grant execute on function public.cms_rate_limit_status(text, text, text, integer) to service_role;
grant execute on function public.cms_rate_limit_clear(text, text) to service_role;
grant execute on function public.cms_count_expired_rate_limits() to service_role;
grant execute on function public.cms_purge_rate_limits(integer) to service_role;
