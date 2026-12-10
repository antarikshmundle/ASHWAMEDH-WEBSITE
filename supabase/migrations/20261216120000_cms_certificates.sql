-- ASHWAMEDH 2026 — Digital certificates (Feature 7). docs/architecture/admin-cms.md, decisions CE-01 … CE-12.
-- Additive only: two new tables and two trigger functions. No existing object changes.
--
--   certificate_settings  single row: is public verification switched on? (default: NO)
--   certificates          one record per certificate: a random, unguessable ID, the participant's name,
--                         the certificate type, the event (required for event certificates), the issue
--                         date, the official source, an admin-only note and the lifecycle status.
--                         No contact details, no files.
--
-- Lifecycle (trigger): created as draft → issued → revoked (final). Once issued, the name, type,
-- event, issue date and source can never change (correct a mistake by revoking and issuing a new
-- certificate). The ID never changes. Only drafts can be deleted. issued_at / revoked_at are set by
-- the database, never by the client.
--
-- No storage: the project has no private bucket for serving files (documents / images are
-- public-read), so certificate files are deliberately not stored (CE-10).
--
-- Access: nothing for PUBLIC, anon and authenticated; service_role gets exactly what the server
-- needs. Public verification runs on the server (rate-limited) and reads only issued / revoked
-- records by their exact ID. Functions: no EXECUTE for client roles, SECURITY INVOKER, empty
-- search_path.

-- ---------- settings ----------

create table public.certificate_settings (
  id                    smallint    primary key default 1 check (id = 1),
  verification_enabled  boolean     not null default false,
  updated_at            timestamptz not null default now()
);
insert into public.certificate_settings (id) values (1);

create trigger certificate_settings_touch
  before update on public.certificate_settings
  for each row execute function public.cms_touch_updated_at();

-- ---------- certificates ----------

create table public.certificates (
  id                uuid        primary key default gen_random_uuid(),
  -- "ASH-" + 4 groups of 4 Crockford base32 characters = 80 random bits, generated on the server.
  certificate_code  text        not null unique check (certificate_code ~
                      '^ASH(-[0-9A-HJKMNP-TV-Z]{4}){4}$'),
  participant_name  text        not null check (
                      participant_name = btrim(participant_name)
                      and char_length(participant_name) between 1 and 120),
  certificate_type  text        not null check (certificate_type in (
                      'participation', 'first-place', 'second-place', 'third-place',
                      'special-mention', 'volunteer', 'organising-committee')),
  event_slug        text        references public.events_content (event_slug) on delete restrict,
  issue_date        date        not null,
  status            text        not null default 'draft' check (status in ('draft', 'issued', 'revoked')),
  issued_at         timestamptz,
  revoked_at        timestamptz,
  -- Admin-only (e.g. the reason for a revocation). Never shown publicly.
  admin_note        text        check (admin_note is null or char_length(admin_note) between 1 and 500),
  source_kind       text        not null check (source_kind in ('official-pdf', 'official-form', 'owner-confirmed')),
  source_reference  text        not null check (
                      source_reference = btrim(source_reference)
                      and char_length(source_reference) between 1 and 200),
  source_date       date        not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- Event certificates need their event; volunteer / organising-committee ones may have one.
  constraint certificates_event check (
    event_slug is not null or certificate_type in ('volunteer', 'organising-committee')),
  constraint certificates_issued_at check ((status = 'draft') = (issued_at is null)),
  constraint certificates_revoked_at check ((status = 'revoked') = (revoked_at is not null))
);
create index certificates_status on public.certificates (status, issue_date);
create index certificates_event on public.certificates (event_slug);

create or replace function public.cms_certificate_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception 'cms_certificate_invalid_transition';
    end if;
    new.issued_at := null;
    new.revoked_at := null;
    return new;
  end if;

  if new.certificate_code is distinct from old.certificate_code
     or new.created_at is distinct from old.created_at then
    raise exception 'cms_certificate_immutable';
  end if;

  if old.status <> 'draft' and (
       new.participant_name is distinct from old.participant_name
    or new.certificate_type is distinct from old.certificate_type
    or new.event_slug is distinct from old.event_slug
    or new.issue_date is distinct from old.issue_date
    or new.source_kind is distinct from old.source_kind
    or new.source_reference is distinct from old.source_reference
    or new.source_date is distinct from old.source_date
  ) then
    raise exception 'cms_certificate_immutable';
  end if;

  if not (
       (old.status = 'draft' and new.status in ('draft', 'issued'))
    or (old.status = 'issued' and new.status in ('issued', 'revoked'))
    or (old.status = 'revoked' and new.status = 'revoked')
  ) then
    raise exception 'cms_certificate_invalid_transition';
  end if;

  new.issued_at := case
    when old.status = 'draft' and new.status = 'issued' then now()
    else old.issued_at end;
  new.revoked_at := case
    when old.status = 'issued' and new.status = 'revoked' then now()
    else old.revoked_at end;
  return new;
end;
$$;

create trigger certificates_guard
  before insert or update on public.certificates
  for each row execute function public.cms_certificate_guard();

create trigger certificates_touch
  before update on public.certificates
  for each row execute function public.cms_touch_updated_at();

-- Only drafts can be deleted: an issued or revoked certificate stays verifiable as such.
create or replace function public.cms_certificate_delete_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.status <> 'draft' then
    raise exception 'cms_certificate_not_deletable';
  end if;
  return old;
end;
$$;

create trigger certificates_delete_guard
  before delete on public.certificates
  for each row execute function public.cms_certificate_delete_guard();

-- ---------- access: service role only ----------

alter table public.certificate_settings enable row level security;
alter table public.certificates enable row level security;

revoke all on table public.certificate_settings from public, anon, authenticated, service_role;
revoke all on table public.certificates from public, anon, authenticated, service_role;
grant select, update on table public.certificate_settings to service_role;
grant select, insert, update, delete on table public.certificates to service_role;

revoke execute on function public.cms_certificate_guard() from public, anon, authenticated;
revoke execute on function public.cms_certificate_delete_guard() from public, anon, authenticated;
