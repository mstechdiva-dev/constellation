# Constellation security check

One read-only check for this repo. It changes nothing and does not print secret values.

What this project is: plain JavaScript (Node 22, no packages). A GitHub Action reads the last 30 days of the owner's repos, private ones included, builds `site/data.json` and publishes the page in `site/` to GitHub Pages. No database, no server, no sign-in, no webhooks. The access worth protecting is the GitHub token and the other repository secrets in `.github/workflows/update.yml`.

## Run it

Needs Node 18 or newer and git. Nothing to install. From the repo root:

```bash
node security/repo-security-check.mjs .
```

Exit code 1 means at least one HIGH. Use a full clone so the history scan sees everything. Because this repo is public, do not paste the report anywhere public.

It looks for:

- secrets in files and in git history, and env files that were committed
- `site/data.json` or the private `.tmp` files in git
- browser code that builds HTML from text, or mentions a token, a database address or the GitHub API
- scripts that call another network address or log secrets or private names
- a server or route appearing, or the local preview server (`scripts/serve.mjs`) writing or listening beyond this computer
- workflows: secrets given too widely, outside triggers, unpinned actions, uploading more than the page, publishing without the leak check
- risky code patterns, and packages if any are ever added

The only server meant to exist is `scripts/serve.mjs`, and `scripts/lib/fixture.mjs` is treated as test data. If you change either arrangement on purpose, update the script.

## Monthly run (optional)

`repo-security-check.workflow.yml` runs the check monthly or on demand. It does nothing until it is copied to `.github/workflows/`. It reports only and does not fail on findings. While the repo is public the run summary shows only the counts; run the check yourself to see the details. GitHub can pause scheduled runs in a public repo after 60 days without activity, and the Keepalive workflow only re-enables Update.

## Not covered

- GitHub settings: who has access, branch rules, the permissions on the fetch token, secret values, Pages settings, past run logs and artifacts.
- What ends up in the published `data.json`. The leak check inside the Update workflow looks at that.
- Databases and server routes. This project has none. If one is added, this check only says that it appeared.
- Whether the logic in `scripts/` is right. The checks match text patterns and can miss things.

A clean result does not prove the project is safe. If a real secret shows up, replace it: deleting the file does not remove it from git history.
