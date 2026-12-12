/**
 * Read-only catalog checks for cms_rate_limits and its six functions (Phase 0). Used live by
 * tests/supabase/rate-limit-permissions.test.ts and offline (PGlite, all migrations) by
 * tests/unit/catalog-sql.test.ts, so the query itself is verified before it meets a live database.
 */
/** One row: marker + every problem found ('' when all checks pass). */
export const CATALOG_SQL = `
with fns(name, sig) as (values
  ('cms_rate_limit_hit', 'public.cms_rate_limit_hit(text,text,text,integer,integer)'),
  ('cms_public_write_hit', 'public.cms_public_write_hit(text,text,integer,integer,integer)'),
  ('cms_rate_limit_status', 'public.cms_rate_limit_status(text,text,text,integer)'),
  ('cms_rate_limit_clear', 'public.cms_rate_limit_clear(text,text)'),
  ('cms_count_expired_rate_limits', 'public.cms_count_expired_rate_limits()'),
  ('cms_purge_rate_limits', 'public.cms_purge_rate_limits(integer)')
),
procs as (select f.name, p.* from fns f left join pg_proc p on p.oid = to_regprocedure(f.sig)),
checks(problem) as (
  select 'table missing' where to_regclass('public.cms_rate_limits') is null
  union all
  select 'rls off' from pg_class where oid = to_regclass('public.cms_rate_limits') and not relrowsecurity
  union all
  select 'policy ' || policyname from pg_policies where schemaname = 'public' and tablename = 'cms_rate_limits'
  union all
  select 'table grant ' || grantee || ' ' || privilege_type
    from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'cms_rate_limits'
     and grantee <> (select tableowner from pg_tables where schemaname = 'public' and tablename = 'cms_rate_limits')
     and not (grantee = 'service_role' and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE'))
  union all
  select 'service_role lacks ' || p from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p
   where to_regclass('public.cms_rate_limits') is not null
     and not has_table_privilege('service_role', 'public.cms_rate_limits', p)
  union all
  select r || ' has table access' from unnest(array['anon', 'authenticated']) r
   where to_regclass('public.cms_rate_limits') is not null
     and has_table_privilege(r, 'public.cms_rate_limits', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  union all
  select 'function missing ' || name from procs where oid is null
  union all
  select name || ' is SECURITY DEFINER' from procs where oid is not null and prosecdef
  union all
  select name || ' search_path not empty' from procs
   where oid is not null and not coalesce(proconfig @> array['search_path=""'], false)
  union all
  select name || ' executable by PUBLIC' from procs
   where oid is not null and exists (
     select 1 from aclexplode(coalesce(proacl, acldefault('f', proowner))) a where a.grantee = 0)
  union all
  select name || ' executable by ' || r from procs cross join unnest(array['anon', 'authenticated']) r
   where oid is not null and has_function_privilege(r, oid, 'EXECUTE')
  union all
  select name || ' not executable by service_role' from procs
   where oid is not null and not has_function_privilege('service_role', oid, 'EXECUTE')
)
select 'phase0-catalog' as marker,
       coalesce(string_agg(problem, ' | ' order by problem), '') as problems
  from checks;
`;
