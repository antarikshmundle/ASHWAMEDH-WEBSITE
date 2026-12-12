-- ASHWAMEDH 2026 — Leadership & Team Directory (owner decision 2026-12-09, TD-01 … TD-07).
-- docs/architecture/admin-cms.md. Additive, plus a widening of the upload-ticket rules so profile
-- photos use the 10.4 pipeline. Existing team rows keep their content and become "team" profiles.
--
--   team_members             + profile_type 'authority' | 'team' (existing rows: 'team')
--                            + authority_tier (authorities only): principal, vice-principal, hod,
--                              faculty-coordinator, other — the public hierarchy, before sort_order
--                            + description (optional, short)
--                            + photo_file_id (cms_files, category 'team-image', team/<uuid>.<ext>)
--                            + photo_authorization: the official authorization for that photo,
--                              required whenever a photo is set (replaces "no photos", OD 10.6-2)
--   team_directory_settings  exactly one row (id = 1): is_visible switches the whole directory
--                            (default ON, so the public page behaves as before)
--   cms_upload_tickets       kind 'team-photo' (path team/<uuid>.<ext>, no event) — event, gallery
--                            and sponsor-logo tickets keep exactly their rules
--   cms_finalize_team_photo  one transaction: ticket → file row → profile photo replaced
--                            (version-checked); the previous photo is only detached
--   cms_remove_team_photo    versioned; the photo and its authorization are cleared, file detached
--   cms_delete_team_member   versioned delete; its photo is only detached (cleanup after 24 h)
--
-- Nothing is seeded except the settings row: no people, no photos. Only published profiles appear on
-- the public site, and only while the directory is visible (server query, src/lib/cms/team-directory.ts).
-- Access: RLS on, no policies, nothing for anon / authenticated; functions are service-role only.

-- ---------- upload tickets: team photos (all other kinds keep exactly their rules) ----------

alter table public.cms_upload_tickets
  drop constraint cms_upload_tickets_kind_check,
  add constraint cms_upload_tickets_kind_check
    check (kind in ('image', 'guidelines', 'gallery', 'sponsor-logo', 'team-photo')),
  drop constraint cms_upload_tickets_object_path_check,
  add constraint cms_upload_tickets_object_path_check check (
    object_path ~ '^(events/[a-z0-9]+(-[a-z0-9]+)*|gallery|logos|team)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|webp)$'
  ),
  drop constraint cms_upload_tickets_kind_type,
  add constraint cms_upload_tickets_kind_type check (
    (kind = 'guidelines' and declared_type = 'application/pdf' and object_path like '%.pdf')
    or (kind in ('image', 'gallery', 'sponsor-logo', 'team-photo') and declared_type <> 'application/pdf' and object_path !~ '\.pdf$')
  ),
  drop constraint cms_upload_tickets_path_slug,
  add constraint cms_upload_tickets_path_slug check (
    (kind in ('image', 'guidelines') and event_slug is not null
       and object_path like 'events/' || event_slug || '/%')
    or (kind = 'gallery' and event_slug is null and object_path like 'gallery/%')
    or (kind = 'sponsor-logo' and event_slug is null and object_path like 'logos/%')
    or (kind = 'team-photo' and event_slug is null and object_path like 'team/%')
  );

-- ---------- team_members: profile type, hierarchy, description, authorized photo ----------

alter table public.team_members
  add column profile_type text not null default 'team'
    constraint team_members_profile_type_check check (profile_type in ('authority', 'team')),
  add column authority_tier text
    constraint team_members_authority_tier_check check (
      authority_tier is null
      or authority_tier in ('principal', 'vice-principal', 'hod', 'faculty-coordinator', 'other')),
  add column description text
    constraint team_members_description_check check (
      description is null or (btrim(description) <> '' and char_length(description) <= 300)),
  -- RESTRICT: a photo in use can never be deleted (the cleanup skips it).
  add column photo_file_id uuid unique references public.cms_files (id) on delete restrict,
  add column photo_authorization text
    constraint team_members_photo_authorization_check check (
      photo_authorization is null
      or (btrim(photo_authorization) <> '' and char_length(photo_authorization) <= 200)),
  -- Authorities always have a tier; team profiles never do.
  add constraint team_members_tier_matches_type
    check ((profile_type = 'authority') = (authority_tier is not null)),
  -- A photo is only ever stored together with its authorization (and both are cleared together).
  add constraint team_members_photo_authorized
    check ((photo_file_id is null) = (photo_authorization is null));

-- A profile photo must be a 'team-image' file in the public images bucket at a server-generated
-- flat name, team/<uuid>.<jpg|png|webp> (the shape team-photo tickets enforce) — no sub-folders.
create or replace function public.cms_check_team_photo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.photo_file_id is not null and not exists (
    select 1 from public.cms_files f
     where f.id = new.photo_file_id and f.category = 'team-image'
       and f.bucket = 'ashwamedh-images'
       and f.path ~ '^team/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
  ) then
    raise exception 'team photo_file_id must reference a team-image file';
  end if;
  return new;
end;
$$;

create trigger team_members_photo before insert or update of photo_file_id on public.team_members
  for each row execute function public.cms_check_team_photo();

-- ---------- directory visibility (one row) ----------

create table public.team_directory_settings (
  id         smallint primary key default 1 check (id = 1),
  -- ON by default: the public /team page behaves exactly as before until the admin turns it off.
  is_visible boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.team_directory_settings (id) values (1) on conflict (id) do nothing;

create trigger team_directory_settings_touch before update on public.team_directory_settings
  for each row execute function public.cms_touch_updated_at();

alter table public.team_directory_settings enable row level security;
revoke all on table public.team_directory_settings from anon, authenticated;

-- ---------- profile photo upload: ticket → file row → photo replaced (one transaction) ----------

-- p_authorization: the official authorization for this photo (who approved it, where). p_file:
-- {mime_type, size_bytes, alt_text, width, height}. Version-checked against the profile the admin
-- loaded. The previous photo (if any) is detached, never deleted here. Idempotent: a finalized
-- ticket returns its result again.
create or replace function public.cms_finalize_team_photo(
  p_ticket_id           uuid,
  p_member_id           uuid,
  p_expected_updated_at timestamptz,
  p_authorization       text,
  p_file                jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  ticket    public.cms_upload_tickets%rowtype;
  member    public.team_members%rowtype;
  v_file_id uuid;
  v_updated timestamptz;
begin
  select * into ticket from public.cms_upload_tickets where id = p_ticket_id for update;
  if not found or ticket.kind is distinct from 'team-photo' then
    raise exception 'cms_invalid_ticket';
  end if;
  if ticket.status = 'finalized' then
    select t.id, t.updated_at into member.id, member.updated_at
      from public.team_members t where t.photo_file_id = ticket.file_id;
    return jsonb_build_object('file_id', ticket.file_id, 'member_id', member.id,
      'updated_at', member.updated_at, 'repeated', true);
  end if;
  if ticket.status <> 'processing' then
    raise exception 'cms_ticket_not_claimed';
  end if;
  if p_authorization is null or btrim(p_authorization) = '' or char_length(btrim(p_authorization)) > 200 then
    raise exception 'cms_photo_not_authorized';
  end if;

  select * into member from public.team_members where id = p_member_id for update;
  if not found then
    raise exception 'cms_unknown_item';
  end if;
  if member.updated_at is distinct from p_expected_updated_at then
    raise exception 'cms_version_conflict';
  end if;

  insert into public.cms_files (bucket, path, original_name, mime_type, size_bytes, category, alt_text, width, height)
  values ('ashwamedh-images', ticket.object_path, ticket.original_name, p_file ->> 'mime_type',
          (p_file ->> 'size_bytes')::integer, 'team-image', nullif(btrim(p_file ->> 'alt_text'), ''),
          (p_file ->> 'width')::integer, (p_file ->> 'height')::integer)
  returning id into v_file_id;

  update public.team_members
     set photo_file_id = v_file_id, photo_authorization = btrim(p_authorization)
   where id = p_member_id
  returning updated_at into v_updated;
  if member.photo_file_id is not null then
    update public.cms_files set detached_at = coalesce(detached_at, now())
     where id = member.photo_file_id;
  end if;

  update public.cms_upload_tickets
     set status = 'finalized', finished_at = now(), file_id = v_file_id
   where id = p_ticket_id;

  return jsonb_build_object('file_id', v_file_id, 'member_id', p_member_id,
    'updated_at', v_updated, 'repeated', false);
end;
$$;

-- Removes a profile's photo and its authorization (version-checked); the file is only detached.
create or replace function public.cms_remove_team_photo(p_id uuid, p_expected_updated_at timestamptz)
returns timestamptz
language plpgsql
security invoker
set search_path = ''
as $$
declare
  member    public.team_members%rowtype;
  v_updated timestamptz;
begin
  select * into member from public.team_members where id = p_id for update;
  if not found then
    raise exception 'cms_unknown_item';
  end if;
  if member.updated_at is distinct from p_expected_updated_at then
    raise exception 'cms_version_conflict';
  end if;
  if member.photo_file_id is null then
    return member.updated_at;
  end if;
  update public.team_members set photo_file_id = null, photo_authorization = null
   where id = p_id
  returning updated_at into v_updated;
  update public.cms_files set detached_at = coalesce(detached_at, now())
   where id = member.photo_file_id;
  return v_updated;
end;
$$;

-- Deletes a profile (version-checked); its photo is only detached — the cleanup removes it after
-- the 24-hour grace.
create or replace function public.cms_delete_team_member(p_id uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  member public.team_members%rowtype;
begin
  select * into member from public.team_members where id = p_id for update;
  if not found then
    raise exception 'cms_unknown_item';
  end if;
  if member.updated_at is distinct from p_expected_updated_at then
    raise exception 'cms_version_conflict';
  end if;
  delete from public.team_members where id = p_id;
  if member.photo_file_id is not null then
    update public.cms_files set detached_at = coalesce(detached_at, now())
     where id = member.photo_file_id;
  end if;
end;
$$;

-- ---------- access: service role only ----------

revoke execute on function public.cms_check_team_photo() from public, anon, authenticated;
revoke execute on function public.cms_finalize_team_photo(uuid, uuid, timestamptz, text, jsonb) from public, anon, authenticated;
revoke execute on function public.cms_remove_team_photo(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.cms_delete_team_member(uuid, timestamptz) from public, anon, authenticated;

grant execute on function public.cms_finalize_team_photo(uuid, uuid, timestamptz, text, jsonb) to service_role;
grant execute on function public.cms_remove_team_photo(uuid, timestamptz) to service_role;
grant execute on function public.cms_delete_team_member(uuid, timestamptz) to service_role;
