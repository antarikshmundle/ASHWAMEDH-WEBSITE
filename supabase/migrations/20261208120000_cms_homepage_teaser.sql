-- ASHWAMEDH 2026 — Homepage teaser video (festival settings). docs/architecture/admin-cms.md
-- Additive only. One optional column on the existing festival_settings row: the official YouTube
-- teaser, stored in its canonical form https://www.youtube.com/watch?v=<11-character id>. The site
-- embeds only youtube-nocookie.com/embed/<id> built from that id. Like every other setting it needs
-- the official source. cms_save_settings writes the new column; a payload without the key (an
-- older app version) keeps the stored teaser, so code and migration can be deployed in either order.

alter table public.festival_settings
  add column homepage_teaser_url text
    constraint festival_settings_homepage_teaser_url_check
    check (homepage_teaser_url is null
           or homepage_teaser_url ~ '^https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}$');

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
      and homepage_teaser_url is null)
);

-- Same contract as Phase 10.5 (lock → version check → revision → update), plus the teaser column.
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
    source_kind = incoming.source_kind,
    source_reference = incoming.source_reference,
    source_date = incoming.source_date
  where id = 1
  returning updated_at into saved_at;
  return saved_at;
end;
$$;

revoke execute on function public.cms_save_settings(timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.cms_save_settings(timestamptz, jsonb) to service_role;
