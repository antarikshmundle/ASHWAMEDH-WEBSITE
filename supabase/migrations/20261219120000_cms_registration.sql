-- ASHWAMEDH 2026 — Event registration modes and the Department President directory
-- (owner 2026-12-17). Additive only: no existing table or row is changed.
--
--   registration_settings     exactly one row (id = 1): the global registration mode, used by every
--                             event without its own mode. Default 'contact_president'.
--   event_registration_modes  optional per-event mode (no row = the event follows the global mode)
--   department_presidents     one president per department: name, Indian mobile number (10 digits),
--                             published or not (OFF by default: nothing is shown until the admin
--                             publishes it)
--
-- Modes: 'open' (the event's own registration status and official form link, as before),
-- 'opening_soon', 'contact_president', 'closed' (src/lib/registration.ts repeats them).
-- Nothing is seeded except the settings row: names and numbers are entered in the admin.
-- Access: RLS on, no policies, nothing for anon / authenticated; service role only.

create table public.registration_settings (
  id           smallint    primary key default 1 check (id = 1),
  default_mode text        not null default 'contact_president'
                           check (default_mode in ('open', 'opening_soon', 'contact_president', 'closed')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

insert into public.registration_settings (id) values (1) on conflict (id) do nothing;

create trigger registration_settings_touch before update on public.registration_settings
  for each row execute function public.cms_touch_updated_at();

create table public.event_registration_modes (
  event_slug text        primary key references public.events_content (event_slug) on delete cascade,
  mode       text        not null check (mode in ('open', 'opening_soon', 'contact_president', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger event_registration_modes_touch before update on public.event_registration_modes
  for each row execute function public.cms_touch_updated_at();

create table public.department_presidents (
  department_id  text        primary key references public.departments (id) on delete restrict,
  president_name text        not null check (btrim(president_name) = president_name
                                             and char_length(president_name) between 1 and 120),
  -- An Indian mobile number as its 10 digits; the site adds +91 for the call and WhatsApp links.
  phone          text        not null check (phone ~ '^[6-9][0-9]{9}$'),
  is_published   boolean     not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create trigger department_presidents_touch before update on public.department_presidents
  for each row execute function public.cms_touch_updated_at();

alter table public.registration_settings enable row level security;
alter table public.event_registration_modes enable row level security;
alter table public.department_presidents enable row level security;

revoke all on table public.registration_settings from public, anon, authenticated, service_role;
revoke all on table public.event_registration_modes from public, anon, authenticated, service_role;
revoke all on table public.department_presidents from public, anon, authenticated, service_role;
grant select, update on table public.registration_settings to service_role;
grant select, insert, update, delete on table public.event_registration_modes to service_role;
grant select, insert, update, delete on table public.department_presidents to service_role;
