-- ============================================================================
-- SUPABASE SECURITY CHECK (reusable, works on any Supabase project)
-- ============================================================================
-- FOR SUPABASE DATABASES ONLY. On anything else (Neon, plain Postgres) it stops with a plain message
-- and checks nothing: use neon-security-check.sql there.
-- READ ONLY. This is one SELECT. It changes nothing and prints no row data
-- from your tables (only names of tables, columns, policies and functions).
--
-- HOW TO RUN
--   1. Supabase dashboard > SQL Editor > New query.
--   2. Paste this whole file and press Run.
--   3. You get one table. The first rows say SUMMARY: read those first.
--      Then look at the HIGH rows, then the CHECK rows.
--
-- WHAT THE WORDS MEAN
--   HIGH   Looks like real exposure. Fix soon, or be able to say why it's on purpose.
--   CHECK  Needs a human look. Often fine on purpose (a public contact form, for example).
--   INFO   For your records. Hidden unless you set show_info to true below.
--
-- A CLEAN RESULT IS NOT PROOF THE PROJECT IS SAFE. See the NOTE rows at the bottom
-- of the output for what this check cannot see.
--
-- THINGS YOU MAY WANT TO EDIT (all in the first block, "cfg")
--   exposed_schemas   schemas your API exposes (Supabase default: public)
--   show_info         true to also list INFO rows (policies, locked tables)
--   max_rows_per_check  how many rows to show per check (the SUMMARY shows true counts)
--   extra_sensitive   table names that hold personal or business data, if the
--                     name doesn't give it away
-- ============================================================================

WITH
cfg AS (
  SELECT
    ARRAY['public']::text[]            AS exposed_schemas,
    (to_regrole('anon') IS NOT NULL AND to_regrole('authenticated') IS NOT NULL
       AND to_regrole('service_role') IS NOT NULL AND to_regnamespace('auth') IS NOT NULL) AS is_supabase,
    false                              AS show_info,
    25                                 AS max_rows_per_check,
    ARRAY[]::text[]                    AS extra_sensitive,
    -- Names that suggest personal or business data. Matched against table names.
    '(user|profile|account|member|session|customer|subscriber|lead|order|payment|invoice|billing|subscription|token|secret|credential|invite|email|contact|message|chat|conversation|team|org|interest|password|admin|audit|visitor|report|document|upload|note|booking|patient|health|claim|ip_)'::text AS sensitive_re,
    -- Column names that decide what a person is allowed to do or get.
    '^(role|roles|is_admin|admin|is_superuser|is_staff|is_owner|permission|permissions|plan|tier|credits?|credit_balance|balance|quota|[a-z_]*_limit|stripe_[a-z_]*|is_paid|paid|is_verified|verified|is_approved|approved|banned|is_banned)$'::text AS privileged_col_re,
    -- Column names that suggest a secret. Names only: no values are ever read.
    '(password|passwd|secret|api_?key|access_?code|token|hash|ssn|private_?key|otp)'::text AS secret_col_re
),

tbl AS (
  SELECT c.oid, n.nspname::text AS sch, c.relname::text AS name,
         c.relrowsecurity AS rls,
         (c.relname ~* (SELECT sensitive_re FROM cfg)
          OR c.relname = ANY (SELECT unnest(extra_sensitive) FROM cfg)) AS sensitive
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r','p')
    AND n.nspname::text IN (SELECT unnest(exposed_schemas) FROM cfg)
),

-- fix: grants on single columns count too, not only whole-table grants
priv AS (
  SELECT t.*,
    concat_ws(',',
      CASE WHEN has_table_privilege(to_regrole('anon')::oid, t.oid, 'SELECT') THEN 'SELECT' WHEN has_any_column_privilege(to_regrole('anon')::oid, t.oid, 'SELECT') THEN 'SELECT(some columns)' END,
      CASE WHEN has_table_privilege(to_regrole('anon')::oid, t.oid, 'INSERT') THEN 'INSERT' WHEN has_any_column_privilege(to_regrole('anon')::oid, t.oid, 'INSERT') THEN 'INSERT(some columns)' END,
      CASE WHEN has_table_privilege(to_regrole('anon')::oid, t.oid, 'UPDATE') THEN 'UPDATE' WHEN has_any_column_privilege(to_regrole('anon')::oid, t.oid, 'UPDATE') THEN 'UPDATE(some columns)' END,
      CASE WHEN has_table_privilege(to_regrole('anon')::oid, t.oid, 'DELETE') THEN 'DELETE' END,
      CASE WHEN has_table_privilege(to_regrole('anon')::oid, t.oid, 'TRUNCATE') THEN 'TRUNCATE' END) AS anon_privs,
    concat_ws(',',
      CASE WHEN has_table_privilege(to_regrole('authenticated')::oid, t.oid, 'SELECT') THEN 'SELECT' WHEN has_any_column_privilege(to_regrole('authenticated')::oid, t.oid, 'SELECT') THEN 'SELECT(some columns)' END,
      CASE WHEN has_table_privilege(to_regrole('authenticated')::oid, t.oid, 'INSERT') THEN 'INSERT' WHEN has_any_column_privilege(to_regrole('authenticated')::oid, t.oid, 'INSERT') THEN 'INSERT(some columns)' END,
      CASE WHEN has_table_privilege(to_regrole('authenticated')::oid, t.oid, 'UPDATE') THEN 'UPDATE' WHEN has_any_column_privilege(to_regrole('authenticated')::oid, t.oid, 'UPDATE') THEN 'UPDATE(some columns)' END,
      CASE WHEN has_table_privilege(to_regrole('authenticated')::oid, t.oid, 'DELETE') THEN 'DELETE' END,
      CASE WHEN has_table_privilege(to_regrole('authenticated')::oid, t.oid, 'TRUNCATE') THEN 'TRUNCATE' END) AS auth_privs
  FROM tbl t
),

-- Every policy, with a few yes/no flags worked out once.
pol AS (
  SELECT x.*,
    (x.roles ~ '(anon|public)')  AS for_anon,         -- applies to the public key with no sign-in
    (x.roles ~ '(authenticated|public)') AS for_auth,  -- applies to any signed-in user
    -- "always true" in its usual spellings
    (x.u_norm IN ('true','1=1'))                AS u_open,
    (x.c_norm IN ('true','1=1',''))             AS c_open,
    -- Policies that only let the service role through are NOT open. A USING clause on
    -- an ALL policy covers writes too, so "auth.role() = 'service_role'" is safe.
    ((x.using_expr ~* 'service_role' OR x.check_expr ~* 'service_role')
       AND NOT ((x.using_expr||' '||x.check_expr) ~* '\mor\M')) AS svc_only
  FROM (
    SELECT p.schemaname::text AS sch, p.tablename::text AS name, p.policyname::text AS policyname,
           p.cmd::text AS cmd, p.roles::text AS roles,
           coalesce(p.qual,'(none)')       AS using_expr,
           coalesce(p.with_check,'(none)') AS check_expr,
           regexp_replace(lower(coalesce(p.qual,'')),       '[()\s]', '', 'g') AS u_norm,
           regexp_replace(lower(coalesce(p.with_check,'')), '[()\s]', '', 'g') AS c_norm
    FROM pg_policies p
    WHERE p.schemaname::text IN (SELECT unnest(exposed_schemas) FROM cfg)
  ) x
),
pol2 AS (
  SELECT pol.*,
    -- fix: quoted values in policies are blanked before printing, so a key written into a policy is not shown
    regexp_replace(regexp_replace(regexp_replace(using_expr, '''(service_role|authenticated|anonymous|anon|role|sub|email|user_metadata|app_metadata)''', E'\x01\\1\x01', 'g'), '''([^'']|'''')*''', '''***''', 'g'), E'\x01', '''', 'g') AS using_show,
    regexp_replace(regexp_replace(regexp_replace(check_expr, '''(service_role|authenticated|anonymous|anon|role|sub|email|user_metadata|app_metadata)''', E'\x01\\1\x01', 'g'), '''([^'']|'''')*''', '''***''', 'g'), E'\x01', '''', 'g') AS check_show,
    ((cmd = 'INSERT' AND c_open)
     OR (cmd = 'DELETE' AND u_open)
     OR (cmd IN ('UPDATE','ALL') AND u_open AND c_open)) AS write_open
  FROM pol
),

rows_out AS (

  -- DB-01 Row security is OFF and the public roles hold privileges.
  SELECT 'HIGH' AS severity, 'DB-01' AS check_id,
         'Row security is OFF and anon/signed-in roles have privileges' AS check_name,
         sch||'.'||name AS object,
         'anon can: '||coalesce(nullif(anon_privs,''),'nothing')
         ||' | signed-in users can: '||coalesce(nullif(auth_privs,''),'nothing')
         ||'. Anyone holding the public key can do this through the API. Fix: ALTER TABLE ... ENABLE ROW LEVEL SECURITY, then add only the policies you need.' AS detail
  FROM priv
  WHERE NOT rls AND (anon_privs <> '' OR auth_privs <> '')

  UNION ALL
  SELECT 'INFO','DB-02','Row security off, but no privileges for anon/signed-in', sch||'.'||name,
         'Only server code with the service key can reach it. Turning row security on is safer.'
  FROM priv
  WHERE NOT rls AND anon_privs = '' AND auth_privs = ''

  UNION ALL
  SELECT 'INFO','DB-03','Row security on, no policies (locked to the service role)', p.sch||'.'||p.name,
         'anon and signed-in users get nothing. Expected for server-only tables.'
  FROM priv p
  WHERE p.rls AND NOT EXISTS (SELECT 1 FROM pol WHERE pol.sch=p.sch AND pol.name=p.name)

  UNION ALL
  -- DB-04 Open write policies.
  SELECT CASE WHEN p.for_anon OR t.sensitive THEN 'HIGH' ELSE 'CHECK' END,
         'DB-04','Write policy is open to everyone (always true)',
         p.sch||'.'||p.name,
         'policy "'||p.policyname||'" '||p.cmd||' for roles '||p.roles
         ||' | using: '||left(p.using_show,80)||' | check: '||left(p.check_show,80)
         ||CASE WHEN p.for_anon THEN '. Reachable with no sign-in.' ELSE '. Any signed-in user (sign-up may be open to anyone).' END
         ||CASE WHEN t.sensitive THEN ' Table name suggests personal or business data.' ELSE '' END
         ||' If this is a public form on purpose, make sure nothing sensitive can be written and add a rate limit.'
  FROM pol2 p
  JOIN tbl t ON t.sch=p.sch AND t.name=p.name
  WHERE p.write_open AND NOT p.svc_only AND (p.for_anon OR p.for_auth)

  UNION ALL
  -- DB-05 Open read policies.
  SELECT CASE WHEN t.sensitive THEN 'HIGH' ELSE 'CHECK' END,
         'DB-05','Anyone can read every row (always true)',
         p.sch||'.'||p.name,
         'policy "'||p.policyname||'" '||p.cmd||' for roles '||p.roles
         ||CASE WHEN p.for_anon THEN '. Reachable with no sign-in.' ELSE '. Any signed-in user.' END
         ||CASE WHEN t.sensitive THEN ' Table name suggests personal or business data.' ELSE ' Fine for public data; not for people or business data.' END
  FROM pol2 p
  JOIN tbl t ON t.sch=p.sch AND t.name=p.name
  WHERE p.cmd IN ('SELECT','ALL') AND p.u_open AND NOT p.write_open AND NOT p.svc_only
    AND (p.for_anon OR p.for_auth)

  UNION ALL
  -- DB-06 Privileged columns people can write to themselves.
  SELECT 'HIGH','DB-06','Users may be able to edit their own role / plan / limit column',
         c.sch||'.'||c.name||'.'||c.col,
         concat_ws(' | ',
           CASE WHEN c.a_upd OR c.a_ins THEN 'anon: UPDATE='||c.a_upd||' INSERT='||c.a_ins END,
           CASE WHEN c.u_upd OR c.u_ins THEN 'signed-in: UPDATE='||c.u_upd||' INSERT='||c.u_ins END,
           'row security '||CASE WHEN c.rls THEN 'on' ELSE 'OFF' END,
           'write policies: '||coalesce((SELECT string_agg(left(p.policyname,40)||' ['||p.cmd||' '||p.roles||'] using '||left(p.using_show,60), ' ; ')
                                         FROM pol2 p WHERE p.sch=c.sch AND p.name=c.name AND p.cmd IN ('UPDATE','INSERT','ALL') AND NOT p.svc_only),'none'))
         ||'. A policy like "update where auth.uid() = id" lets a user change ANY column of their own row, including this one. Fix: REVOKE UPDATE (and INSERT) on the table from authenticated, then GRANT UPDATE only on the columns users should change.'
  FROM (
    SELECT t.oid, t.sch, t.name, t.rls, a.attname::text AS col,
      has_column_privilege(to_regrole('anon')::oid, t.oid, a.attname, 'UPDATE')          AS a_upd,
      has_column_privilege(to_regrole('anon')::oid, t.oid, a.attname, 'INSERT')          AS a_ins,
      has_column_privilege(to_regrole('authenticated')::oid, t.oid, a.attname, 'UPDATE') AS u_upd,
      has_column_privilege(to_regrole('authenticated')::oid, t.oid, a.attname, 'INSERT') AS u_ins
    FROM tbl t
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE a.attname ~* (SELECT privileged_col_re FROM cfg)
  ) c
  WHERE ((c.a_upd OR c.a_ins)
          AND (NOT c.rls OR EXISTS (SELECT 1 FROM pol2 p WHERE p.sch=c.sch AND p.name=c.name
                                    AND p.cmd IN ('UPDATE','INSERT','ALL') AND p.for_anon AND NOT p.svc_only)))
     OR ((c.u_upd OR c.u_ins)
          AND (NOT c.rls OR EXISTS (SELECT 1 FROM pol2 p WHERE p.sch=c.sch AND p.name=c.name
                                    AND p.cmd IN ('UPDATE','INSERT','ALL') AND p.for_auth AND NOT p.svc_only)))

  UNION ALL
  -- DB-07 Secret-looking columns that the public roles can read.
  SELECT CASE WHEN c.a_sel THEN 'HIGH' ELSE 'CHECK' END,
         'DB-07','Column that looks like a secret can be read through the API',
         c.sch||'.'||c.name||'.'||c.col,
         'readable by '||concat_ws(' and ', CASE WHEN c.a_sel THEN 'anon (no sign-in)' END, CASE WHEN c.u_sel THEN 'signed-in users' END)
         ||' | row security '||CASE WHEN c.rls THEN 'on' ELSE 'OFF' END
         ||'. Judged by column name only; no values were read. Check it really is a secret, and if so keep it out of the API (separate server-only table, or column privileges).'
  FROM (
    SELECT t.oid, t.sch, t.name, t.rls, a.attname::text AS col,
      has_column_privilege(to_regrole('anon')::oid, t.oid, a.attname, 'SELECT')          AS a_sel,
      has_column_privilege(to_regrole('authenticated')::oid, t.oid, a.attname, 'SELECT') AS u_sel
    FROM tbl t
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE a.attname ~* (SELECT secret_col_re FROM cfg)
  ) c
  WHERE (c.a_sel AND (NOT c.rls OR EXISTS (SELECT 1 FROM pol2 p WHERE p.sch=c.sch AND p.name=c.name
                       AND p.cmd IN ('SELECT','ALL') AND p.for_anon AND NOT p.svc_only)))
     OR (c.u_sel AND (NOT c.rls OR EXISTS (SELECT 1 FROM pol2 p WHERE p.sch=c.sch AND p.name=c.name
                       AND p.cmd IN ('SELECT','ALL') AND p.for_auth AND NOT p.svc_only)))

  UNION ALL
  -- DB-08 Policies that trust user_metadata, which signed-in users can edit themselves.
  SELECT 'HIGH','DB-08','Policy trusts user_metadata (users can edit it)',
         p.sch||'.'||p.name,
         'policy "'||p.policyname||'" '||p.cmd||' | using: '||left(p.using_show,100)||' | check: '||left(p.check_show,100)
         ||'. In Supabase, user_metadata can be changed by the user. Use app_metadata or a table only the server writes.'
  FROM pol2 p
  WHERE (p.using_expr||' '||p.check_expr) ~* 'user_metadata'

  UNION ALL
  -- DB-09 SECURITY DEFINER functions.
  SELECT CASE WHEN has_function_privilege(to_regrole('anon')::oid, f.oid, 'EXECUTE') THEN 'HIGH' ELSE 'CHECK' END,
         'DB-09','SECURITY DEFINER function (runs with its owner''s rights, skips row security)',
         n.nspname||'.'||f.proname||'('||pg_get_function_identity_arguments(f.oid)||')',
         'anon can run it: '||has_function_privilege(to_regrole('anon')::oid, f.oid, 'EXECUTE')
         ||' | signed-in users can run it: '||has_function_privilege(to_regrole('authenticated')::oid, f.oid, 'EXECUTE')
         ||' | search_path fixed: '||(coalesce(array_to_string(f.proconfig,','),'') LIKE '%search_path%')::text
         ||'. If anon can run it, anyone can call it through the API. Read its body to see what it does.'
  FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace
  WHERE f.prosecdef AND n.nspname::text IN (SELECT unnest(exposed_schemas) FROM cfg)
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = f.oid AND d.deptype = 'e')

  UNION ALL
  SELECT 'INFO','DB-10','Other function anon can run', n.nspname||'.'||f.proname||'('||pg_get_function_identity_arguments(f.oid)||')',
         'Runs as the caller (not SECURITY DEFINER).'
  FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace
  WHERE NOT f.prosecdef AND f.prokind = 'f' AND n.nspname::text IN (SELECT unnest(exposed_schemas) FROM cfg)
    AND has_function_privilege(to_regrole('anon')::oid, f.oid, 'EXECUTE')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = f.oid AND d.deptype = 'e')

  UNION ALL
  -- DB-11 Views and materialized views that skip row security.
  SELECT CASE WHEN has_any_column_privilege(to_regrole('anon')::oid, c.oid, 'SELECT') THEN 'HIGH' ELSE 'CHECK' END,
         'DB-11','View can skip row security',
         n.nspname||'.'||c.relname,
         'anon can read it: '||has_any_column_privilege(to_regrole('anon')::oid, c.oid, 'SELECT')
         ||' | signed-in can read it: '||has_any_column_privilege(to_regrole('authenticated')::oid, c.oid, 'SELECT')
         ||CASE WHEN c.relkind = 'm' THEN ' | materialized views never apply row security'
                ELSE ' | security_invoker is off, so it reads the underlying tables with its owner''s rights' END
         ||CASE WHEN c.relkind = 'v' AND pg_get_viewdef(c.oid) ~* '\mauth\.users\M'
                THEN ' | READS auth.users (emails and sign-in data)' ELSE '' END
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE c.relkind IN ('v','m') AND n.nspname::text IN (SELECT unnest(exposed_schemas) FROM cfg)
    AND (has_any_column_privilege(to_regrole('anon')::oid, c.oid, 'SELECT') OR has_any_column_privilege(to_regrole('authenticated')::oid, c.oid, 'SELECT'))
    AND (c.relkind = 'm'
         OR NOT (coalesce(c.reloptions::text,'') LIKE '%security_invoker=true%'
              OR coalesce(c.reloptions::text,'') LIKE '%security_invoker=on%'))

  UNION ALL
  -- DB-12 Who can create things in the public schema.
  SELECT 'HIGH','DB-12','anon or signed-in users can create objects in schema public','schema public',
         'anon: '||has_schema_privilege(to_regrole('anon')::oid,'public','CREATE')||' | signed-in: '||has_schema_privilege(to_regrole('authenticated')::oid,'public','CREATE')
  WHERE has_schema_privilege(to_regrole('anon')::oid,'public','CREATE') OR has_schema_privilege(to_regrole('authenticated')::oid,'public','CREATE')

  UNION ALL
  -- DB-13 Storage: public buckets.
  SELECT 'CHECK','DB-13','Public storage bucket','storage bucket: '||b.name,
         'Anyone with a file link can read files in it. Fine for public images; not for private documents.'
  FROM unnest(xpath('//name/text()', query_to_xml(
         CASE WHEN to_regclass('storage.buckets') IS NOT NULL
              THEN 'select name from storage.buckets where public'
              ELSE 'select null::text as name where false' END, false, false, ''))) AS b(name)

  UNION ALL
  -- DB-14 Storage: write policies not tied to one bucket.
  SELECT CASE WHEN (p.roles::text ~ '(anon|public)') THEN 'HIGH' ELSE 'CHECK' END,
         'DB-14','Storage policy lets people write without limiting it to a bucket or owner',
         'storage.objects policy "'||p.policyname||'"',
         p.cmd||' for roles '||p.roles::text||' | using: '||left(regexp_replace(regexp_replace(regexp_replace(coalesce(p.qual,'(none)'), '''(service_role|authenticated|anonymous|anon|role|sub|email|user_metadata|app_metadata)''', E'\x01\\1\x01', 'g'), '''([^'']|'''')*''', '''***''', 'g'), E'\x01', '''', 'g'),100)||' | check: '||left(regexp_replace(regexp_replace(regexp_replace(coalesce(p.with_check,'(none)'), '''(service_role|authenticated|anonymous|anon|role|sub|email|user_metadata|app_metadata)''', E'\x01\\1\x01', 'g'), '''([^'']|'''')*''', '''***''', 'g'), E'\x01', '''', 'g'),100)
  FROM pg_policies p
  WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
    AND p.cmd IN ('INSERT','UPDATE','DELETE','ALL')
    AND p.roles::text ~ '(anon|public|authenticated)'
    AND coalesce(p.qual,'')||' '||coalesce(p.with_check,'') !~* '(bucket_id|owner|auth\.uid|service_role)'

  UNION ALL
  -- DB-15 Realtime: tables whose changes are broadcast.
  SELECT CASE WHEN t.sensitive THEN 'CHECK' ELSE 'INFO' END,
         'DB-15','Table is in the realtime publication', pt.schemaname||'.'||pt.tablename,
         'Changes are broadcast to subscribers that pass row security. Make sure policies on this table are right.'
         ||CASE WHEN t.rls THEN '' ELSE ' ROW SECURITY IS OFF HERE.' END
  FROM pg_publication_tables pt
  JOIN tbl t ON t.sch = pt.schemaname AND t.name = pt.tablename
  WHERE pt.pubname = 'supabase_realtime'

  UNION ALL
  -- DB-16 Unusual roles with the power to skip row security.
  SELECT 'CHECK','DB-16','Role can skip row security', r.rolname,
         'bypassrls is on. Expected for postgres and service_role; look twice at anything else.'
  FROM pg_roles r
  WHERE r.rolbypassrls
    AND r.rolname NOT IN ('postgres','service_role','supabase_admin','supabase_auth_admin','supabase_storage_admin',
                          'supabase_read_only_user','supabase_replication_admin','authenticator','pgbouncer','dashboard_user')
    AND r.rolname !~ '^pg_'

  UNION ALL
  -- DB-17 Every policy, for the record.
  SELECT 'INFO','DB-17','Policy', sch||'.'||name,
         policyname||' | '||cmd||' | roles '||roles||' | using: '||left(using_show,100)||' | check: '||left(check_show,100)
         ||CASE WHEN svc_only THEN ' | service role only' ELSE '' END
  FROM pol2
),

ranked AS (
  SELECT r.*,
         CASE r.severity WHEN 'HIGH' THEN 1 WHEN 'CHECK' THEN 2 ELSE 3 END AS sev_rank,
         row_number() OVER (PARTITION BY r.check_id ORDER BY CASE r.severity WHEN 'HIGH' THEN 1 WHEN 'CHECK' THEN 2 ELSE 3 END, r.object) AS rn,
         count(*) OVER (PARTITION BY r.check_id) AS cnt
  FROM rows_out r
),

totals AS (
  SELECT count(*) FILTER (WHERE severity='HIGH')  AS n_high,
         count(*) FILTER (WHERE severity='CHECK') AS n_check,
         count(*) FILTER (WHERE severity='INFO')  AS n_info
  FROM rows_out
)

SELECT severity, check_id, check_name, object, detail
FROM (
  -- 1. The summary: the first thing you read
  SELECT 0 AS s1, 0 AS s2, 'SUMMARY' AS severity, '-' AS check_id, 'Overall result' AS check_name, '' AS object,
         CASE WHEN NOT (SELECT is_supabase FROM cfg)
              THEN 'STOPPED: this database does not look like Supabase (the roles anon, authenticated, service_role or the auth schema are missing). Nothing was checked. If it is Neon, run neon-security-check.sql instead. If it is plain Postgres, use neon-security-check.sql too: it does not need Supabase roles.'
              WHEN n_high = 0
              THEN 'No HIGH items found. That does not prove the database is safe; read the NOTE rows at the bottom.'
              ELSE n_high||' HIGH item(s) need attention. Start with the HIGH rows below.' END
         ||CASE WHEN NOT (SELECT is_supabase FROM cfg) THEN '' ELSE ' | HIGH: '||n_high||' | CHECK: '||n_check||' | INFO: '||n_info END
         ||CASE WHEN (SELECT show_info FROM cfg) OR NOT (SELECT is_supabase FROM cfg) THEN '' ELSE ' (INFO rows are hidden; set show_info to true to see them)' END AS detail
  FROM totals

  UNION ALL
  SELECT 0, 1, 'SUMMARY', '-', 'Tables looked at', '',
         (SELECT count(*) FROM tbl)||' tables in schema(s) '||array_to_string((SELECT exposed_schemas FROM cfg),',')
         ||' | with row security off: '||(SELECT count(*) FROM tbl WHERE NOT rls)
  WHERE (SELECT is_supabase FROM cfg)

  UNION ALL
  SELECT 1, min(sev_rank), 'SUMMARY', check_id, check_name, '',
         max(cnt)||' found'||CASE WHEN max(cnt) > (SELECT max_rows_per_check FROM cfg)
                                  THEN ' (first '||(SELECT max_rows_per_check FROM cfg)||' shown below)' ELSE '' END
         ||' | worst level: '||(array_agg(severity ORDER BY sev_rank))[1]
  FROM ranked
  WHERE (SELECT is_supabase FROM cfg) AND (severity <> 'INFO' OR (SELECT show_info FROM cfg))
  GROUP BY check_id, check_name

  UNION ALL
  -- 2. The details
  SELECT 2, sev_rank, severity, check_id, check_name, object, detail
  FROM ranked
  WHERE (SELECT is_supabase FROM cfg) AND rn <= (SELECT max_rows_per_check FROM cfg)
    AND (severity <> 'INFO' OR (SELECT show_info FROM cfg))

  UNION ALL
  -- 3. What this check cannot see
  SELECT 3, n, 'NOTE', '-', 'What this check cannot see', '', t
  FROM (VALUES
    (1, 'It reads settings (grants and policies), not data. It cannot tell if a policy like "auth.uid() = owner_id" is the right rule for your app.'),
    (2, 'It guesses which tables are sensitive and which columns are privileged or secret from their names. A table with an odd name can be missed.'),
    (3, 'It does not see leaked keys, who has dashboard access, Auth settings (open sign-ups, email confirmation, password rules), or Edge Function code.'),
    (4, 'It only looks at the schemas listed in exposed_schemas. If your API exposes other schemas, add them.'),
    (5, 'Row security rules are checked as written. Whether the app server uses the service key safely is a code question: use the repo check.')
  ) AS v(n, t)
  WHERE (SELECT is_supabase FROM cfg)
) q
ORDER BY s1, s2, check_id, object;
