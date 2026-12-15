-- ASHWAMEDH 2026 — Results & Trophy System (R2-2, migration track M2).
-- docs/requirements/results-trophy-decisions.md · docs/requirements/results-trophy-r2-plan.md
-- Additive only: new tables, functions and triggers. No existing object changes. Independent of the
-- pending migrations 20261213 … 20261217 (track M1), which are reviewed and applied separately.
--
--   departments             the 14 canonical departments (stable IDs = src/data/departments.ts)
--   results_settings        one row: four independent switches, all OFF by default (A-5)
--   event_results           1st / 2nd places in live inventory events (Technomedh, Cultural, Sports)
--   dance_placings          Cultural Dance positions 1–4 (trophy-level; not an inventory event)
--   dance_points            manual Dance points, one active entry per department, 0–100 (U-3, A-6)
--   winner_only_results     Marchpast / Best Ambience Decoration: one active winner each (A-7)
--   trophy_tie_resolutions  manual first-place tie decisions: single or joint, reason, snapshot,
--                           fingerprint, stale / superseded state — permanent (U-5, U-14, U-15)
--   results_history         append-only audit trail of every change to the tables above, written
--                           only by the audit trigger
--
-- Not stored, by design: points, totals, ranks or trophy outcomes (calculated by src/lib/trophies.ts
-- from the records, C-7); the event vertical (it lives only in src/data/events/inventory.ts, so
-- live-event and event→trophy checks are application rules, A-9).
--
-- Result lifecycle (event_results, dance_placings, dance_points, winner_only_results):
--   draft (active, unpublished) ⇄ published (active, published) → voided (final, U-22).
--   * No hard deletes (U-20). A voided record can never change again; a correction is a NEW record.
--   * Voiding needs a reason and sets voided_at (database time) and is_published = false together;
--     it may not change the record's content in the same update.
--   * published_at, voided_at, revision and updated_at are set by the database, never the client.
--   * revision starts at 1 and increases by 1 on every real change (content or lifecycle); a no-op
--     update keeps revision and updated_at. Together with the content, revision is the change
--     marker for the tie-resolution fingerprint (U-23); updated_at is the optimistic-concurrency
--     version used by the admin (project convention).
--   * changed_by is NOT forced on UPDATE (the database cannot tell "omitted" from "unchanged"): every
--     server write path must send it (R2-3 requirement).
--   * "One per …" rules are partial unique indexes over ACTIVE (non-voided) records only.
--
-- Access: RLS on, no policies; nothing for PUBLIC, anon and authenticated; service_role gets exactly
-- what the server needs. Functions: SECURITY INVOKER, empty search_path, no EXECUTE for client roles.

-- ---------- departments ----------

create table public.departments (
  id          text        primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(id) <= 60),
  name        text        not null unique check (name = btrim(name) and char_length(name) between 1 and 120),
  -- Display order only, never a rank or a tiebreak.
  sort_order  smallint    not null unique check (sort_order > 0),
  created_at  timestamptz not null default now()
);

-- Exactly the 14 approved departments (U-8, C-1): no First Year, no legacy Electrical Engineering / E&P.
insert into public.departments (id, name, sort_order) values
  ('mechanical-engineering',            'Mechanical Engineering',            1),
  ('electrical-engineering',            'Electrical Engineering',            2),
  ('chemical-engineering',              'Chemical Engineering',              3),
  ('biotechnology',                     'Biotechnology',                     4),
  ('civil-engineering',                 'Civil Engineering',                 5),
  ('computer-technology',               'Computer Technology',               6),
  ('computer-science-engineering',      'Computer Science Engineering',      7),
  ('information-technology',            'Information Technology',            8),
  ('electronics-and-telecommunication', 'Electronics and Telecommunication', 9),
  ('electronics-and-communication',     'Electronics and Communication',     10),
  ('industrial-iot',                    'Industrial IOT',                    11),
  ('robotics-and-ai',                   'Robotics and AI',                   12),
  ('ai-and-ds',                         'AI & DS',                           13),
  ('aeronautical-engineering',          'Aeronautical Engineering',          14)
on conflict (id) do nothing;

-- ---------- settings ----------

create table public.results_settings (
  id                          smallint    primary key default 1 check (id = 1),
  -- Four independent switches (C-11). None publishes, unpublishes or deletes a result.
  public_leaderboard_visible  boolean     not null default false,
  homepage_section_visible    boolean     not null default false,
  dance_results_visible       boolean     not null default false,
  dance_points_enabled        boolean     not null default false,
  -- Shared admin account identifier of the last change; null = the row seeded by this migration.
  changed_by                  text        check (changed_by is null or (changed_by = btrim(changed_by) and char_length(changed_by) between 1 and 60)),
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);
insert into public.results_settings (id) values (1) on conflict (id) do nothing;

create trigger results_settings_touch
  before update on public.results_settings
  for each row execute function public.cms_touch_updated_at();

-- ---------- result tables ----------
-- Shared columns (identical in the four tables):
--   is_published / published_at, voided_at / void_reason, admin_note (admin-only), optional
--   evidence (U-13: kind + reference together, date optional, never required to publish),
--   changed_by (shared admin account identifier, U-14), revision, created_at, updated_at.

create table public.event_results (
  id                uuid        primary key default gen_random_uuid(),
  -- A live inventory event of the right trophy is checked by the application (A-9).
  event_slug        text        not null references public.events_content (event_slug) on delete restrict,
  position          smallint    not null check (position in (1, 2)),
  department_id     text        not null references public.departments (id) on delete restrict,
  is_published      boolean     not null default false,
  published_at      timestamptz,
  voided_at         timestamptz,
  void_reason       text        check (void_reason is null or (void_reason = btrim(void_reason) and char_length(void_reason) between 1 and 500)),
  admin_note        text        check (admin_note is null or char_length(admin_note) between 1 and 500),
  source_kind       text        check (source_kind in ('official-pdf', 'official-form', 'owner-confirmed')),
  source_reference  text        check (source_reference is null or (source_reference = btrim(source_reference) and char_length(source_reference) between 1 and 200)),
  source_date       date,
  changed_by        text        not null check (changed_by = btrim(changed_by) and char_length(changed_by) between 1 and 60),
  revision          integer     not null default 1 check (revision > 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint event_results_published_at check (is_published = (published_at is not null)),
  constraint event_results_void check ((voided_at is null) = (void_reason is null)),
  constraint event_results_void_unpublished check (voided_at is null or not is_published),
  constraint event_results_source check (
    (source_kind is null) = (source_reference is null) and (source_date is null or source_kind is not null))
);
-- One position per department per event (U-2, U-17); any number may share a position (no unique on it).
create unique index event_results_one_per_department
  on public.event_results (event_slug, department_id) where voided_at is null;
create index event_results_event on public.event_results (event_slug);
create index event_results_department on public.event_results (department_id);

create table public.dance_placings (
  id                uuid        primary key default gen_random_uuid(),
  position          smallint    not null check (position between 1 and 4),
  department_id     text        not null references public.departments (id) on delete restrict,
  is_published      boolean     not null default false,
  published_at      timestamptz,
  voided_at         timestamptz,
  void_reason       text        check (void_reason is null or (void_reason = btrim(void_reason) and char_length(void_reason) between 1 and 500)),
  admin_note        text        check (admin_note is null or char_length(admin_note) between 1 and 500),
  source_kind       text        check (source_kind in ('official-pdf', 'official-form', 'owner-confirmed')),
  source_reference  text        check (source_reference is null or (source_reference = btrim(source_reference) and char_length(source_reference) between 1 and 200)),
  source_date       date,
  changed_by        text        not null check (changed_by = btrim(changed_by) and char_length(changed_by) between 1 and 60),
  revision          integer     not null default 1 check (revision > 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint dance_placings_published_at check (is_published = (published_at is not null)),
  constraint dance_placings_void check ((voided_at is null) = (void_reason is null)),
  constraint dance_placings_void_unpublished check (voided_at is null or not is_published),
  constraint dance_placings_source check (
    (source_kind is null) = (source_reference is null) and (source_date is null or source_kind is not null))
);
-- One department per position (U-10) and one position per department (U-2); partial entry is fine (U-4).
create unique index dance_placings_one_per_position
  on public.dance_placings (position) where voided_at is null;
create unique index dance_placings_one_per_department
  on public.dance_placings (department_id) where voided_at is null;

create table public.dance_points (
  id                uuid        primary key default gen_random_uuid(),
  department_id     text        not null references public.departments (id) on delete restrict,
  -- Whole numbers 0–100 inclusive (U-3). Counted only for the Dance Trophy, only when published (A-6).
  -- numeric (not an integer type) so a fraction is REJECTED instead of silently rounded.
  points            numeric     not null check (points = trunc(points) and points between 0 and 100),
  is_published      boolean     not null default false,
  published_at      timestamptz,
  voided_at         timestamptz,
  void_reason       text        check (void_reason is null or (void_reason = btrim(void_reason) and char_length(void_reason) between 1 and 500)),
  admin_note        text        check (admin_note is null or char_length(admin_note) between 1 and 500),
  source_kind       text        check (source_kind in ('official-pdf', 'official-form', 'owner-confirmed')),
  source_reference  text        check (source_reference is null or (source_reference = btrim(source_reference) and char_length(source_reference) between 1 and 200)),
  source_date       date,
  changed_by        text        not null check (changed_by = btrim(changed_by) and char_length(changed_by) between 1 and 60),
  revision          integer     not null default 1 check (revision > 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint dance_points_published_at check (is_published = (published_at is not null)),
  constraint dance_points_void check ((voided_at is null) = (void_reason is null)),
  constraint dance_points_void_unpublished check (voided_at is null or not is_published),
  constraint dance_points_source check (
    (source_kind is null) = (source_reference is null) and (source_date is null or source_kind is not null))
);
-- At most one active entry per department (A-6).
create unique index dance_points_one_per_department
  on public.dance_points (department_id) where voided_at is null;

create table public.winner_only_results (
  id                uuid        primary key default gen_random_uuid(),
  trophy            text        not null check (trophy in ('marchpast', 'best-ambience-decoration')),
  department_id     text        not null references public.departments (id) on delete restrict,
  is_published      boolean     not null default false,
  published_at      timestamptz,
  voided_at         timestamptz,
  void_reason       text        check (void_reason is null or (void_reason = btrim(void_reason) and char_length(void_reason) between 1 and 500)),
  admin_note        text        check (admin_note is null or char_length(admin_note) between 1 and 500),
  source_kind       text        check (source_kind in ('official-pdf', 'official-form', 'owner-confirmed')),
  source_reference  text        check (source_reference is null or (source_reference = btrim(source_reference) and char_length(source_reference) between 1 and 200)),
  source_date       date,
  changed_by        text        not null check (changed_by = btrim(changed_by) and char_length(changed_by) between 1 and 60),
  revision          integer     not null default 1 check (revision > 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint winner_only_results_published_at check (is_published = (published_at is not null)),
  constraint winner_only_results_void check ((voided_at is null) = (void_reason is null)),
  constraint winner_only_results_void_unpublished check (voided_at is null or not is_published),
  constraint winner_only_results_source check (
    (source_kind is null) = (source_reference is null) and (source_date is null or source_kind is not null))
);
-- Exactly one active winner per trophy; joint winners rejected (A-7). No points column.
create unique index winner_only_results_one_per_trophy
  on public.winner_only_results (trophy) where voided_at is null;

-- Lifecycle guard shared by the four result tables (see the header).
-- Errors: results_insert_voided, results_immutable (id / created_at), results_voided_final,
--         results_void_with_changes.
create or replace function public.cms_results_record_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  -- Columns the lifecycle manages; everything else is the record's content.
  control constant text[] := array[
    'is_published', 'published_at', 'voided_at', 'void_reason', 'admin_note',
    'changed_by', 'revision', 'updated_at'];
begin
  if tg_op = 'INSERT' then
    if new.voided_at is not null or new.void_reason is not null then
      raise exception 'results_insert_voided';
    end if;
    new.published_at := case when new.is_published then now() else null end;
    new.revision := 1;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;

  if old.voided_at is not null then
    raise exception 'results_voided_final';
  end if;
  if new.id is distinct from old.id or new.created_at is distinct from old.created_at then
    raise exception 'results_immutable';
  end if;

  if new.voided_at is not null or new.void_reason is not null then
    -- Voiding: content unchanged; the reason is required by the table's check constraint.
    if (to_jsonb(new) - control) is distinct from (to_jsonb(old) - control) then
      raise exception 'results_void_with_changes';
    end if;
    new.voided_at := now();
    new.is_published := false;
  end if;

  new.published_at := case
    when new.is_published and not old.is_published then now()
    when new.is_published then old.published_at
    else null end;
  -- No-op update (nothing but revision / updated_at would differ, e.g. a repeated "Publish"): keep
  -- the revision and the version, so it neither makes a tie resolution stale (U-23) nor breaks the
  -- admin's optimistic version. Any real content or lifecycle change continues below.
  if (to_jsonb(new) - array['revision', 'updated_at'])
     = (to_jsonb(old) - array['revision', 'updated_at']) then
    new.revision := old.revision;
    new.updated_at := old.updated_at;
    return new;
  end if;
  new.revision := old.revision + 1;
  new.updated_at := now();
  return new;
end;
$$;

-- No hard deletes (U-20).
create or replace function public.cms_results_no_delete()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'results_no_delete';
end;
$$;

create trigger event_results_guard before insert or update on public.event_results
  for each row execute function public.cms_results_record_guard();
create trigger event_results_no_delete before delete on public.event_results
  for each row execute function public.cms_results_no_delete();
create trigger dance_placings_guard before insert or update on public.dance_placings
  for each row execute function public.cms_results_record_guard();
create trigger dance_placings_no_delete before delete on public.dance_placings
  for each row execute function public.cms_results_no_delete();
create trigger dance_points_guard before insert or update on public.dance_points
  for each row execute function public.cms_results_record_guard();
create trigger dance_points_no_delete before delete on public.dance_points
  for each row execute function public.cms_results_no_delete();
create trigger winner_only_results_guard before insert or update on public.winner_only_results
  for each row execute function public.cms_results_record_guard();
create trigger winner_only_results_no_delete before delete on public.winner_only_results
  for each row execute function public.cms_results_no_delete();

-- ---------- manual trophy tie resolutions ----------

create table public.trophy_tie_resolutions (
  id                       uuid        primary key default gen_random_uuid(),
  -- Only trophies whose first place can tie; never the winner-only trophies.
  trophy                   text        not null check (trophy in ('technomedh', 'cultural-events', 'cultural-dance', 'sports')),
  -- The tied first place when the decision was made: [{"department_id": …, "points": …}, …] —
  -- at least two distinct departments, all on the same whole-number total (checked by trigger).
  tied_snapshot            jsonb       not null check (jsonb_typeof(tied_snapshot) = 'array'),
  -- One department = single winner; several = joint award (U-15). A subset of the tied departments.
  resolved_department_ids  text[]      not null check (
                             cardinality(resolved_department_ids) >= 1
                             and array_position(resolved_department_ids, null) is null),
  outcome                  text        generated always as (
                             case when cardinality(resolved_department_ids) = 1 then 'single' else 'joint' end) stored,
  -- SHA-256 (hex) of the trophy's underlying result set (src/lib/trophies.ts resultSetFingerprint).
  result_set_fingerprint   text        not null check (result_set_fingerprint ~ '^[0-9a-f]{64}$'),
  reason                   text        not null check (reason = btrim(reason) and char_length(reason) between 1 and 500),
  -- Shared admin account identifier — never a named person (U-14).
  resolved_by              text        not null check (resolved_by = btrim(resolved_by) and char_length(resolved_by) between 1 and 60),
  resolved_at              timestamptz not null default now(),
  is_published             boolean     not null default false,
  -- Set once by the server when it finds the result set changed (U-23); staleness itself is always
  -- re-derived by comparing fingerprints, this column records when it was noticed.
  stale_at                 timestamptz,
  superseded_at            timestamptz,
  superseded_by            uuid        references public.trophy_tie_resolutions (id) on delete restrict
                                       deferrable initially deferred,
  updated_at               timestamptz not null default now(),
  constraint trophy_tie_resolutions_superseded check ((superseded_at is null) = (superseded_by is null)),
  constraint trophy_tie_resolutions_not_self check (superseded_by is distinct from id),
  -- A superseded decision is never public (the guard gives the clearer error first).
  constraint trophy_tie_resolutions_superseded_unpublished check (superseded_at is null or not is_published)
);
-- At most one current (non-superseded) resolution per trophy.
create unique index trophy_tie_resolutions_one_current
  on public.trophy_tie_resolutions (trophy) where superseded_at is null;
create index trophy_tie_resolutions_trophy on public.trophy_tie_resolutions (trophy, resolved_at desc);

-- Writing a decision (INSERT) and superseding one are reserved to cms_record_tie_resolution(): it
-- sets the transaction-local marker cms.tie_resolution_write to the id of the resolution it is
-- inserting, and the guard accepts an INSERT / supersession only for exactly that id. A plain
-- INSERT or a direct "set superseded_*" UPDATE (e.g. through the REST API) is refused. The marker is
-- a guard against API misuse, not a privilege boundary (a role running raw SQL could set it), so
-- the link itself is also checked structurally at commit by cms_tie_supersession_check().
-- A superseded decision is unpublished by the function in the same transaction and can never be
-- published again (it stays as a permanent, non-public record of the chain).
-- Errors: results_tie_snapshot_invalid, results_tie_resolution_invalid, results_resolution_immutable,
--         results_resolution_direct_write, results_resolution_superseded_publish.
create or replace function public.cms_tie_resolution_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n_items      integer;
  n_distinct   integer;
  n_totals     integer;
  all_valid    boolean;
  tied_ids     text[];
  -- 'outcome' is a generated column: it is NULL in NEW inside a BEFORE trigger, so it is excluded
  -- from the comparison (it is derived from resolved_department_ids, which is compared).
  mutable_cols constant text[] := array['is_published', 'stale_at', 'superseded_at', 'superseded_by', 'updated_at', 'outcome'];
begin
  if tg_op = 'INSERT' then
    if current_setting('cms.tie_resolution_write', true) is distinct from new.id::text then
      raise exception 'results_resolution_direct_write';
    end if;
    -- This trigger runs before the table's check constraints, so test the shape first.
    if jsonb_typeof(new.tied_snapshot) is distinct from 'array' then
      raise exception 'results_tie_snapshot_invalid';
    end if;
    select count(*),
           count(distinct e->>'department_id'),
           count(distinct e->'points'),
           -- CASE (not AND) so jsonb_object_keys never sees a non-object.
           coalesce(bool_and(case when jsonb_typeof(e) = 'object' then
             (select count(*) from jsonb_object_keys(e)) = 2
             and jsonb_typeof(e->'department_id') = 'string'
             and jsonb_typeof(e->'points') = 'number'
             and (e->>'points') ~ '^[0-9]+$'
             and exists (select 1 from public.departments d where d.id = e->>'department_id')
           else false end), false),
           array_agg(e->>'department_id')
      into n_items, n_distinct, n_totals, all_valid, tied_ids
      from jsonb_array_elements(new.tied_snapshot) e;
    if n_items < 2 or n_distinct <> n_items or n_totals <> 1 or not all_valid then
      raise exception 'results_tie_snapshot_invalid';
    end if;
    if not (new.resolved_department_ids <@ tied_ids)
       or (select count(distinct x) from unnest(new.resolved_department_ids) x)
          <> cardinality(new.resolved_department_ids) then
      raise exception 'results_tie_resolution_invalid';
    end if;
    new.resolved_at := now();
    new.updated_at := now();
    new.stale_at := null;
    new.superseded_at := null;
    new.superseded_by := null;
    return new;
  end if;

  -- UPDATE: the decision itself is permanent; only publication, stale and superseded can change,
  -- and stale / superseded only once (null → set).
  if (to_jsonb(new) - mutable_cols) is distinct from (to_jsonb(old) - mutable_cols)
     or (old.stale_at is not null and new.stale_at is distinct from old.stale_at)
     or (old.superseded_at is not null and (new.superseded_at is distinct from old.superseded_at
                                            or new.superseded_by is distinct from old.superseded_by)) then
    raise exception 'results_resolution_immutable';
  end if;
  if new.is_published and (old.superseded_at is not null or new.superseded_at is not null
                           or new.superseded_by is not null) then
    raise exception 'results_resolution_superseded_publish';
  end if;
  if old.stale_at is null and new.stale_at is not null then
    new.stale_at := now();
  end if;
  if old.superseded_at is null and (new.superseded_at is not null or new.superseded_by is not null) then
    -- Only cms_record_tie_resolution() supersedes, and only in favour of the row it is inserting.
    if new.superseded_by is null
       or current_setting('cms.tie_resolution_write', true) is distinct from new.superseded_by::text then
      raise exception 'results_resolution_direct_write';
    end if;
    new.superseded_at := now();
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- Checked at COMMIT (deferred), when the replacement row exists: a superseded resolution must point
-- to a resolution of the SAME trophy that was recorded in the SAME transaction as the superseding
-- (resolved_at = superseded_at, both now()), hence newer, and that does not point back to it.
-- Error: results_supersession_invalid.
create or replace function public.cms_tie_supersession_check()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target public.trophy_tie_resolutions%rowtype;
begin
  select * into target from public.trophy_tie_resolutions where id = new.superseded_by;
  if not found
     or target.trophy is distinct from new.trophy
     or target.resolved_at is distinct from new.superseded_at
     or target.resolved_at < new.resolved_at
     or target.superseded_by is not distinct from new.id then
    raise exception 'results_supersession_invalid';
  end if;
  return null;
end;
$$;

create trigger trophy_tie_resolutions_guard before insert or update on public.trophy_tie_resolutions
  for each row execute function public.cms_tie_resolution_guard();
create constraint trigger trophy_tie_resolutions_supersession
  after update on public.trophy_tie_resolutions
  deferrable initially deferred
  for each row when (old.superseded_by is null and new.superseded_by is not null)
  execute function public.cms_tie_supersession_check();
create trigger trophy_tie_resolutions_no_delete before delete on public.trophy_tie_resolutions
  for each row execute function public.cms_results_no_delete();

-- Records a new resolution for a trophy in one transaction: checks that the caller saw the current
-- one (p_expected_current, null = none), supersedes and unpublishes it, inserts the new one
-- (published only if p_publish). The old record stays. The server builds p_tied_snapshot and
-- p_fingerprint from a fresh database read, never from request input (R2-3).
-- Two concurrent FIRST resolutions (no current row to lock) both pass the check; the second insert
-- then fails on trophy_tie_resolutions_one_current (SQLSTATE 23505), which the server maps to a
-- version conflict (R2-3).
-- Errors: cms_version_conflict, plus the guards' errors.
create or replace function public.cms_record_tie_resolution(
  p_trophy            text,
  p_expected_current  uuid,
  p_tied_snapshot     jsonb,
  p_resolved          text[],
  p_fingerprint       text,
  p_reason            text,
  p_resolved_by       text,
  p_publish           boolean
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_id uuid;
  new_id     uuid := gen_random_uuid();
begin
  select id into current_id
    from public.trophy_tie_resolutions
   where trophy = p_trophy and superseded_at is null
   for update;
  if current_id is distinct from p_expected_current then
    raise exception 'cms_version_conflict';
  end if;
  -- Authorise exactly this write for the guard (transaction-local), and clear it afterwards.
  perform set_config('cms.tie_resolution_write', new_id::text, true);
  if current_id is not null then
    -- The replaced decision leaves the public site in the same transaction; its record stays.
    update public.trophy_tie_resolutions
       set superseded_at = now(), superseded_by = new_id, is_published = false
     where id = current_id;
  end if;
  insert into public.trophy_tie_resolutions
    (id, trophy, tied_snapshot, resolved_department_ids, result_set_fingerprint, reason, resolved_by, is_published)
  values
    (new_id, p_trophy, p_tied_snapshot, p_resolved, p_fingerprint, p_reason, p_resolved_by, coalesce(p_publish, false));
  perform set_config('cms.tie_resolution_write', '', true);
  return new_id;
end;
$$;

-- ---------- append-only history ----------

create table public.results_history (
  id          bigint      generated always as identity primary key,
  table_name  text        not null check (table_name in (
                'results_settings', 'event_results', 'dance_placings', 'dance_points',
                'winner_only_results', 'trophy_tie_resolutions')),
  record_id   text        not null,
  action      text        not null check (action in ('insert', 'update')),
  -- Shared admin account identifier (null for the migration's own rows) — never a named person.
  changed_by  text,
  before      jsonb,
  after       jsonb       not null,
  changed_at  timestamptz not null default now(),
  constraint results_history_before check ((action = 'update') = (before is not null))
);
create index results_history_record on public.results_history (table_name, record_id, id);

create or replace function public.cms_results_history_record()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  after_row jsonb := to_jsonb(new);
begin
  -- A no-op update (only updated_at may differ) is not a change and is not recorded.
  if tg_op = 'UPDATE' and (after_row - 'updated_at') = (to_jsonb(old) - 'updated_at') then
    return null;
  end if;
  insert into public.results_history (table_name, record_id, action, changed_by, before, after)
  values (
    tg_table_name,
    after_row->>'id',
    lower(tg_op),
    coalesce(after_row->>'changed_by', after_row->>'resolved_by'),
    case when tg_op = 'UPDATE' then to_jsonb(old) else null end,
    after_row);
  return null;
end;
$$;

create or replace function public.cms_results_history_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'results_history_append_only';
end;
$$;

-- Only the audit trigger may write history. It runs as an AFTER trigger (depth 1), so its INSERT
-- fires this BEFORE trigger at depth 2; a direct INSERT by any role (including service_role, which
-- needs INSERT because the audit trigger is SECURITY INVOKER) fires it at depth 1 and is refused.
-- No SECURITY DEFINER is needed. Error: results_history_direct_insert.
create or replace function public.cms_results_history_insert_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if pg_trigger_depth() < 2 then
    raise exception 'results_history_direct_insert';
  end if;
  return new;
end;
$$;

create trigger results_history_insert_only_by_trigger before insert on public.results_history
  for each row execute function public.cms_results_history_insert_guard();
create trigger results_history_no_change before update or delete on public.results_history
  for each row execute function public.cms_results_history_guard();
create trigger results_history_no_truncate before truncate on public.results_history
  for each statement execute function public.cms_results_history_guard();

create trigger results_settings_history after update on public.results_settings
  for each row execute function public.cms_results_history_record();
create trigger event_results_history after insert or update on public.event_results
  for each row execute function public.cms_results_history_record();
create trigger dance_placings_history after insert or update on public.dance_placings
  for each row execute function public.cms_results_history_record();
create trigger dance_points_history after insert or update on public.dance_points
  for each row execute function public.cms_results_history_record();
create trigger winner_only_results_history after insert or update on public.winner_only_results
  for each row execute function public.cms_results_history_record();
create trigger trophy_tie_resolutions_history after insert or update on public.trophy_tie_resolutions
  for each row execute function public.cms_results_history_record();

-- ---------- access: service role only ----------

alter table public.departments enable row level security;
alter table public.results_settings enable row level security;
alter table public.event_results enable row level security;
alter table public.dance_placings enable row level security;
alter table public.dance_points enable row level security;
alter table public.winner_only_results enable row level security;
alter table public.trophy_tie_resolutions enable row level security;
alter table public.results_history enable row level security;

revoke all on table
  public.departments, public.results_settings, public.event_results, public.dance_placings,
  public.dance_points, public.winner_only_results, public.trophy_tie_resolutions, public.results_history
  from public, anon, authenticated, service_role;

-- The master is read-only for the application; it changes only through a reviewed migration.
grant select on table public.departments to service_role;
grant select, update on table public.results_settings to service_role;
-- No DELETE anywhere (U-20); the guards enforce the lifecycle.
grant select, insert, update on table
  public.event_results, public.dance_placings, public.dance_points, public.winner_only_results,
  public.trophy_tie_resolutions
  to service_role;
-- Append-only. INSERT is needed only because the audit trigger runs as the invoker; direct inserts
-- are refused by results_history_insert_only_by_trigger.
grant select, insert on table public.results_history to service_role;

revoke execute on function public.cms_results_record_guard() from public, anon, authenticated;
revoke execute on function public.cms_results_no_delete() from public, anon, authenticated;
revoke execute on function public.cms_tie_resolution_guard() from public, anon, authenticated;
revoke execute on function public.cms_results_history_record() from public, anon, authenticated;
revoke execute on function public.cms_results_history_guard() from public, anon, authenticated;
revoke execute on function public.cms_results_history_insert_guard() from public, anon, authenticated;
revoke execute on function public.cms_tie_supersession_check() from public, anon, authenticated;
revoke execute on function public.cms_record_tie_resolution(text, uuid, jsonb, text[], text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.cms_record_tie_resolution(text, uuid, jsonb, text[], text, text, text, boolean)
  to service_role;
