-- ASHWAMEDH 2026 — Leaderboard (Feature 4, owner direction 2026-12-10, LB-01 … LB-08).
-- docs/architecture/admin-cms.md. Additive only; nothing is seeded except the hidden settings row.
--
--   leaderboard_settings  exactly one row (id = 1): is_visible switches the public page (default OFF)
--   leaderboard_entrants  one participant (individual) or team; unique per type + name + affiliation
--                         (case- and space-insensitive), so the same entrant cannot exist twice
--   leaderboard_results   the points one entrant earned in one event (events_content), with the
--                         official source; at most ONE result per entrant and event
--
-- Totals and ranks are never stored: they are calculated from the published results each time, so
-- editing or deleting a result can never leave a stale total behind. An entrant with results cannot
-- be deleted (RESTRICT): its results are deleted first, deliberately. New entrants and results start
-- unpublished; the public sees a result only when the page is visible AND the entrant AND the result
-- are published. No contact details are stored. Access: RLS on, no policies, nothing for anon /
-- authenticated — the site reads and writes through the server's service-role client only.

create table public.leaderboard_settings (
  id         smallint primary key default 1 check (id = 1),
  -- OFF by default: the public page shows nothing until the admin publishes the leaderboard.
  is_visible boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.leaderboard_settings (id) values (1) on conflict (id) do nothing;

create trigger leaderboard_settings_touch before update on public.leaderboard_settings
  for each row execute function public.cms_touch_updated_at();

create table public.leaderboard_entrants (
  id              uuid primary key default gen_random_uuid(),
  entrant_type    text not null check (entrant_type in ('individual', 'team')),
  -- Stored tidy (trimmed); the server also collapses inner spaces.
  name            text not null check (btrim(name) <> '' and name = btrim(name) and char_length(name) <= 120),
  -- Optional public line, e.g. department or college. Never contact details.
  affiliation     text check (affiliation is null or (btrim(affiliation) <> '' and affiliation = btrim(affiliation) and char_length(affiliation) <= 120)),
  name_key        text generated always as (lower(regexp_replace(name, '\s+', ' ', 'g'))) stored,
  affiliation_key text generated always as (coalesce(lower(regexp_replace(affiliation, '\s+', ' ', 'g')), '')) stored,
  -- OFF by default: a new entrant is never public until the admin publishes it.
  is_published    boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint leaderboard_entrants_unique unique (entrant_type, name_key, affiliation_key)
);

create trigger leaderboard_entrants_touch before update on public.leaderboard_entrants
  for each row execute function public.cms_touch_updated_at();

create table public.leaderboard_results (
  id               uuid primary key default gen_random_uuid(),
  entrant_id       uuid not null references public.leaderboard_entrants (id) on delete restrict,
  event_slug       text not null references public.events_content (event_slug) on delete restrict,
  -- Whole points only: exact sums, no rounding differences between the database and the site.
  points           integer not null check (points between 0 and 100000),
  -- Admin-only remark (never shown publicly).
  note             text check (note is null or (btrim(note) <> '' and char_length(note) <= 200)),
  -- OFF by default: a new result is never public until the admin publishes it.
  is_published     boolean not null default false,
  source_kind      text not null check (source_kind in ('official-pdf', 'official-form', 'owner-confirmed')),
  source_reference text not null check (btrim(source_reference) <> '' and char_length(source_reference) <= 200),
  source_date      date not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint leaderboard_results_one_per_event unique (entrant_id, event_slug)
);

create index leaderboard_results_event on public.leaderboard_results (event_slug);
create index leaderboard_results_published on public.leaderboard_results (is_published);

create trigger leaderboard_results_touch before update on public.leaderboard_results
  for each row execute function public.cms_touch_updated_at();

alter table public.leaderboard_settings enable row level security;
alter table public.leaderboard_entrants enable row level security;
alter table public.leaderboard_results enable row level security;
revoke all on table public.leaderboard_settings, public.leaderboard_entrants, public.leaderboard_results
  from anon, authenticated;
