-- ASHWAMEDH 2026 — Sponsors & Partners (owner decision 2026-12-09). docs/architecture/admin-cms.md
-- Additive, plus a widening of the upload-ticket rules so sponsor logos use the 10.4 pipeline:
--
--   sponsor_categories  admin-defined categories (no seed): name, slug, description, ON / OFF
--                       (default OFF), display order and display style (visual prominence)
--   sponsors            one sponsor in one category: name, optional logo (cms_files, category
--                       'logo'), website and social links, description, light plate, status
--                       draft / published / hidden, display order, official source
--   cms_upload_tickets  kind 'sponsor-logo' (path logos/<uuid>.<ext>, no event) — event and
--                       gallery tickets keep exactly their rules
--   cms_finalize_sponsor_logo     one transaction: ticket → file row → sponsor's logo replaced
--                                 (version-checked); the previous logo is only detached
--   cms_delete_sponsor            versioned delete; its logo is only detached (cleanup after 24 h)
--   cms_delete_sponsor_category   versioned delete; refused while the category has sponsors
--   cms_reorder_sponsors / cms_reorder_sponsor_categories  set a whole order at once
--
-- Nothing is seeded: no categories, no sponsors. Only published sponsors with a logo in an enabled
-- category appear on the public site (enforced by the server query and src/lib/cms/sponsors.ts).
-- cms_refresh_detached (events only) is NOT used for sponsor logos: these functions detach them.
-- Access: RLS on, no policies, nothing for anon / authenticated; functions are service-role only.

-- ---------- upload tickets: sponsor logos (event and gallery tickets keep exactly their rules) ----------

alter table public.cms_upload_tickets
  drop constraint cms_upload_tickets_kind_check,
  add constraint cms_upload_tickets_kind_check
    check (kind in ('image', 'guidelines', 'gallery', 'sponsor-logo')),
  drop constraint cms_upload_tickets_object_path_check,
  add constraint cms_upload_tickets_object_path_check check (
    object_path ~ '^(events/[a-z0-9]+(-[a-z0-9]+)*|gallery|logos)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|png|webp)$'
  ),
  drop constraint cms_upload_tickets_kind_type,
  add constraint cms_upload_tickets_kind_type check (
    (kind = 'guidelines' and declared_type = 'application/pdf' and object_path like '%.pdf')
    or (kind in ('image', 'gallery', 'sponsor-logo') and declared_type <> 'application/pdf' and object_path !~ '\.pdf$')
  ),
  drop constraint cms_upload_tickets_path_slug,
  add constraint cms_upload_tickets_path_slug check (
    (kind in ('image', 'guidelines') and event_slug is not null
       and object_path like 'events/' || event_slug || '/%')
    or (kind = 'gallery' and event_slug is null and object_path like 'gallery/%')
    or (kind = 'sponsor-logo' and event_slug is null and object_path like 'logos/%')
  );

-- ---------- tables ----------

create table public.sponsor_categories (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique
                  check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  name          text not null check (btrim(name) <> '' and char_length(name) <= 80),
  description   text check (description is null or (btrim(description) <> '' and char_length(description) <= 300)),
  -- OFF by default: a new category shows nothing until the admin turns it on.
  is_enabled    boolean not null default false,
  display_order integer not null default 0 check (display_order >= 0),
  -- Visual prominence on the homepage, independent of the category's name.
  display_style text not null default 'medium'
                  check (display_style in ('featured', 'large', 'medium', 'compact')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.sponsors (
  id               uuid primary key default gen_random_uuid(),
  -- RESTRICT: a category that still has sponsors can never be deleted (reassign or remove first).
  category_id      uuid not null references public.sponsor_categories (id) on delete restrict,
  name             text not null check (btrim(name) <> '' and char_length(name) <= 120),
  -- RESTRICT: a logo in use can never be deleted (the cleanup skips it).
  logo_file_id     uuid unique references public.cms_files (id) on delete restrict,
  website_url      text check (website_url is null or (
                     char_length(website_url) <= 300
                     and website_url ~ '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(/[^\s]*)?$')),
  instagram_url    text check (instagram_url is null or (
                     char_length(instagram_url) <= 300
                     and instagram_url ~ '^https://(www\.)?instagram\.com/[^\s?#]+')),
  facebook_url     text check (facebook_url is null or (
                     char_length(facebook_url) <= 300
                     and facebook_url ~ '^https://(www\.|m\.)?facebook\.com/[^\s?#]+')),
  linkedin_url     text check (linkedin_url is null or (
                     char_length(linkedin_url) <= 300
                     and linkedin_url ~ '^https://(www\.)?linkedin\.com/[^\s?#]+')),
  youtube_url      text check (youtube_url is null or (
                     char_length(youtube_url) <= 300
                     and youtube_url ~ '^https://(www\.|m\.)?youtube\.com/[^\s?#]+')),
  description      text check (description is null or (btrim(description) <> '' and char_length(description) <= 300)),
  display_order    integer not null default 0 check (display_order >= 0),
  status           text not null default 'draft' check (status in ('draft', 'published', 'hidden')),
  -- Optional light background behind this sponsor's logo only (dark logos on the dark theme).
  light_plate      boolean not null default false,
  source_kind      text not null check (source_kind in ('official-pdf', 'official-form', 'owner-confirmed')),
  source_reference text not null check (btrim(source_reference) <> '' and char_length(source_reference) <= 200),
  source_date      date not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint sponsors_published_needs_logo check (status <> 'published' or logo_file_id is not null)
);

create index sponsor_categories_order on public.sponsor_categories (display_order, created_at);
create index sponsors_order on public.sponsors (category_id, status, display_order, created_at);

create trigger sponsor_categories_touch before update on public.sponsor_categories
  for each row execute function public.cms_touch_updated_at();
create trigger sponsors_touch before update on public.sponsors
  for each row execute function public.cms_touch_updated_at();

-- A sponsor's logo must be a 'logo' file in the public images bucket at a server-generated flat
-- name, logos/<uuid>.<jpg|png|webp> (the shape sponsor-logo tickets enforce) — no sub-folders.
create or replace function public.cms_check_sponsor_logo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.logo_file_id is not null and not exists (
    select 1 from public.cms_files f
     where f.id = new.logo_file_id and f.category = 'logo'
       and f.bucket = 'ashwamedh-images'
       and f.path ~ '^logos/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
  ) then
    raise exception 'sponsor logo_file_id must reference a logo file';
  end if;
  return new;
end;
$$;

create trigger sponsors_logo before insert or update of logo_file_id on public.sponsors
  for each row execute function public.cms_check_sponsor_logo();

alter table public.sponsor_categories enable row level security;
alter table public.sponsors enable row level security;
revoke all on table public.sponsor_categories, public.sponsors from anon, authenticated;

-- ---------- sponsor logo upload: ticket → file row → logo replaced (one transaction) ----------

-- p_file: {mime_type, size_bytes, alt_text, width, height}. Version-checked against the sponsor
-- row the admin loaded. The previous logo (if any) is detached, never deleted here. Idempotent: a
-- finalized ticket returns its result again.
create or replace function public.cms_finalize_sponsor_logo(
  p_ticket_id           uuid,
  p_sponsor_id          uuid,
  p_expected_updated_at timestamptz,
  p_file                jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  ticket    public.cms_upload_tickets%rowtype;
  sponsor   public.sponsors%rowtype;
  v_file_id uuid;
  v_updated timestamptz;
begin
  select * into ticket from public.cms_upload_tickets where id = p_ticket_id for update;
  if not found or ticket.kind is distinct from 'sponsor-logo' then
    raise exception 'cms_invalid_ticket';
  end if;
  if ticket.status = 'finalized' then
    select s.id, s.updated_at into sponsor.id, sponsor.updated_at
      from public.sponsors s where s.logo_file_id = ticket.file_id;
    return jsonb_build_object('file_id', ticket.file_id, 'sponsor_id', sponsor.id,
      'updated_at', sponsor.updated_at, 'repeated', true);
  end if;
  if ticket.status <> 'processing' then
    raise exception 'cms_ticket_not_claimed';
  end if;

  select * into sponsor from public.sponsors where id = p_sponsor_id for update;
  if not found then
    raise exception 'cms_unknown_item';
  end if;
  if sponsor.updated_at is distinct from p_expected_updated_at then
    raise exception 'cms_version_conflict';
  end if;

  insert into public.cms_files (bucket, path, original_name, mime_type, size_bytes, category, alt_text, width, height)
  values ('ashwamedh-images', ticket.object_path, ticket.original_name, p_file ->> 'mime_type',
          (p_file ->> 'size_bytes')::integer, 'logo', nullif(btrim(p_file ->> 'alt_text'), ''),
          (p_file ->> 'width')::integer, (p_file ->> 'height')::integer)
  returning id into v_file_id;

  update public.sponsors set logo_file_id = v_file_id where id = p_sponsor_id
  returning updated_at into v_updated;
  if sponsor.logo_file_id is not null then
    update public.cms_files set detached_at = coalesce(detached_at, now())
     where id = sponsor.logo_file_id;
  end if;

  update public.cms_upload_tickets
     set status = 'finalized', finished_at = now(), file_id = v_file_id
   where id = p_ticket_id;

  return jsonb_build_object('file_id', v_file_id, 'sponsor_id', p_sponsor_id,
    'updated_at', v_updated, 'repeated', false);
end;
$$;

-- Deletes a sponsor (version-checked); its logo is only detached — the cleanup removes it after
-- the 24-hour grace.
create or replace function public.cms_delete_sponsor(p_id uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  sponsor public.sponsors%rowtype;
begin
  select * into sponsor from public.sponsors where id = p_id for update;
  if not found then
    raise exception 'cms_unknown_item';
  end if;
  if sponsor.updated_at is distinct from p_expected_updated_at then
    raise exception 'cms_version_conflict';
  end if;
  delete from public.sponsors where id = p_id;
  if sponsor.logo_file_id is not null then
    update public.cms_files set detached_at = coalesce(detached_at, now())
     where id = sponsor.logo_file_id;
  end if;
end;
$$;

-- Deletes an EMPTY category (version-checked). A category with sponsors is refused with a clear
-- error; the foreign key (ON DELETE RESTRICT) refuses it too.
create or replace function public.cms_delete_sponsor_category(p_id uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  category public.sponsor_categories%rowtype;
begin
  select * into category from public.sponsor_categories where id = p_id for update;
  if not found then
    raise exception 'cms_unknown_item';
  end if;
  if category.updated_at is distinct from p_expected_updated_at then
    raise exception 'cms_version_conflict';
  end if;
  -- Locks the category's sponsors so none can be added to it meanwhile.
  perform 1 from public.sponsors where category_id = p_id for update;
  if found then
    raise exception 'cms_category_not_empty';
  end if;
  delete from public.sponsor_categories where id = p_id;
end;
$$;

-- Sets the order of ALL categories at once: p_ids must list every category exactly once.
create or replace function public.cms_reorder_sponsor_categories(p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform 1 from public.sponsor_categories for update;
  if cardinality(p_ids) is distinct from (select count(*) from public.sponsor_categories)
     or cardinality(p_ids) is distinct from (select count(distinct x) from unnest(p_ids) as x)
     or exists (select 1 from unnest(p_ids) as x where x not in (select id from public.sponsor_categories)) then
    raise exception 'cms_invalid_order';
  end if;
  update public.sponsor_categories c set display_order = o.position - 1
    from unnest(p_ids) with ordinality as o(id, position)
   where c.id = o.id and c.display_order is distinct from o.position - 1;
end;
$$;

-- Sets the order of ALL sponsors of one category at once: p_ids must list each exactly once.
create or replace function public.cms_reorder_sponsors(p_category_id uuid, p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform 1 from public.sponsors where category_id = p_category_id for update;
  if cardinality(p_ids) is distinct from (select count(*) from public.sponsors where category_id = p_category_id)
     or cardinality(p_ids) is distinct from (select count(distinct x) from unnest(p_ids) as x)
     or exists (select 1 from unnest(p_ids) as x
                 where x not in (select id from public.sponsors where category_id = p_category_id)) then
    raise exception 'cms_invalid_order';
  end if;
  update public.sponsors s set display_order = o.position - 1
    from unnest(p_ids) with ordinality as o(id, position)
   where s.id = o.id and s.display_order is distinct from o.position - 1;
end;
$$;

-- ---------- access: service role only ----------

revoke execute on function public.cms_check_sponsor_logo() from public, anon, authenticated;
revoke execute on function public.cms_finalize_sponsor_logo(uuid, uuid, timestamptz, jsonb) from public, anon, authenticated;
revoke execute on function public.cms_delete_sponsor(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.cms_delete_sponsor_category(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.cms_reorder_sponsor_categories(uuid[]) from public, anon, authenticated;
revoke execute on function public.cms_reorder_sponsors(uuid, uuid[]) from public, anon, authenticated;

grant execute on function public.cms_finalize_sponsor_logo(uuid, uuid, timestamptz, jsonb) to service_role;
grant execute on function public.cms_delete_sponsor(uuid, timestamptz) to service_role;
grant execute on function public.cms_delete_sponsor_category(uuid, timestamptz) to service_role;
grant execute on function public.cms_reorder_sponsor_categories(uuid[]) to service_role;
grant execute on function public.cms_reorder_sponsors(uuid, uuid[]) to service_role;
