# Security check kit (reusable)

Read-only checks you can drop into any project. Nothing here changes a database or a repo, and neither prints secret values. In policy rules, quoted text is shown as `'***'` apart from a few common words such as `service_role`; numbers are shown as they are.

## 1. Database checks: pick the file that matches the database

| Database | File | Where to run it |
|---|---|---|
| Supabase | `supabase-security-check.sql` | Supabase dashboard, SQL Editor |
| Neon (or any plain Postgres) | `neon-security-check.sql` | Neon console, your project, SQL Editor (pick the branch and database the app really uses) |

Paste the whole file, press Run, read the SUMMARY rows first, then HIGH, then CHECK. Paste the result back in chat. Output is capped at 25 rows per check so it won't get cut off. If you run the Supabase file on a database that isn't Supabase, it stops with one plain message and checks nothing.

**Supabase file** looks for: tables with row security off, open write or read policies, role/plan/limit columns users can edit on their own row, secret-looking columns readable through the API, policies that trust user_metadata, SECURITY DEFINER functions and views that skip row security, open storage buckets and policies, and realtime tables. A policy that only lets `service_role` through is not flagged.

**Neon file** looks for the same kinds of problems, but only calls something HIGH when an API-style role (`anonymous`, `authenticated`, which the Neon Data API uses) exists, can use the schema and has privileges on it. With no such roles it reports row-security gaps as INFO, because a database reached only by server code isn't exposed by that alone. It also checks: tables granted to PUBLIC, CREATE on schema public, Neon Auth user data (the `neon_auth` schema) reachable by an API role, login roles that skip row security (the owner role is one), row security that the table owner skips, plain `password` columns, and extensions that reach outside the database. It cannot tell whether the Data API is switched on (a console setting): check that on the Neon Data API page for the branch.

**Tested:** both on a local Postgres 16 (the Neon file on a fresh cluster with none of the Supabase roles or schemas, and on one with `anonymous`, `authenticated`, `neon_superuser` and `neon_auth` added). Not yet run on a real Supabase or Neon project.

**What only the repo check can cover on Neon.** Most Neon apps reach the database only through server code, so the real gates are the app's own routes, not database policies: routes with no sign-in check, SQL built from user input, which role the app connects as, and a leaked connection string in files or git history. The database check can't see any of that.

## 2. Repo check: `repo-security-check.mjs`
Needs Node 18+ and git. No installs.

    node repo-security-check.mjs /path/to/repo
    node repo-security-check.mjs . --url https://your-site.com   # also looks at the live site's headers
    node repo-security-check.mjs . --no-history --no-audit --out report.md

Looks for: secrets in files and in git history (file, line, commit only), env files committed, API routes with no auth that use the service key, AI or email, auth headers that fail open when the secret is unset, no rate limit on sign-in/email/AI routes, AI routes with short or no time limit, service key reachable from browser code, public variables with secret-like names, missing security headers, risky GitHub Actions settings, risky code patterns, and `npm audit` results.

Exit code 1 means at least one HIGH. Use a full clone (not shallow) so the history scan sees everything.

`repo-security-check.workflow.yml` is an optional GitHub Action that runs it monthly or on demand and puts the report in the run summary. It goes in `.github/workflows/`.

## Reading the results
- HIGH: fix soon, or be able to say why it's on purpose.
- CHECK: needs a human look. Many are fine (a public data route that reads with the service key, for example).
- If a real secret shows up, treat it as leaked and replace it. Removing the file does not remove it from git history.

## What a clean result does NOT mean
None of the checks proves a project is safe. They can't see: whether a policy or route rule is the right rule for the app, middleware or platform rules outside the files, environment variables and dashboard settings (Auth, spend limits, who has access), leaked keys that never touched git, bugs in app logic, or other repos. The repo check only understands JavaScript/TypeScript route layouts; other stacks get the secret, workflow and dependency checks only.
