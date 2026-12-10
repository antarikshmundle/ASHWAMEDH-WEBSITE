-- ASHWAMEDH 2026 — Emergency Contacts (owner direction 2026-12-09, EC-01 … EC-07).
-- docs/architecture/admin-cms.md. Additive only.
--
--   emergency_contacts   one phone contact: type 'festival' (festival emergency contacts) or
--                        'national' (national emergency helplines), a category valid for that type,
--                        name, optional designation, phone, short description, display order,
--                        enabled / disabled, official source (required)
--   emergency_settings   exactly one row (id = 1): is_visible switches the whole public section
--   cms_reorder_emergency_contacts  sets the whole order of one contact type at once
--
-- Seeded: ONLY the national helplines verified on 2026-12-09 against official Government of India
-- sources (each row names its source); they are the same values as src/data/emergency.ts (a unit
-- test keeps both in step). No festival contact is seeded: they are added in the admin once
-- officially confirmed. No e-mail addresses are stored.
-- Access: RLS on, no policies, nothing for anon / authenticated; the function is service-role only.

create table public.emergency_contacts (
  id               uuid primary key default gen_random_uuid(),
  contact_type     text not null check (contact_type in ('festival', 'national')),
  category         text not null,
  name             text not null check (btrim(name) <> '' and char_length(name) <= 120),
  designation      text check (designation is null or (btrim(designation) <> '' and char_length(designation) <= 120)),
  -- As displayed: digits with optional leading +, spaces, hyphens or parentheses; 3 to 15 digits
  -- (short codes such as 112 included). The site builds the tel: link from the digits only.
  phone            text not null check (
                     char_length(phone) <= 30
                     and phone ~ '^\+?[0-9(][0-9 ()-]*[0-9]$'
                     and char_length(regexp_replace(phone, '[^0-9]', '', 'g')) between 3 and 15
                     and (phone !~ '^\+' or char_length(regexp_replace(phone, '[^0-9]', '', 'g')) >= 8)),
  description      text check (description is null or (btrim(description) <> '' and char_length(description) <= 300)),
  sort_order       integer not null default 0 check (sort_order >= 0),
  -- OFF by default: a new contact shows nothing until the admin enables it.
  is_enabled       boolean not null default false,
  source_kind      text not null check (source_kind in ('official-pdf', 'official-form', 'official-website', 'owner-confirmed')),
  source_reference text not null check (btrim(source_reference) <> '' and char_length(source_reference) <= 300),
  source_date      date not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint emergency_contacts_category_matches_type check (
    (contact_type = 'festival'
       and category in ('organising-committee', 'security', 'medical', 'help-desk', 'venue', 'other'))
    or (contact_type = 'national'
       and category in ('emergency-response', 'police', 'fire', 'ambulance', 'other'))
  )
);

create index emergency_contacts_order on public.emergency_contacts (contact_type, is_enabled, sort_order, created_at);

create trigger emergency_contacts_touch before update on public.emergency_contacts
  for each row execute function public.cms_touch_updated_at();

create table public.emergency_settings (
  id         smallint primary key default 1 check (id = 1),
  -- ON by default: the page shows the enabled contacts (initially the verified national helplines).
  is_visible boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.emergency_settings (id) values (1) on conflict (id) do nothing;

create trigger emergency_settings_touch before update on public.emergency_settings
  for each row execute function public.cms_touch_updated_at();

alter table public.emergency_contacts enable row level security;
alter table public.emergency_settings enable row level security;
revoke all on table public.emergency_contacts, public.emergency_settings from anon, authenticated;

-- ---------- verified national helplines (2026-12-09) ----------

insert into public.emergency_contacts
  (contact_type, category, name, phone, description, sort_order, is_enabled, source_kind, source_reference, source_date)
values
  ('national', 'emergency-response', 'National Emergency Number', '112',
   'National emergency number.', 0, true, 'official-pdf',
   'NCDC (MoHFW), Emergency Preparedness Checklist: "National Emergency-112" — https://ncdc.mohfw.gov.in/uploads/pdf/extreme4.pdf',
   '2026-12-09'),
  ('national', 'police', 'Police', '100',
   'Police emergency.', 1, true, 'official-pdf',
   'NCDC (MoHFW), Emergency Preparedness Checklist: "Police-100" — https://ncdc.mohfw.gov.in/uploads/pdf/extreme4.pdf',
   '2026-12-09'),
  ('national', 'fire', 'Fire', '101',
   'Fire emergency.', 2, true, 'official-pdf',
   'NCDC (MoHFW), Emergency Preparedness Checklist: "Fire-101" — https://ncdc.mohfw.gov.in/uploads/pdf/extreme4.pdf',
   '2026-12-09'),
  ('national', 'ambulance', 'Ambulance', '102',
   'Ambulance (National Ambulance Service).', 3, true, 'official-pdf',
   'NCDC (MoHFW), Emergency Preparedness Checklist: "Ambulance-102"; NHM, ERS/Patient Transport Service — https://ncdc.mohfw.gov.in/uploads/pdf/extreme4.pdf',
   '2026-12-09'),
  ('national', 'ambulance', 'Emergency Ambulance (Dial 108)', '108',
   'Emergency response for critical care, trauma and accident victims.', 4, true, 'official-website',
   'National Health Mission, ERS/Patient Transport Service: "Dial 108 is predominantly an emergency response system" — https://nhm.gov.in/index1.php?lang=1&level=2&sublinkid=1217&lid=189',
   '2026-12-09');

-- ---------- ordering: the whole list of one contact type at once ----------

create or replace function public.cms_reorder_emergency_contacts(p_type text, p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform 1 from public.emergency_contacts where contact_type = p_type for update;
  if cardinality(p_ids) is distinct from (select count(*) from public.emergency_contacts where contact_type = p_type)
     or cardinality(p_ids) is distinct from (select count(distinct x) from unnest(p_ids) as x)
     or exists (select 1 from unnest(p_ids) as x
                 where x not in (select id from public.emergency_contacts where contact_type = p_type)) then
    raise exception 'cms_invalid_order';
  end if;
  update public.emergency_contacts c set sort_order = o.position - 1
    from unnest(p_ids) with ordinality as o(id, position)
   where c.id = o.id and c.sort_order is distinct from o.position - 1;
end;
$$;

revoke execute on function public.cms_reorder_emergency_contacts(text, uuid[]) from public, anon, authenticated;
grant execute on function public.cms_reorder_emergency_contacts(text, uuid[]) to service_role;
