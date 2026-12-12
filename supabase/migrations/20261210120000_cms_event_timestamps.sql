-- ASHWAMEDH 2026 — Event and festival timestamps (Phase 0, track A). docs/architecture/admin-cms.md
-- Additive: four nullable timestamptz columns. Nothing is backfilled and the free-text
-- event_date / event_time / schedule fields are not read, parsed or changed.
--
--   events_content.starts_at / ends_at                    one event (IST in the admin form)
--   festival_settings.festival_starts_at / festival_ends_at  the whole festival
--
-- A timestamp is content: it needs the row's single official source, exactly like event_date.
-- The two *_content_needs_source constraints are re-created with their CURRENT text plus the new
-- columns; the *_source_complete constraints are unchanged.
--
-- cms_save_event, cms_restore_event and cms_save_settings are re-created from their current
-- definitions (20261009120000, 20261010120000, 20261208120000) VERBATIM, plus guarded lines:
--   a payload / revision WITHOUT the key keeps the stored value (an older app version, or a
--   revision saved before this migration); a key with JSON null clears it.
-- Signatures, return types, error codes, locking, revisions, media and coordinators: unchanged.

alter table public.events_content
  add column starts_at timestamptz,
  add column ends_at   timestamptz,
  add constraint events_content_time_range
    check (ends_at is null or (starts_at is not null and ends_at > starts_at));

alter table public.festival_settings
  add column festival_starts_at timestamptz,
  add column festival_ends_at   timestamptz,
  add constraint festival_settings_time_range
    check (festival_ends_at is null
           or (festival_starts_at is not null and festival_ends_at > festival_starts_at));

-- Current text (20261008120000) plus starts_at / ends_at.
alter table public.events_content drop constraint events_content_content_needs_source;
alter table public.events_content add constraint events_content_content_needs_source check (
  source_kind is not null
  or (description is null and rules is null and eligibility is null and participation is null
      and team_size is null and registration_fee is null and event_date is null and event_time is null
      and venue is null and image_file_id is null and image_path is null and guidelines_file_id is null
      and guidelines_url is null and registration_status = 'not-open' and registration_url is null
      and registration_deadline is null
      and starts_at is null and ends_at is null)
);

-- Current text (20261208120000, with the teaser) plus festival_starts_at / festival_ends_at.
alter table public.festival_settings drop constraint festival_settings_content_needs_source;
alter table public.festival_settings add constraint festival_settings_content_needs_source check (
  source_kind is not null
  or (social_links = '[]'::jsonb
      and contact_phone is null
      and contact_whatsapp is null
      and contact_email is null
      and cultural_night_day1_date is null
      and cultural_night_day2_date is null
      and schedule_inauguration_time is null
      and schedule_inauguration_venue is null
      and schedule_technomedh_time is null
      and schedule_technomedh_venue is null
      and schedule_cultural_time is null
      and schedule_cultural_venue is null
      and schedule_sports_time is null
      and schedule_sports_venue is null
      and schedule_cultural_night_time is null
      and schedule_cultural_night_venue is null
      and tagline_technomedh is null
      and tagline_cultural is null
      and tagline_sports is null
      and tagline_cultural_night is null
      and homepage_teaser_url is null
      and festival_starts_at is null
      and festival_ends_at is null)
);

-- ---------- cms_save_event: 20261009120000 verbatim + starts_at / ends_at ----------
create or replace function public.cms_save_event(
  p_slug                text,
  p_expected_updated_at timestamptz,
  p_content             jsonb,
  p_coordinators        jsonb
)
returns timestamptz
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_row public.events_content%rowtype;
  incoming    public.events_content%rowtype;
  saved_at    timestamptz;
begin
  if jsonb_typeof(p_content) is distinct from 'object' or jsonb_typeof(p_coordinators) is distinct from 'array' then
    raise exception 'cms_invalid_payload';
  end if;

  select * into current_row from public.events_content where event_slug = p_slug for update;
  if not found then
    raise exception 'cms_unknown_event';
  end if;
  if current_row.updated_at is distinct from p_expected_updated_at then
    raise exception 'cms_version_conflict';
  end if;

  insert into public.events_content_revisions (event_slug, content, coordinators)
  values (
    p_slug,
    to_jsonb(current_row) - 'created_at' - 'updated_at',
    coalesce(
      (select jsonb_agg(jsonb_build_object(
                'name', c.name, 'designation', c.designation, 'phone', c.phone,
                'email', c.email, 'sort_order', c.sort_order) order by c.sort_order)
         from public.event_coordinators c where c.event_slug = p_slug),
      '[]'::jsonb)
  );

  incoming := jsonb_populate_record(null::public.events_content, p_content);

  update public.events_content set
    description           = incoming.description,
    rules                 = incoming.rules,
    eligibility           = incoming.eligibility,
    participation         = incoming.participation,
    team_size             = incoming.team_size,
    registration_fee      = incoming.registration_fee,
    event_date            = incoming.event_date,
    event_time            = incoming.event_time,
    venue                 = incoming.venue,
    guidelines_url        = incoming.guidelines_url,
    registration_status   = coalesce(incoming.registration_status, 'not-open'),
    registration_url      = incoming.registration_url,
    registration_deadline = incoming.registration_deadline,
    starts_at             = case when p_content ? 'starts_at' then incoming.starts_at
                                 else current_row.starts_at end,
    ends_at               = case when p_content ? 'ends_at' then incoming.ends_at
                                 else current_row.ends_at end,
    source_kind           = incoming.source_kind,
    source_reference      = incoming.source_reference,
    source_date           = incoming.source_date
  where event_slug = p_slug
  returning updated_at into saved_at;

  delete from public.event_coordinators where event_slug = p_slug;
  insert into public.event_coordinators (event_slug, name, designation, phone, email, sort_order)
  select p_slug, x.name, x.designation, x.phone, x.email, x.sort_order
    from jsonb_to_recordset(p_coordinators)
      as x(name text, designation text, phone text, email text, sort_order integer);

  return saved_at;
end;
$$;

-- ---------- cms_restore_event: 20261010120000 verbatim + starts_at / ends_at ----------
-- A revision saved before this migration has no timestamp keys: the current values are kept.
create or replace function public.cms_restore_event(
  p_slug                text,
  p_expected_updated_at timestamptz,
  p_revision_id         uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_row public.events_content%rowtype;
  revision    public.events_content_revisions%rowtype;
  incoming    public.events_content%rowtype;
  image_id    uuid;
  guide_id    uuid;
  missing     text[] := '{}';
  saved_at    timestamptz;
begin
  select * into revision from public.events_content_revisions where id = p_revision_id and event_slug = p_slug;
  if not found then
    raise exception 'cms_unknown_revision';
  end if;
  current_row := public.cms_lock_event(p_slug, p_expected_updated_at);
  incoming := jsonb_populate_record(null::public.events_content, revision.content);

  image_id := incoming.image_file_id;
  if image_id is not null and not exists (select 1 from public.cms_files where id = image_id) then
    image_id := null;
    missing := array_append(missing, 'image');
  end if;
  guide_id := incoming.guidelines_file_id;
  if guide_id is not null and not exists (select 1 from public.cms_files where id = guide_id) then
    guide_id := null;
    missing := array_append(missing, 'guidelines');
  end if;

  perform public.cms_record_revision(current_row);

  update public.events_content set
    description           = incoming.description,
    rules                 = incoming.rules,
    eligibility           = incoming.eligibility,
    participation         = incoming.participation,
    team_size             = incoming.team_size,
    registration_fee      = incoming.registration_fee,
    event_date            = incoming.event_date,
    event_time            = incoming.event_time,
    venue                 = incoming.venue,
    image_file_id         = image_id,
    image_path            = incoming.image_path,
    guidelines_file_id    = guide_id,
    guidelines_url        = incoming.guidelines_url,
    registration_status   = coalesce(incoming.registration_status, 'not-open'),
    registration_url      = incoming.registration_url,
    registration_deadline = incoming.registration_deadline,
    starts_at             = case when revision.content ? 'starts_at' then incoming.starts_at
                                 else current_row.starts_at end,
    ends_at               = case when revision.content ? 'ends_at' then incoming.ends_at
                                 else current_row.ends_at end,
    source_kind           = incoming.source_kind,
    source_reference      = incoming.source_reference,
    source_date           = incoming.source_date
  where event_slug = p_slug
  returning updated_at into saved_at;

  delete from public.event_coordinators where event_slug = p_slug;
  insert into public.event_coordinators (event_slug, name, designation, phone, email, sort_order)
  select p_slug, x.name, x.designation, x.phone, x.email, x.sort_order
    from jsonb_to_recordset(revision.coordinators)
      as x(name text, designation text, phone text, email text, sort_order integer);

  perform public.cms_refresh_detached(array_remove(array[
    current_row.image_file_id, current_row.guidelines_file_id, image_id, guide_id], null));

  return jsonb_build_object('updated_at', saved_at, 'missing', to_jsonb(missing));
end;
$$;

-- ---------- cms_save_settings: 20261208120000 verbatim + festival_starts_at / festival_ends_at ----------
create or replace function public.cms_save_settings(p_expected_updated_at timestamptz, p_content jsonb)
returns timestamptz
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_row public.festival_settings%rowtype;
  incoming    public.festival_settings%rowtype;
  saved_at    timestamptz;
begin
  if jsonb_typeof(p_content) is distinct from 'object' then
    raise exception 'cms_invalid_payload';
  end if;
  select * into current_row from public.festival_settings where id = 1 for update;
  if not found then
    raise exception 'cms_settings_missing';
  end if;
  if current_row.updated_at is distinct from p_expected_updated_at then
    raise exception 'cms_version_conflict';
  end if;

  insert into public.festival_settings_revisions (content)
  values (to_jsonb(current_row) - 'id' - 'created_at' - 'updated_at');

  incoming := jsonb_populate_record(null::public.festival_settings, p_content);
  update public.festival_settings set
    contact_phone = incoming.contact_phone,
    contact_whatsapp = incoming.contact_whatsapp,
    contact_email = incoming.contact_email,
    social_links = coalesce(incoming.social_links, '[]'::jsonb),
    cultural_night_day1_date = incoming.cultural_night_day1_date,
    cultural_night_day2_date = incoming.cultural_night_day2_date,
    schedule_inauguration_time = incoming.schedule_inauguration_time,
    schedule_inauguration_venue = incoming.schedule_inauguration_venue,
    schedule_technomedh_time = incoming.schedule_technomedh_time,
    schedule_technomedh_venue = incoming.schedule_technomedh_venue,
    schedule_cultural_time = incoming.schedule_cultural_time,
    schedule_cultural_venue = incoming.schedule_cultural_venue,
    schedule_sports_time = incoming.schedule_sports_time,
    schedule_sports_venue = incoming.schedule_sports_venue,
    schedule_cultural_night_time = incoming.schedule_cultural_night_time,
    schedule_cultural_night_venue = incoming.schedule_cultural_night_venue,
    tagline_technomedh = incoming.tagline_technomedh,
    tagline_cultural = incoming.tagline_cultural,
    tagline_sports = incoming.tagline_sports,
    tagline_cultural_night = incoming.tagline_cultural_night,
    homepage_teaser_url = case when p_content ? 'homepage_teaser_url'
                               then incoming.homepage_teaser_url
                               else current_row.homepage_teaser_url end,
    festival_starts_at = case when p_content ? 'festival_starts_at'
                              then incoming.festival_starts_at
                              else current_row.festival_starts_at end,
    festival_ends_at = case when p_content ? 'festival_ends_at'
                            then incoming.festival_ends_at
                            else current_row.festival_ends_at end,
    source_kind = incoming.source_kind,
    source_reference = incoming.source_reference,
    source_date = incoming.source_date
  where id = 1
  returning updated_at into saved_at;
  return saved_at;
end;
$$;

-- ---------- access: unchanged (service role only) ----------
revoke execute on function public.cms_save_event(text, timestamptz, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.cms_restore_event(text, timestamptz, uuid) from public, anon, authenticated;
revoke execute on function public.cms_save_settings(timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.cms_save_event(text, timestamptz, jsonb, jsonb) to service_role;
grant execute on function public.cms_restore_event(text, timestamptz, uuid) to service_role;
grant execute on function public.cms_save_settings(timestamptz, jsonb) to service_role;
