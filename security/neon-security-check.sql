-- ============================================================================
-- NEON / PLAIN POSTGRES SECURITY CHECK (reusable)
-- ============================================================================
-- For a Neon database (or any plain Postgres). Use supabase-security-check.sql
-- for Supabase instead. READ ONLY: one SELECT, changes nothing, reads no row data
-- from your tables (only names of tables, columns, roles, policies, functions).
--
-- HOW TO RUN: Neon console > your project > SQL Editor. Pick the right branch and
-- database (the one the app really uses), paste this whole file, press Run.
-- Read the SUMMARY rows first, then HIGH, then CHECK. Paste the result back.
--
-- HOW NEON DIFFERS FROM SUPABASE (this is why the checks are different)
--   * Most Neon apps reach the database ONLY through server code (a connection
--     string), not through a public API. Then "row security off" is not by itself
--     a hole: the risk is in the app's routes and in who holds the connection
--     string. That part only the repo check can see.
--   * Neon has an optional "Data API" (turned on per branch). When it is on, anyone
--     with a request can reach tables through the roles "anonymous" (no sign-in) and
--     "authenticated" (a valid JWT), and the ONLY protection is grants and row
--     security. This check treats a table as API-reachable only if one of those
--     roles exists AND has USAGE on its schema AND has privileges on it.
--   * The default owner role (for example neondb_owner) is a member of
--     neon_superuser, which skips row security. An app that connects as that role
--     is not limited by any policy.
--   * Neon Auth keeps users in the neon_auth schema of your own database.
-- This check cannot see whether the Data API is switched on (that is a console
-- setting). It sees only whether the roles it uses exist and what they can do.
--
-- Works on a database with none of the Supabase roles or schemas, and when
-- anonymous/authenticated or neon_auth don't exist.
--
-- EDIT (first block): show_info, max_rows_per_check, extra_sensitive.
-- ============================================================================

WITH
cfg AS (
  SELECT
    false                   AS show_info,
    25                      AS max_rows_per_check,
    ARRAY[]::text[]         AS extra_sensitive,
    -- Roles the Neon Data API (and Supabase-style APIs) use. Only those that exist are used.
    ARRAY['anonymous','authenticated','anon']::text[] AS api_role_names,
    '(user|profile|account|member|session|customer|subscriber|lead|order|payment|invoice|billing|subscription|token|secret|credential|invite|email|contact|message|chat|conversation|team|org|interest|password|admin|audit|visitor|report|document|upload|note|booking|patient|health|claim|ip_)'::text AS sensitive_re,
    '^(role|roles|is_admin|admin|is_superuser|is_staff|is_owner|permission|permissions|plan|tier|credits?|credit_balance|balance|quota|[a-z_]*_limit|stripe_[a-z_]*|is_paid|paid|is_verified|verified|is_approved|approved|banned|is_banned)$'::text AS privileged_col_re,
    '(password|passwd|secret|api_?key|access_?code|token|hash|ssn|private_?key|otp)'::text AS secret_col_re
),

-- Roles an API would use that actually exist in THIS database.
api_roles AS (
  SELECT r.oid AS role_oid, r.rolname::text AS rolname
  FROM pg_roles r WHERE r.rolname IN (SELECT unnest(api_role_names) FROM cfg)
),

-- All user tables outside the system schemas.
tbl AS (
  SELECT c.oid, n.nspname::text AS sch, c.relname::text AS name,
         c.relrowsecurity AS rls, c.relforcerowsecurity AS rls_forced,
         pg_get_userbyid(c.relowner)::text AS owner,
         (c.relname ~* (SELECT sensitive_re FROM cfg)
          OR c.relname = ANY (SELECT unnest(extra_sensitive) FROM cfg)) AS sensitive
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r','p')
    AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
    AND n.nspname NOT LIKE 'pg\_%'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
),

-- What each existing API role can do to each table (needs USAGE on the schema too).
-- fix: grants on single columns count too, not only whole-table grants
reach AS (
  SELECT t.oid, t.sch, t.name, t.rls, t.sensitive, a.rolname,
         has_schema_privilege(a.role_oid, t.sch, 'USAGE') AS usage_ok,
         concat_ws(',',
           CASE WHEN has_table_privilege(a.role_oid, t.oid, 'SELECT') THEN 'SELECT' WHEN has_any_column_privilege(a.role_oid, t.oid, 'SELECT') THEN 'SELECT(some columns)' END,
           CASE WHEN has_table_privilege(a.role_oid, t.oid, 'INSERT') THEN 'INSERT' WHEN has_any_column_privilege(a.role_oid, t.oid, 'INSERT') THEN 'INSERT(some columns)' END,
           CASE WHEN has_table_privilege(a.role_oid, t.oid, 'UPDATE') THEN 'UPDATE' WHEN has_any_column_privilege(a.role_oid, t.oid, 'UPDATE') THEN 'UPDATE(some columns)' END,
           CASE WHEN has_table_privilege(a.role_oid, t.oid, 'DELETE') THEN 'DELETE' END) AS privs
  FROM tbl t CROSS JOIN api_roles a
),
reach_ok AS (SELECT * FROM reach WHERE usage_ok AND privs <> ''),

pol AS (
  SELECT x.*,
    (x.roles ~ '(anon|anonymous|public)') AS for_anon,
    (x.roles ~ '(authenticated|public)')  AS for_auth,
    (x.u_norm IN ('true','1=1'))          AS u_open,
    (x.c_norm IN ('true','1=1',''))       AS c_open,
    ((x.using_expr ~* 'service_role' OR x.check_expr ~* 'service_role')
       AND NOT ((x.using_expr||' '||x.check_expr) ~* '\mor\M')) AS svc_only
  FROM (
    SELECT p.schemaname::text AS sch, p.tablename::text AS name, p.policyname::text AS policyname,
           p.cmd::text AS cmd, p.roles::text AS roles,
           coalesce(p.qual,'(none)') AS using_expr, coalesce(p.with_check,'(none)') AS check_expr,
           regexp_replace(lower(coalesce(p.qual,'')),'[()\s]','','g') AS u_norm,
           regexp_replace(lower(coalesce(p.with_check,'')),'[()\s]','','g') AS c_norm
    FROM pg_policies p
    WHERE p.schemaname NOT IN ('pg_catalog','information_schema')
  ) x
),
pol2 AS (
  SELECT pol.*,
    -- fix: quoted values in policies are blanked before printing, so a key written into a policy is not shown
    regexp_replace(regexp_replace(regexp_replace(using_expr, '''(service_role|authenticated|anonymous|anon|role|sub|email|user_metadata|app_metadata)''', E'\x01\\1\x01', 'g'), '''([^'']|'''')*''', '''***''', 'g'), E'\x01', '''', 'g') AS using_show,
    regexp_replace(regexp_replace(regexp_replace(check_expr, '''(service_role|authenticated|anonymous|anon|role|sub|email|user_metadata|app_metadata)''', E'\x01\\1\x01', 'g'), '''([^'']|'''')*''', '''***''', 'g'), E'\x01', '''', 'g') AS check_show, ((cmd='INSERT' AND c_open) OR (cmd='DELETE' AND u_open)
                 OR (cmd IN ('UPDATE','ALL') AND u_open AND c_open)) AS write_open
  FROM pol
),

env AS (
  SELECT (SELECT count(*) FROM api_roles) AS n_api_roles,
         (SELECT string_agg(rolname, ', ' ORDER BY rolname) FROM api_roles) AS api_role_list,
         (to_regnamespace('neon_auth') IS NOT NULL) AS has_neon_auth,
         (to_regrole('anon') IS NOT NULL AND to_regnamespace('auth') IS NOT NULL) AS looks_supabase,
         current_database()::text AS dbname,
         current_user::text AS me,
         split_part(version(),' ',2) AS pg_version
),

rows_out AS (

  -- NEON-01 The key question: tables an API role can reach with row security OFF.
  SELECT 'HIGH' AS severity, 'NEON-01' AS check_id,
         'Row security is OFF on a table the API roles can reach' AS check_name,
         r.sch||'.'||r.name AS object,
         r.rolname||' can: '||r.privs
         ||'. If the Data API is on, anyone who can reach it as this role can do this. Fix: ALTER TABLE ... ENABLE ROW LEVEL SECURITY and add only the policies you need, or REVOKE the privileges.' AS detail
  FROM reach_ok r WHERE NOT r.rls

  UNION ALL
  -- NEON-02 Row security off, but no API role has privileges, or no API roles exist.
  SELECT 'INFO','NEON-02','Row security is off (no API role can reach it)', t.sch||'.'||t.name,
         'Fine if only your server code connects, as long as that code is the only gate. Whether it is is a code question: use the repo check.'
  FROM tbl t
  WHERE NOT t.rls AND NOT EXISTS (SELECT 1 FROM reach_ok r WHERE r.sch=t.sch AND r.name=t.name)

  UNION ALL
  -- NEON-03 Open write policies (only matter if the policy's roles can reach the table).
  SELECT CASE WHEN EXISTS (SELECT 1 FROM reach_ok r2 WHERE r2.sch=p.sch AND r2.name=p.name AND (r2.rolname = ANY(p.roles::text[]) OR 'public' = ANY(p.roles::text[]))) THEN 'HIGH' ELSE 'CHECK' END,
         'NEON-03','Write policy is open (always true)', p.sch||'.'||p.name,
         'policy "'||p.policyname||'" '||p.cmd||' for roles '||p.roles||' | using: '||left(p.using_show,80)||' | check: '||left(p.check_show,80)
         ||CASE WHEN (SELECT n_api_roles FROM env) = 0 THEN '. No API roles exist here, so this only matters for other roles that connect.' ELSE '. API roles exist: reachable if the Data API is on.' END
  FROM pol2 p
  WHERE p.write_open AND NOT p.svc_only

  UNION ALL
  -- NEON-04 Open read policies.
  SELECT CASE WHEN t.sensitive AND EXISTS (SELECT 1 FROM reach_ok r2 WHERE r2.sch=p.sch AND r2.name=p.name AND (r2.rolname = ANY(p.roles::text[]) OR 'public' = ANY(p.roles::text[]))) THEN 'HIGH' ELSE 'CHECK' END,
         'NEON-04','Anyone can read every row (always true)', p.sch||'.'||p.name,
         'policy "'||p.policyname||'" '||p.cmd||' for roles '||p.roles
         ||CASE WHEN t.sensitive THEN '. Table name suggests personal or business data.' ELSE '. Fine for public data.' END
  FROM pol2 p JOIN tbl t ON t.sch=p.sch AND t.name=p.name
  WHERE p.cmd IN ('SELECT','ALL') AND p.u_open AND NOT p.write_open AND NOT p.svc_only

  UNION ALL
  -- NEON-05 Policies that trust user_metadata (editable by the user in some auth setups).
  SELECT 'CHECK','NEON-05','Policy reads user_metadata from the token', p.sch||'.'||p.name,
         'policy "'||p.policyname||'" '||p.cmd||' | '||left(p.using_show,100)||'. Claims the user can edit must not decide access.'
  FROM pol2 p WHERE (p.using_expr||' '||p.check_expr) ~* 'user_metadata'

  UNION ALL
  -- NEON-06 Privileged columns an API role can write.
  SELECT 'HIGH','NEON-06','An API role can edit a role / plan / limit column',
         t.sch||'.'||t.name||'.'||a.attname,
         ar.rolname||' has '||concat_ws(' and ', CASE WHEN has_column_privilege(ar.role_oid,t.oid,a.attname,'UPDATE') THEN 'UPDATE' END,
                                                  CASE WHEN has_column_privilege(ar.role_oid,t.oid,a.attname,'INSERT') THEN 'INSERT' END)
         ||' | row security '||CASE WHEN t.rls THEN 'on' ELSE 'OFF' END
         ||'. A policy such as "update where user_id = current user" lets a user change ANY column of their own row. Fix: REVOKE UPDATE/INSERT on the table from that role, then GRANT only the columns users may change.'
  FROM tbl t
  JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped
  CROSS JOIN api_roles ar
  WHERE a.attname ~* (SELECT privileged_col_re FROM cfg)
    AND has_schema_privilege(ar.role_oid, t.sch, 'USAGE')
    AND (has_column_privilege(ar.role_oid,t.oid,a.attname,'UPDATE') OR has_column_privilege(ar.role_oid,t.oid,a.attname,'INSERT'))
    AND (NOT t.rls OR EXISTS (SELECT 1 FROM pol2 p WHERE p.sch=t.sch AND p.name=t.name AND p.cmd IN ('UPDATE','INSERT','ALL')
                              AND NOT p.svc_only AND (p.roles ~ ar.rolname OR p.roles ~ 'public')))

  UNION ALL
  -- NEON-07 Secret-looking columns an API role can read.
  SELECT 'HIGH','NEON-07','Column that looks like a secret can be read by an API role',
         t.sch||'.'||t.name||'.'||a.attname,
         ar.rolname||' can SELECT it | row security '||CASE WHEN t.rls THEN 'on' ELSE 'OFF' END
         ||'. Judged by name only; no values were read.'
  FROM tbl t
  JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped
  CROSS JOIN api_roles ar
  WHERE a.attname ~* (SELECT secret_col_re FROM cfg)
    AND has_schema_privilege(ar.role_oid, t.sch, 'USAGE')
    AND has_column_privilege(ar.role_oid,t.oid,a.attname,'SELECT')
    AND (NOT t.rls OR EXISTS (SELECT 1 FROM pol2 p WHERE p.sch=t.sch AND p.name=t.name AND p.cmd IN ('SELECT','ALL')
                              AND NOT p.svc_only AND (p.roles ~ ar.rolname OR p.roles ~ 'public')))

  UNION ALL
  -- NEON-08 Columns literally named password (stored how?). Names only.
  SELECT 'CHECK','NEON-08','Column named like a plain password', t.sch||'.'||t.name||'.'||a.attname,
         'If this holds readable passwords, that is a problem on its own. It should hold a salted hash (bcrypt, argon2) or not exist (use an auth service). Names only; nothing was read.'
  FROM tbl t JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped
  WHERE a.attname ~* '^(password|passwd|pass|pwd)$'

  UNION ALL
  -- NEON-09 PUBLIC (every role) holds privileges on a table.
  SELECT CASE WHEN t.sensitive THEN 'HIGH' ELSE 'CHECK' END,
         'NEON-09','Every role in the database has privileges on this table (granted to PUBLIC)', t.sch||'.'||t.name,
         concat_ws(' | ',
           (SELECT string_agg(DISTINCT acl.privilege_type, ',') FROM aclexplode((SELECT relacl FROM pg_class WHERE oid=t.oid)) acl WHERE acl.grantee = 0),
           (SELECT 'on some columns: '||string_agg(DISTINCT acl.privilege_type, ',') FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) acl WHERE a.attrelid=t.oid AND acl.grantee = 0))
         ||'. Any role that can connect, including ones added later, gets this.'
  FROM tbl t
  WHERE EXISTS (SELECT 1 FROM aclexplode((SELECT relacl FROM pg_class WHERE oid=t.oid)) acl WHERE acl.grantee = 0)
     OR EXISTS (SELECT 1 FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) acl WHERE a.attrelid=t.oid AND acl.grantee = 0)

  UNION ALL
  -- NEON-10 Anyone allowed to create objects in schema public.
  SELECT CASE WHEN (SELECT n_api_roles FROM env) > 0 THEN 'HIGH' ELSE 'CHECK' END,
         'NEON-10','Every role can create objects in schema public', 'schema public',
         'PUBLIC has CREATE on public (older Postgres default). Fix: REVOKE CREATE ON SCHEMA public FROM PUBLIC.'
  FROM pg_namespace n
  WHERE n.nspname='public' AND EXISTS (SELECT 1 FROM aclexplode(n.nspacl) acl WHERE acl.grantee=0 AND acl.privilege_type='CREATE')

  UNION ALL
  -- NEON-11 SECURITY DEFINER functions.
  SELECT CASE WHEN EXISTS (SELECT 1 FROM api_roles ar WHERE has_function_privilege(ar.role_oid, f.oid, 'EXECUTE')) THEN 'HIGH' ELSE 'CHECK' END,
         'NEON-11','SECURITY DEFINER function (runs with its owner''s rights, skips row security)',
         n.nspname||'.'||f.proname||'('||pg_get_function_identity_arguments(f.oid)||')',
         'owner: '||pg_get_userbyid(f.proowner)||' | callable by PUBLIC: '||EXISTS (SELECT 1 FROM aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) acl WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE')
         ||' | search_path fixed: '||(coalesce(array_to_string(f.proconfig,','),'') LIKE '%search_path%')::text
         ||'. Read its body to see what it does.'
  FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace
  WHERE f.prosecdef AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg\_%'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=f.oid AND d.deptype='e')

  UNION ALL
  -- NEON-12 Views that skip row security.
  SELECT CASE WHEN EXISTS (SELECT 1 FROM api_roles ar WHERE has_any_column_privilege(ar.role_oid, c.oid, 'SELECT')) THEN 'HIGH' ELSE 'INFO' END,
         'NEON-12','View or materialized view skips row security', n.nspname||'.'||c.relname,
         CASE WHEN c.relkind='m' THEN 'materialized views never apply row security' ELSE 'security_invoker is off: it reads tables with its owner''s rights' END
         ||CASE WHEN c.relkind='v' AND pg_get_viewdef(c.oid) ~* '\m(neon_auth|auth)\.' THEN ' | reads the auth schema (user data)' ELSE '' END
         ||CASE WHEN EXISTS (SELECT 1 FROM api_roles ar WHERE has_any_column_privilege(ar.role_oid, c.oid, 'SELECT')) THEN ' | an API role can read it' ELSE ' | no API role can read it' END
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE c.relkind IN ('v','m') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg\_%'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=c.oid AND d.deptype='e')
    AND (c.relkind='m' OR NOT (coalesce(c.reloptions::text,'') LIKE '%security_invoker=true%' OR coalesce(c.reloptions::text,'') LIKE '%security_invoker=on%'))

  UNION ALL
  -- NEON-13 Neon Auth schema: user data lives in your database.
  SELECT CASE WHEN EXISTS (SELECT 1 FROM reach_ok r WHERE r.sch='neon_auth') THEN 'HIGH' ELSE 'INFO' END,
         'NEON-13','Neon Auth user data is in this database', 'schema neon_auth',
         (SELECT count(*) FROM tbl WHERE sch='neon_auth')||' table(s)'
         ||CASE WHEN EXISTS (SELECT 1 FROM reach_ok r WHERE r.sch='neon_auth') THEN ' | AN API ROLE CAN READ OR WRITE THEM. User records should not be reachable through the Data API.' ELSE ' | no API role has access (good). Server code that reads it must still only return the signed-in user''s own record.' END
  FROM env WHERE has_neon_auth

  UNION ALL
  -- NEON-14 Login roles with full power (members of neon_superuser, superuser or bypassrls).
  SELECT 'CHECK','NEON-14','Login role that skips row security', r.rolname,
         concat_ws(' | ',
           CASE WHEN r.rolsuper THEN 'superuser' END,
           CASE WHEN r.rolbypassrls THEN 'bypassrls' END,
           CASE WHEN pg_has_role(r.oid, to_regrole('neon_superuser')::oid, 'member') THEN 'member of neon_superuser' END)
         ||'. Expected for the project owner role. An app that connects as it is not limited by row security. For user-facing work, give the app its own role with only the grants it needs.'
  FROM pg_roles r
  WHERE r.rolcanlogin
    AND (r.rolsuper OR r.rolbypassrls OR (to_regrole('neon_superuser') IS NOT NULL AND pg_has_role(r.oid, to_regrole('neon_superuser')::oid, 'member')))
    AND r.rolname NOT IN ('cloud_admin','neon_service','postgres','neon_superuser') AND r.rolname !~ '^pg_'

  UNION ALL
  -- NEON-15 Row security is on but the table owner is not held to it.
  SELECT 'CHECK','NEON-15','Row security is on but not forced for the table owner',
         count(*)||' table(s)',
         'Table owners skip row security unless FORCE ROW LEVEL SECURITY is set. If the app connects as the owner role, these policies do nothing for it. Examples: '
         ||(SELECT string_agg(sch||'.'||name, ', ') FROM (SELECT sch, name FROM tbl WHERE rls AND NOT rls_forced ORDER BY sch, name LIMIT 5) z)
  FROM tbl WHERE rls AND NOT rls_forced HAVING count(*) > 0

  UNION ALL
  -- NEON-16 Extensions that reach outside the database or run untrusted code.
  SELECT 'CHECK','NEON-16','Extension that can reach outside the database or run untrusted code', 'extension '||e.extname,
         'Version '||e.extversion||'. Make sure only trusted roles can use it and that no user input reaches it.'
  FROM pg_extension e
  WHERE e.extname IN ('dblink','postgres_fdw','file_fdw','http','pg_net','plpython3u','plperlu','pltclu','adminpack','pg_read_file','pgsql_http')

  UNION ALL
  -- NEON-17 Roles the API uses and what they hold, for the record.
  SELECT 'INFO','NEON-17','API role present', ar.rolname,
         'USAGE on public: '||has_schema_privilege(ar.role_oid,'public','USAGE')
         ||' | tables it can reach: '||(SELECT count(*) FROM reach_ok r WHERE r.rolname=ar.rolname)
         ||' | tables it can write: '||(SELECT count(*) FROM reach_ok r WHERE r.rolname=ar.rolname AND r.privs ~ '(INSERT|UPDATE|DELETE)')
  FROM api_roles ar

  UNION ALL
  SELECT 'INFO','NEON-18','Policy', sch||'.'||name,
         policyname||' | '||cmd||' | roles '||roles||' | using: '||left(using_show,100)||' | check: '||left(check_show,100)
  FROM pol2
),

ranked AS (
  SELECT r.*, CASE r.severity WHEN 'HIGH' THEN 1 WHEN 'CHECK' THEN 2 ELSE 3 END AS sev_rank,
         row_number() OVER (PARTITION BY r.check_id ORDER BY CASE r.severity WHEN 'HIGH' THEN 1 WHEN 'CHECK' THEN 2 ELSE 3 END, r.object) AS rn,
         count(*) OVER (PARTITION BY r.check_id) AS cnt
  FROM rows_out r
),
totals AS (
  SELECT count(*) FILTER (WHERE severity='HIGH') AS n_high, count(*) FILTER (WHERE severity='CHECK') AS n_check,
         count(*) FILTER (WHERE severity='INFO') AS n_info FROM rows_out
)

SELECT severity, check_id, check_name, object, detail
FROM (
  SELECT 0 AS s1, 0 AS s2, 'SUMMARY' AS severity, '-' AS check_id, 'Overall result' AS check_name, '' AS object,
         CASE WHEN n_high = 0 THEN 'No HIGH items found. That does not prove the database is safe; see the NOTE rows.'
              ELSE n_high||' HIGH item(s) need attention. Start with the HIGH rows below.' END
         ||' | HIGH: '||n_high||' | CHECK: '||n_check||' | INFO: '||n_info
         ||CASE WHEN (SELECT show_info FROM cfg) THEN '' ELSE ' (INFO rows hidden; set show_info to true to see them)' END AS detail
  FROM totals

  UNION ALL
  SELECT 0, 1, 'SUMMARY', '-', 'What was found here', '',
         'database '||dbname||' | Postgres '||pg_version||' | connected as '||me
         ||' | '||(SELECT count(*) FROM tbl)||' tables, '||(SELECT count(*) FROM tbl WHERE NOT rls)||' with row security off'
         ||' | API roles present: '||coalesce(api_role_list,'none')
         ||CASE WHEN n_api_roles = 0 THEN ' (so nothing here is reachable through a Data API-style role; the risk is in server code and who holds the connection string)'
                ELSE ' (the Data API may be on: check the Neon console, Data API page for this branch)' END
         ||CASE WHEN has_neon_auth THEN ' | Neon Auth schema present' ELSE '' END
         ||CASE WHEN looks_supabase THEN ' | This looks like Supabase: use supabase-security-check.sql instead' ELSE '' END
  FROM env

  UNION ALL
  SELECT 1, min(sev_rank), 'SUMMARY', check_id, check_name, '',
         max(cnt)||' found'||CASE WHEN max(cnt) > (SELECT max_rows_per_check FROM cfg) THEN ' (first '||(SELECT max_rows_per_check FROM cfg)||' shown below)' ELSE '' END
         ||' | worst level: '||(array_agg(severity ORDER BY sev_rank))[1]
  FROM ranked WHERE severity <> 'INFO' OR (SELECT show_info FROM cfg)
  GROUP BY check_id, check_name

  UNION ALL
  SELECT 2, sev_rank, severity, check_id, check_name, object, detail
  FROM ranked WHERE rn <= (SELECT max_rows_per_check FROM cfg) AND (severity <> 'INFO' OR (SELECT show_info FROM cfg))

  UNION ALL
  SELECT 3, n, 'NOTE', '-', 'What this check cannot see', '', t
  FROM (VALUES
    (1, 'It reads grants, roles and policies, not data. It cannot tell whether a policy is the right rule for your app.'),
    (2, 'It cannot see whether the Neon Data API is switched on. Check the console for the branch. If it is off and only your server connects, "row security off" is not a hole by itself.'),
    (3, 'Most Neon risk is in server code, not the database: routes with no sign-in check, SQL built from user input, which role the app connects as, and a leaked connection string. Only the repo check can look at those (and at git history for the connection string).'),
    (4, 'It cannot see Neon console settings: IP Allow, who is on the project, role passwords, branch settings, Neon Auth settings, JWKS setup for the Data API.'),
    (5, 'Tables and columns are judged sensitive or privileged by name. A table with an odd name can be missed.')
  ) AS v(n, t)
) q
ORDER BY s1, s2, check_id, object;
