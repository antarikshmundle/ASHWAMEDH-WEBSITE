-- ASHWAMEDH 2026 — Feedback (Feature 6). docs/architecture/admin-cms.md, decisions FB-01 … FB-10.
-- Additive only: two new tables and one trigger function. No existing object changes.
--
--   feedback_settings  single row: is the public form accepting feedback? (default: NO)
--   feedback_entries   one row per submission: a rating, an optional event, an optional comment.
--                      No name, no contact details, no IP address (privacy notice draft: "a rating
--                      and an optional comment; no name is required").
--
-- Private by default. An entry becomes public only when ALL hold (check constraint):
--   the submitter ticked the separate "may be published" box, it has a comment, an administrator
--   marked it reviewed, and an administrator published it.
-- What the submitter wrote (rating, event, comment, publication consent, privacy consent) can never
-- be changed afterwards (trigger) — moderation is publish / unpublish / status / note / delete only.
--
-- Retention: NOT decided by the owner yet (privacy notice draft: "Feedback: [owner to decide]").
-- No purge function is added until it is; the public form cannot open before the notice is approved.
--
-- Access as for help_requests: nothing for PUBLIC, anon and authenticated; service_role gets exactly
-- what the server needs. The trigger function: no EXECUTE for client roles, SECURITY INVOKER, empty
-- search_path.

-- ---------- settings ----------

create table public.feedback_settings (
  id                     smallint    primary key default 1 check (id = 1),
  accepting_submissions  boolean     not null default false,
  updated_at             timestamptz not null default now()
);
insert into public.feedback_settings (id) values (1);

create trigger feedback_settings_touch
  before update on public.feedback_settings
  for each row execute function public.cms_touch_updated_at();

-- ---------- entries ----------

create table public.feedback_entries (
  id               uuid        primary key default gen_random_uuid(),
  rating           smallint    not null check (rating between 1 and 5),
  -- Optional; null = the festival in general. SET NULL keeps the feedback if an event row ever goes.
  event_slug       text        references public.events_content (event_slug) on delete set null,
  comment          text        check (comment is null or (
                                 comment = btrim(comment) and char_length(comment) between 1 and 1000)),
  -- The submitter's separate, optional permission to show the comment on the website.
  publish_consent  boolean     not null default false,
  status           text        not null default 'new' check (status in ('new', 'reviewed', 'flagged')),
  is_published     boolean     not null default false,
  published_at     timestamptz,
  -- Moderation note. Admin-only.
  admin_note       text        check (admin_note is null or char_length(admin_note) between 1 and 500),
  consent_version  text        not null check (char_length(consent_version) between 1 and 40),
  consented_at     timestamptz not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint feedback_entries_publishable check (
    not is_published or (publish_consent and comment is not null and status = 'reviewed')),
  constraint feedback_entries_published_at check (is_published = (published_at is not null))
);
create index feedback_entries_published on public.feedback_entries (published_at desc)
  where is_published;
create index feedback_entries_status on public.feedback_entries (status, created_at);

-- Keeps the submitter's words unchangeable and published_at in step with is_published (set when
-- published, kept while published, cleared when unpublished). Clients cannot set it otherwise.
create or replace function public.cms_feedback_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (
       new.rating is distinct from old.rating
    -- (clearing it is allowed: that is the ON DELETE SET NULL of the event foreign key)
    or (new.event_slug is distinct from old.event_slug and new.event_slug is not null)
    or new.comment is distinct from old.comment
    or new.publish_consent is distinct from old.publish_consent
    or new.consent_version is distinct from old.consent_version
    or new.consented_at is distinct from old.consented_at
    or new.created_at is distinct from old.created_at
  ) then
    raise exception 'cms_feedback_immutable';
  end if;
  if new.is_published then
    if tg_op = 'UPDATE' and old.is_published then
      new.published_at := old.published_at;
    else
      new.published_at := now();
    end if;
  else
    new.published_at := null;
  end if;
  return new;
end;
$$;

create trigger feedback_entries_guard
  before insert or update on public.feedback_entries
  for each row execute function public.cms_feedback_guard();

create trigger feedback_entries_touch
  before update on public.feedback_entries
  for each row execute function public.cms_touch_updated_at();

-- ---------- access: service role only ----------

alter table public.feedback_settings enable row level security;
alter table public.feedback_entries enable row level security;

revoke all on table public.feedback_settings from public, anon, authenticated, service_role;
revoke all on table public.feedback_entries from public, anon, authenticated, service_role;
grant select, update on table public.feedback_settings to service_role;
grant select, insert, update, delete on table public.feedback_entries to service_role;

revoke execute on function public.cms_feedback_guard() from public, anon, authenticated;
