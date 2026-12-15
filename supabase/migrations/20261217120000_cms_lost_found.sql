-- ASHWAMEDH 2026 — Lost & Found (Feature 8). docs/architecture/admin-cms.md, decisions LF-01 … LF-14.
-- Additive only: four new tables, five trigger functions and two retention functions. No existing
-- object changes.
--
--   lost_found_settings  single row: are public reports and claims accepted? (default: NO)
--   lost_found_items     one row per report of a lost or found item — PERSONAL DATA (reporter's name,
--                        e-mail / phone, exact location, description). The public listing may read ONLY
--                        the separate public_* columns an administrator wrote when approving, plus
--                        report_type, category, item_date and status — and only for approved rows.
--   lost_found_claims    one row per claim ("this is mine" for a found item, "I found this" for a lost
--                        one) — PERSONAL DATA (name, e-mail / phone, identifying details). Never public.
--   lost_found_history   audit trail written ONLY by triggers: report received, moderation and status
--                        changes, claim received and claim status changes, with times. No personal data.
--
-- Rules the database enforces (the app checks them too):
--   * A new report is always pending / open with no public text; a new claim is always "new".
--   * What a reporter or claimant submitted can never be changed afterwards (trigger) — including the
--     report's category and date.
--   * Approved ⇒ a public title and an approximate public location exist (check).
--   * Claims only for approved, not yet returned items. Claim lifecycle:
--       new → verified | rejected,  verified → handed-over | rejected,  rejected → new,
--       handed-over is final; at most ONE verified or handed-over claim per item (partial unique
--       index; a rejected claim leaves it and may be reopened as new, then verified again).
--     Verifying a claim marks an open item "claimed"; a handover marks it "returned"; rejecting or
--     deleting the verified claim marks a "claimed" item "open" again (never a returned one).
--   * approved_at / handed_over_at are set by the database.
--
-- No photos: the only storage buckets that serve files are public-read (LF-10).
--
-- Retention (SF-09, approved): reports and claims become eligible for deletion 30 days after the
-- festival ends (festival_settings.festival_ends_at). While the end time is not set nothing is
-- eligible. Purging is manual and bounded (/admin/retention); claims and history go with their item.
--
-- Access as for help_requests: nothing for PUBLIC, anon and authenticated; service_role gets exactly
-- what the server needs (history: SELECT and INSERT only — the app can neither edit nor delete it).
-- Functions: SECURITY INVOKER, empty search_path, no EXECUTE for client roles.

-- ---------- settings ----------

create table public.lost_found_settings (
  id                     smallint    primary key default 1 check (id = 1),
  accepting_submissions  boolean     not null default false,
  updated_at             timestamptz not null default now()
);
insert into public.lost_found_settings (id) values (1);

create trigger lost_found_settings_touch
  before update on public.lost_found_settings
  for each row execute function public.cms_touch_updated_at();

-- ---------- items ----------

create table public.lost_found_items (
  id                  uuid        primary key default gen_random_uuid(),
  -- Given to the reporter after submitting so they can quote it. Never shown publicly (the public
  -- listing identifies items by id), so quoting it is evidence of being the reporter.
  reference           text        not null unique check (reference ~ '^LF-[0-9A-HJKMNP-TV-Z]{8}$'),
  report_type         text        not null check (report_type in ('lost', 'found')),
  category            text        not null check (category in (
                        'phones-electronics', 'bags-wallets', 'id-documents', 'keys', 'clothing',
                        'jewellery-watches', 'books-stationery', 'other')),
  item_date           date        not null,
  -- The reporter's own words: private.
  title               text        not null
                                  check (title = btrim(title) and char_length(title) between 3 and 80),
  location            text        not null
                                  check (location = btrim(location) and char_length(location) between 2 and 120),
  description         text        not null
                                  check (description = btrim(description) and char_length(description) between 10 and 1000),
  reporter_name       text        not null
                                  check (reporter_name = btrim(reporter_name) and char_length(reporter_name) between 1 and 100),
  contact_email       text        check (contact_email is null or (
                                    char_length(contact_email) <= 254
                                    and contact_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')),
  contact_phone       text        check (contact_phone is null or (
                                    char_length(contact_phone) <= 30
                                    and contact_phone ~ '^\+?[0-9 ()-]+$'
                                    and char_length(regexp_replace(contact_phone, '\D', '', 'g')) between 3 and 15)),
  -- Written by an administrator for the public listing (safe, approximate, no identifying details).
  public_title        text        check (public_title is null or (
                                    public_title = btrim(public_title) and char_length(public_title) between 3 and 80)),
  public_location     text        check (public_location is null or (
                                    public_location = btrim(public_location) and char_length(public_location) between 2 and 120)),
  public_description  text        check (public_description is null or (
                                    public_description = btrim(public_description) and char_length(public_description) between 1 and 500)),
  moderation          text        not null default 'pending'
                                  check (moderation in ('pending', 'approved', 'rejected')),
  status              text        not null default 'open' check (status in ('open', 'claimed', 'returned')),
  approved_at         timestamptz,
  -- Admin-only.
  admin_note          text        check (admin_note is null or char_length(admin_note) between 1 and 1000),
  consent_version     text        not null check (char_length(consent_version) between 1 and 40),
  consented_at        timestamptz not null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint lost_found_items_contact check (contact_email is not null or contact_phone is not null),
  constraint lost_found_items_public check (
    moderation <> 'approved' or (public_title is not null and public_location is not null)),
  constraint lost_found_items_approved_at check ((moderation = 'approved') = (approved_at is not null))
);
create index lost_found_items_listing on public.lost_found_items (approved_at desc)
  where moderation = 'approved';
create index lost_found_items_moderation on public.lost_found_items (moderation, created_at);

create or replace function public.cms_lost_found_item_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.item_date > current_date + 1 then
      raise exception 'cms_invalid_payload';
    end if;
    new.moderation := 'pending';
    new.status := 'open';
    new.public_title := null;
    new.public_location := null;
    new.public_description := null;
    new.admin_note := null;
    new.approved_at := null;
    return new;
  end if;
  if new.reference is distinct from old.reference
    or new.report_type is distinct from old.report_type
    or new.category is distinct from old.category
    or new.item_date is distinct from old.item_date
    or new.title is distinct from old.title
    or new.location is distinct from old.location
    or new.description is distinct from old.description
    or new.reporter_name is distinct from old.reporter_name
    or new.contact_email is distinct from old.contact_email
    or new.contact_phone is distinct from old.contact_phone
    or new.consent_version is distinct from old.consent_version
    or new.consented_at is distinct from old.consented_at
    or new.created_at is distinct from old.created_at
  then
    raise exception 'cms_lost_found_immutable';
  end if;
  if new.moderation = 'approved' then
    if old.moderation = 'approved' then
      new.approved_at := old.approved_at;
    else
      new.approved_at := now();
    end if;
  else
    new.approved_at := null;
  end if;
  return new;
end;
$$;

create trigger lost_found_items_guard
  before insert or update on public.lost_found_items
  for each row execute function public.cms_lost_found_item_guard();

create trigger lost_found_items_touch
  before update on public.lost_found_items
  for each row execute function public.cms_touch_updated_at();

-- ---------- claims ----------

create table public.lost_found_claims (
  id              uuid        primary key default gen_random_uuid(),
  item_id         uuid        not null references public.lost_found_items (id) on delete cascade,
  reference       text        not null unique check (reference ~ '^LC-[0-9A-HJKMNP-TV-Z]{8}$'),
  claimant_name   text        not null
                              check (claimant_name = btrim(claimant_name) and char_length(claimant_name) between 1 and 100),
  contact_email   text        check (contact_email is null or (
                                char_length(contact_email) <= 254
                                and contact_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')),
  contact_phone   text        check (contact_phone is null or (
                                char_length(contact_phone) <= 30
                                and contact_phone ~ '^\+?[0-9 ()-]+$'
                                and char_length(regexp_replace(contact_phone, '\D', '', 'g')) between 3 and 15)),
  -- Identifying details only the owner / finder would know. Private.
  message         text        not null
                              check (message = btrim(message) and char_length(message) between 10 and 1000),
  status          text        not null default 'new'
                              check (status in ('new', 'verified', 'rejected', 'handed-over')),
  handed_over_at  timestamptz,
  -- Admin-only: how the claim was verified, handover details. Never ID numbers.
  admin_note      text        check (admin_note is null or char_length(admin_note) between 1 and 1000),
  consent_version text        not null check (char_length(consent_version) between 1 and 40),
  consented_at    timestamptz not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint lost_found_claims_contact check (contact_email is not null or contact_phone is not null),
  constraint lost_found_claims_handed_over check ((status = 'handed-over') = (handed_over_at is not null))
);
create index lost_found_claims_item on public.lost_found_claims (item_id, created_at);
-- At most one ACTIVE claim per item: one verified (being checked / awaiting handover) or handed-over
-- claim. A verified claim becomes handed-over without leaving the set, so this also means at most one
-- handover. New and rejected claims are outside it, so a rejected claim can be reopened (rejected →
-- new) freely; verifying it again is refused while another claim is active. Under concurrency the
-- index is the final arbiter: a second verification waits for, then fails against, the first.
create unique index lost_found_claims_one_active on public.lost_found_claims (item_id)
  where status in ('verified', 'handed-over');

create or replace function public.cms_lost_found_claim_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not exists (
      select 1 from public.lost_found_items i
       where i.id = new.item_id and i.moderation = 'approved' and i.status <> 'returned'
    ) then
      raise exception 'cms_lost_found_not_claimable';
    end if;
    new.status := 'new';
    new.handed_over_at := null;
    new.admin_note := null;
    return new;
  end if;
  if new.item_id is distinct from old.item_id
    or new.reference is distinct from old.reference
    or new.claimant_name is distinct from old.claimant_name
    or new.contact_email is distinct from old.contact_email
    or new.contact_phone is distinct from old.contact_phone
    or new.message is distinct from old.message
    or new.consent_version is distinct from old.consent_version
    or new.consented_at is distinct from old.consented_at
    or new.created_at is distinct from old.created_at
  then
    raise exception 'cms_lost_found_immutable';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'new' and new.status in ('verified', 'rejected'))
    or (old.status = 'verified' and new.status in ('handed-over', 'rejected'))
    or (old.status = 'rejected' and new.status = 'new')
  ) then
    raise exception 'cms_lost_found_invalid_transition';
  end if;
  if new.status = 'handed-over' then
    new.handed_over_at := coalesce(old.handed_over_at, now());
  else
    new.handed_over_at := null;
  end if;
  return new;
end;
$$;

create trigger lost_found_claims_guard
  before insert or update on public.lost_found_claims
  for each row execute function public.cms_lost_found_claim_guard();

create trigger lost_found_claims_touch
  before update on public.lost_found_claims
  for each row execute function public.cms_touch_updated_at();

-- A verified claim marks an open item "claimed"; a handover marks it "returned"; rejecting the
-- verified claim marks a "claimed" item "open" again — only while no other claim for the item is
-- verified or handed over, and never a "returned" item (a manual status set by the admin is kept
-- unless it is "claimed"). Deleting a verified claim does the same as rejecting it. The item row is
-- locked first, so claim changes on one item are serialized: the open / claimed decision always sees
-- the other claims' committed state. When a claim goes because its ITEM is being deleted (admin
-- delete, retention purge: ON DELETE CASCADE), the item row is already gone in this transaction, so
-- nothing is locked or updated.
create or replace function public.cms_lost_found_claim_apply()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'verified' then
      return null;
    end if;
    perform 1 from public.lost_found_items where id = old.item_id for update;
    update public.lost_found_items i set status = 'open'
     where i.id = old.item_id and i.status = 'claimed'
       and not exists (
         select 1 from public.lost_found_claims c
          where c.item_id = old.item_id and c.id <> old.id
            and c.status in ('verified', 'handed-over'));
    return null;
  end if;
  if new.status is not distinct from old.status then
    return null;
  end if;
  perform 1 from public.lost_found_items where id = new.item_id for update;
  if new.status = 'verified' and old.status <> 'verified' then
    update public.lost_found_items set status = 'claimed'
     where id = new.item_id and status = 'open';
  elsif new.status = 'handed-over' and old.status <> 'handed-over' then
    update public.lost_found_items set status = 'returned'
     where id = new.item_id and status <> 'returned';
  elsif old.status = 'verified' and new.status = 'rejected' then
    update public.lost_found_items i set status = 'open'
     where i.id = new.item_id and i.status = 'claimed'
       and not exists (
         select 1 from public.lost_found_claims c
          where c.item_id = new.item_id and c.id <> new.id
            and c.status in ('verified', 'handed-over'));
  end if;
  return null;
end;
$$;

create trigger lost_found_claims_apply
  after update of status or delete on public.lost_found_claims
  for each row execute function public.cms_lost_found_claim_apply();

-- ---------- audit trail (trigger-written, no personal data) ----------

create table public.lost_found_history (
  id          uuid        primary key default gen_random_uuid(),
  item_id     uuid        not null references public.lost_found_items (id) on delete cascade,
  claim_id    uuid        references public.lost_found_claims (id) on delete set null,
  change      text        not null check (change in (
                'reported', 'moderation', 'status', 'claim-received', 'claim-status', 'claim-deleted')),
  from_value  text        check (from_value is null or char_length(from_value) <= 20),
  to_value    text        check (to_value is null or char_length(to_value) <= 20),
  changed_at  timestamptz not null default now()
);
create index lost_found_history_item on public.lost_found_history (item_id, changed_at);

create or replace function public.cms_lost_found_item_history()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.lost_found_history (item_id, change, to_value)
      values (new.id, 'reported', new.report_type);
    return null;
  end if;
  if new.moderation is distinct from old.moderation then
    insert into public.lost_found_history (item_id, change, from_value, to_value)
      values (new.id, 'moderation', old.moderation, new.moderation);
  end if;
  if new.status is distinct from old.status then
    insert into public.lost_found_history (item_id, change, from_value, to_value)
      values (new.id, 'status', old.status, new.status);
  end if;
  return null;
end;
$$;

create trigger lost_found_items_history
  after insert or update on public.lost_found_items
  for each row execute function public.cms_lost_found_item_history();

create or replace function public.cms_lost_found_claim_history()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.lost_found_history (item_id, claim_id, change, to_value)
      values (new.item_id, new.id, 'claim-received', new.status);
  elsif tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      insert into public.lost_found_history (item_id, claim_id, change, from_value, to_value)
        values (new.item_id, new.id, 'claim-status', old.status, new.status);
    end if;
  elsif tg_op = 'DELETE' then
    -- Not when the whole item is being deleted (its history goes with it).
    if exists (select 1 from public.lost_found_items where id = old.item_id) then
      insert into public.lost_found_history (item_id, change, from_value)
        values (old.item_id, 'claim-deleted', old.status);
    end if;
  end if;
  return null;
end;
$$;

create trigger lost_found_claims_history
  after insert or update or delete on public.lost_found_claims
  for each row execute function public.cms_lost_found_claim_history();

-- ---------- retention (SF-09; manual, bounded; /admin/retention) ----------

-- Items a purge would delete now: every item once 30 days have passed since the festival ended.
-- Nothing while the festival end time is not set.
create or replace function public.cms_count_expired_lost_found()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_ends timestamptz;
begin
  select festival_ends_at into v_ends from public.festival_settings where id = 1;
  if v_ends is null or now() < v_ends + interval '30 days' then
    return 0;
  end if;
  return (select count(*)::integer from public.lost_found_items);
end;
$$;

-- Deletes at most p_batch eligible items (oldest first; their claims and history go with them) and
-- returns how many. Rows locked by a concurrent admin edit are skipped, never waited for.
create or replace function public.cms_purge_lost_found(p_batch integer default 1000)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_ends timestamptz;
  v_deleted integer;
begin
  if p_batch is null or p_batch < 1 or p_batch > 10000 then
    raise exception 'cms_invalid_payload';
  end if;
  select festival_ends_at into v_ends from public.festival_settings where id = 1;
  if v_ends is null or now() < v_ends + interval '30 days' then
    return 0;
  end if;
  with doomed as (
    select id from public.lost_found_items
     order by created_at
     limit p_batch
     for update skip locked
  )
  delete from public.lost_found_items i using doomed where i.id = doomed.id;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- ---------- access: service role only ----------

alter table public.lost_found_settings enable row level security;
alter table public.lost_found_items enable row level security;
alter table public.lost_found_claims enable row level security;
alter table public.lost_found_history enable row level security;

revoke all on table public.lost_found_settings from public, anon, authenticated, service_role;
revoke all on table public.lost_found_items from public, anon, authenticated, service_role;
revoke all on table public.lost_found_claims from public, anon, authenticated, service_role;
revoke all on table public.lost_found_history from public, anon, authenticated, service_role;
grant select, update on table public.lost_found_settings to service_role;
grant select, insert, update, delete on table public.lost_found_items to service_role;
grant select, insert, update, delete on table public.lost_found_claims to service_role;
grant select, insert on table public.lost_found_history to service_role;

revoke execute on function public.cms_lost_found_item_guard() from public, anon, authenticated;
revoke execute on function public.cms_lost_found_claim_guard() from public, anon, authenticated;
revoke execute on function public.cms_lost_found_claim_apply() from public, anon, authenticated;
revoke execute on function public.cms_lost_found_item_history() from public, anon, authenticated;
revoke execute on function public.cms_lost_found_claim_history() from public, anon, authenticated;
revoke execute on function public.cms_count_expired_lost_found() from public, anon, authenticated;
revoke execute on function public.cms_purge_lost_found(integer) from public, anon, authenticated;
grant execute on function public.cms_count_expired_lost_found() to service_role;
grant execute on function public.cms_purge_lost_found(integer) to service_role;
