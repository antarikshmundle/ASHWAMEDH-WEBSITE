-- ASHWAMEDH 2026 — Help Desk (Feature 5). docs/architecture/admin-cms.md, decisions HD-01 … HD-09.
-- Additive only: two new tables, one trigger function and two retention functions. No existing
-- object changes.
--
--   help_desk_settings  single row: is the public form accepting requests? (default: NO)
--   help_requests       one row per submitted request — PERSONAL DATA (name, e-mail / phone,
--                       message). Never readable by anon / authenticated; no public read path.
--
--   cms_count_expired_help_requests()       requests a purge would delete now
--   cms_purge_help_requests(batch)          delete at most `batch` of them (manual, bounded)
--
-- Retention (SF-09): a request becomes eligible for deletion 90 days after it was closed
-- (status resolved / closed). `closed_at` is maintained by a trigger, never by the client.
-- The client IP is never stored (rate limits use keyed hashes in cms_rate_limits).
--
-- Access is as strict as cms_rate_limits: no privileges for PUBLIC, anon and authenticated;
-- service_role gets exactly SELECT, INSERT, UPDATE and DELETE. Functions: service role only,
-- SECURITY INVOKER, empty search_path.

-- ---------- settings ----------

create table public.help_desk_settings (
  id                  smallint    primary key default 1 check (id = 1),
  accepting_requests  boolean     not null default false,
  updated_at          timestamptz not null default now()
);
insert into public.help_desk_settings (id) values (1);

create trigger help_desk_settings_touch
  before update on public.help_desk_settings
  for each row execute function public.cms_touch_updated_at();

-- ---------- requests ----------

create table public.help_requests (
  id             uuid        primary key default gen_random_uuid(),
  -- Shown to the person after submitting, so they can quote it. Not a lookup key: there is no
  -- public status page.
  reference      text        not null unique check (reference ~ '^HD-[0-9A-HJKMNP-TV-Z]{8}$'),
  category       text        not null check (category in (
                   'registration', 'event-information', 'schedule-venue', 'technical',
                   'accessibility', 'other')),
  name           text        not null
                             check (name = btrim(name) and char_length(name) between 1 and 100),
  contact_email  text        check (contact_email is null or (
                               char_length(contact_email) <= 254
                               and contact_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')),
  contact_phone  text        check (contact_phone is null or (
                               char_length(contact_phone) <= 30
                               and contact_phone ~ '^\+?[0-9 ()-]+$'
                               and char_length(regexp_replace(contact_phone, '\D', '', 'g')) between 3 and 15)),
  -- Optional. Inventory events only; SET NULL keeps the request if an event row ever goes.
  event_slug     text        references public.events_content (event_slug) on delete set null,
  message        text        not null
                             check (message = btrim(message) and char_length(message) between 10 and 2000),
  status         text        not null default 'new'
                             check (status in ('new', 'in-progress', 'resolved', 'closed')),
  -- The administrator's reply / notes. Admin-only.
  response       text        check (response is null or char_length(response) between 1 and 2000),
  consent_version text       not null check (char_length(consent_version) between 1 and 40),
  consented_at   timestamptz not null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  closed_at      timestamptz,
  constraint help_requests_contact check (contact_email is not null or contact_phone is not null),
  constraint help_requests_closed check ((status in ('resolved', 'closed')) = (closed_at is not null))
);
create index help_requests_status on public.help_requests (status, created_at);
create index help_requests_closed_at on public.help_requests (closed_at) where closed_at is not null;

-- closed_at follows the status: set when a request enters resolved / closed, kept while it moves
-- between them, cleared when it is reopened. Clients cannot set it to anything else.
create or replace function public.cms_help_request_closed_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.status in ('resolved', 'closed') then
    if tg_op = 'UPDATE' and old.status in ('resolved', 'closed') then
      new.closed_at := old.closed_at;
    else
      new.closed_at := now();
    end if;
  else
    new.closed_at := null;
  end if;
  return new;
end;
$$;

create trigger help_requests_closed_at
  before insert or update on public.help_requests
  for each row execute function public.cms_help_request_closed_at();

create trigger help_requests_touch
  before update on public.help_requests
  for each row execute function public.cms_touch_updated_at();

-- ---------- retention (manual, bounded; /admin/retention) ----------

create or replace function public.cms_count_expired_help_requests()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return (select count(*)::integer from public.help_requests
           where closed_at < now() - interval '90 days');
end;
$$;

-- Deletes at most p_batch eligible requests (oldest closure first) and returns how many. Rows
-- locked by a concurrent admin edit are skipped, never waited for.
create or replace function public.cms_purge_help_requests(p_batch integer default 1000)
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
    select id from public.help_requests
     where closed_at < now() - interval '90 days'
     order by closed_at
     limit p_batch
     for update skip locked
  )
  delete from public.help_requests r using doomed where r.id = doomed.id;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- ---------- access: service role only ----------

alter table public.help_desk_settings enable row level security;
alter table public.help_requests enable row level security;

revoke all on table public.help_desk_settings from public, anon, authenticated, service_role;
revoke all on table public.help_requests from public, anon, authenticated, service_role;
grant select, update on table public.help_desk_settings to service_role;
grant select, insert, update, delete on table public.help_requests to service_role;

revoke execute on function public.cms_help_request_closed_at() from public, anon, authenticated;
revoke execute on function public.cms_count_expired_help_requests() from public, anon, authenticated;
revoke execute on function public.cms_purge_help_requests(integer) from public, anon, authenticated;
grant execute on function public.cms_count_expired_help_requests() to service_role;
grant execute on function public.cms_purge_help_requests(integer) to service_role;
