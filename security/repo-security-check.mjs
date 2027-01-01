#!/usr/bin/env node
// REPO SECURITY CHECK for Constellation (mstechdiva-dev/constellation)
//
// What this project is, from its code: plain JavaScript (Node 22, no packages).
// A GitHub Action reads the owner's repos, private ones included, through the
// GitHub API, builds site/data.json and publishes the static page in site/ to
// GitHub Pages. There is no database, no server, no routes and no sign-in.
// The powerful access is the GitHub token and the other repository secrets used
// by .github/workflows/update.yml, and this repository is public.
//
// Read only. No dependencies. Needs Node 18 or newer and git (plus npm if the
// project ever gains packages).
//
//   node repo-security-check.mjs [path-to-repo] [options]
//
//   --no-history      skip the git history secret scan
//   --no-audit        skip `npm audit` (it needs network access)
//   --out report.md   also write the report to a file
//
// It NEVER prints the value of a secret. It prints the file, the line number and
// the kind of secret it looks like, and for history hits the short commit id.
// If you find a real secret, treat it as leaked: replace it with a new one.
//
// Exit code: 0 = no HIGH findings, 1 = at least one HIGH, 2 = could not run.

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'

// ----------------------------------------------------------------- arguments
const args = process.argv.slice(2)
const flag = (n) => args.includes(n)
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null }
const optValues = new Set(['--out'])
const positional = args.filter((a, i) => !a.startsWith('--') && !optValues.has(args[i - 1]))
const ROOT = path.resolve(positional[0] || '.')
const OUT = opt('--out')
if (!fs.existsSync(ROOT)) { console.error(`Path not found: ${ROOT}`); process.exit(2) }

// ------------------------------------------------------------------ findings
const findings = [] // {sev, id, title, where, note}
const notes = []    // things that could not be checked
const add = (sev, id, title, where, note = '') => findings.push({ sev, id, title, where, note })
const git = (...a) => { try { return execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return null } }
const isGit = git('rev-parse', '--git-dir') !== null

// --------------------------------------------------------------------- files
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'out', 'coverage', '.vercel', '.turbo', 'vendor', '__pycache__', '.venv', 'venv'])
const CODE_EXT = /\.(m?[jt]sx?|cjs|py|rb|go|php|sql|ya?ml|json|toml|sh|env|md|html|css|txt)$/i
const files = []
// fix: build/out/dist/coverage/vendor are only generated output beside a project manifest; deeper ones can be real routes (app/api/x/build)
const OUTPUT_DIRS = new Set(['dist', 'build', 'out', 'coverage', 'vendor'])
const MANIFESTS = ['package.json', 'composer.json', 'go.mod', 'Gemfile', 'pyproject.toml']
const skipDir = (parent, name) => SKIP_DIRS.has(name) && (!OUTPUT_DIRS.has(name) || parent === ROOT || MANIFESTS.some((m) => fs.existsSync(path.join(parent, m))))
;(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!skipDir(d, e.name)) walk(path.join(d, e.name)) }
    else if (e.isFile()) files.push(path.join(d, e.name))
  }
})(ROOT)
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/')
const read = (f) => { try { const s = fs.statSync(f); if (s.size > 1.5e6) return ''; return fs.readFileSync(f, 'utf8') } catch { return '' } }
const isCode = (f) => /\.(m?[jt]sx?|cjs|py|rb|go|php)$/i.test(f)
const cache = new Map()
const text = (f) => { if (!cache.has(f)) cache.set(f, read(f)); return cache.get(f) }
const lineOf = (src, idx) => src.slice(0, idx).split('\n').length

// ------------------------------------------------------- 1. secrets in files
// Each pattern is a "kind". Values are never printed.
const SECRET_PATTERNS = [
  ['AWS access key id', /\bAKIA[0-9A-Z]{16}\b/],
  ['Stripe live secret key', /\b(sk|rk)_live_[0-9a-zA-Z]{16,}\b/],
  ['Anthropic API key', /\bsk-ant-[0-9a-zA-Z_-]{60,}\b/],
  ['OpenAI-style API key', /\bsk-(proj-)?[0-9a-zA-Z_-]{32,}\b/],
  ['GitHub token', /\b(ghp|gho|ghs|ghu|ghr)_[0-9a-zA-Z]{30,}\b|\bgithub_pat_[0-9a-zA-Z_]{40,}\b/],
  ['Slack token', /\bxox[abprs]-[0-9a-zA-Z-]{10,}\b/],
  ['Resend API key', /\bre_[0-9a-zA-Z]{8,}_[0-9a-zA-Z]{16,}\b|\bre_[0-9a-zA-Z]{30,}\b/],
  ['SendGrid API key', /\bSG\.[0-9a-zA-Z_-]{16,}\.[0-9a-zA-Z_-]{16,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Private key block', /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['Value written next to a token or salt name this project uses', /\b(GH_FETCH_TOKEN|GH_TOKEN|STAR_SALT)[ \t]*[=:][ \t]*['"]?[A-Za-z0-9_+\/-]{20,}/],
  ['Private repo mapping written into a file', /\b(SITE_NAMES|VENTURE_MAP|ANNOUNCED_VENTURES)[ \t]*[=:][ \t]*['"]?[\[{][ \t]*\\?["'][^"'\n]+["']/],
  ['Database URL with password', /\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis):\/\/[^\s:@/'"]+:[^\s@/'"]{3,}@[^\s'"]+/],
]
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g
const GENERIC_ASSIGN = /\b([A-Za-z0-9_]*(secret|salt|api_?key|apikey|passwd|password|private_?key|access_?token|auth_?token)[A-Za-z0-9_]*)\s*[:=]\s*['"`]([^'"`\s]{16,})['"`]/gi
const PLACEHOLDER = /(your[_-]|example|placeholder|changeme|xxxx|<[^>]+>|\.\.\.|process\.env|\$\{|test|dummy|sample|todo|redacted|insert)/i

// Obvious fakes: alphabet or digit runs, or a value with very few distinct characters.
const looksFake = (v) => {
  const t = v.replace(/^(sk-ant-|sk-proj-|sk-|ghp_|gho_|ghs_|ghu_|ghr_|github_pat_|xox[abprs]-|re_|SG\.|AKIA|sk_live_|rk_live_)/, '')
  if (new Set(t.toLowerCase()).size < 6) return true
  const seq = 'abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz'
  return t.length >= 12 && (seq.includes(t.toLowerCase()) || '0123456789abcdef0123456789abcdef'.includes(t.toLowerCase()) || /^(x+|0+|1+|a+|\*+)$/i.test(t))
}
function scanText(src, label, onHit) {
  for (const [kind, re] of SECRET_PATTERNS) {
    const g = new RegExp(re.source, 'g'); let m
    while ((m = g.exec(src))) {
      if (kind !== 'Private key block' && kind !== 'Database URL with password' && looksFake(m[0])) continue
      if (kind === 'Database URL with password') {
        // Skip examples: placeholder passwords or hosts, template variables, local hosts.
        const u = /:\/\/([^:@/]+):([^@/]+)@([^\s/'"?:]+)/.exec(m[0]) || []
        const pw = u[2] || '', host = u[3] || ''
        if (PLACEHOLDER.test(pw) || /^(pass(word)?|pwd|secret|xxx+|\*+|x+|\[.*\]|\$.*|%s|\{.*\}|user|your.*|changeme)$/i.test(pw)
            || /(localhost|127\.0\.0\.1|example|^(db|host|hostname|db-?host|my-?host)$|<|\$|\{|%s|\[|your)/i.test(host)) continue // fix: only a bare "db"/"host" is a placeholder, not acme-prod-db
      }
      onHit(kind, lineOf(src, m.index))
    }
  }
  let m; JWT_RE.lastIndex = 0
  while ((m = JWT_RE.exec(src))) onHit('Signed token (JWT)', lineOf(src, m.index))
  GENERIC_ASSIGN.lastIndex = 0
  while ((m = GENERIC_ASSIGN.exec(src))) {
    if (PLACEHOLDER.test(m[3]) || PLACEHOLDER.test(m[1] + '=' + m[3]) || /(secret|password|passwd|fake|mock|sample)/i.test(m[3])) continue
    if (/^[A-Za-z_.]+$/.test(m[3])) continue // looks like a word or code path, not a secret
    onHit('Hard-coded value assigned to a secret-like name', lineOf(src, m.index))
  }
}

const ENV_FILE = /(^|\/)\.env(\.[A-Za-z0-9_-]+)?$/
const ENV_TEMPLATE = /\.(sample|example|template|dist)$/i
{
  const tracked = isGit ? new Set((git('ls-files') || '').split('\n').filter(Boolean)) : null
  for (const f of files) {
    const r = rel(f)
    if (ENV_FILE.test(r) && !ENV_TEMPLATE.test(r)) {
      const inGit = tracked ? tracked.has(r) : null
      if (inGit) add('HIGH', 'REPO-01', 'Env file is committed to git', r, 'Env files hold secrets. Remove from git, add to .gitignore, and rotate anything that was in it.')
      else if (inGit === false) add('INFO', 'REPO-01', 'Env file present but not tracked by git (good)', r)
    }
    if (!CODE_EXT.test(f) && !ENV_FILE.test(r)) continue
    if (ENV_TEMPLATE.test(r) || /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(r)) continue
    const src = text(f); if (!src) continue
    const seen = new Set()
    scanText(src, r, (kind, line) => {
      const k = kind + ':' + line; if (seen.has(k)) return; seen.add(k)
      const isTest = /(^|\/)(test|tests|__tests__|fixtures|docs?|examples?)\//i.test(r) || /\.(test|spec)\./i.test(r)
      add(isTest ? 'CHECK' : 'HIGH', 'REPO-02', `Looks like a secret in a file: ${kind}`, `${r}:${line}`,
          'Value not shown. If real, treat it as leaked and replace it.')
    })
  }
  if (isGit) {
    const gi = fs.existsSync(path.join(ROOT, '.gitignore')) ? read(path.join(ROOT, '.gitignore')) : ''
    if (!/(^|\n)\s*\/?\.env(\*|\.local|\.\*)?\s*($|\n)/.test(gi) && !/\.env/.test(gi))
      add('CHECK', 'REPO-03', '.gitignore does not mention .env files', '.gitignore', 'Add .env* (but keep a .env.sample with empty values).')
  }
}

// ------------------------------------------------ 2. secrets in git history
async function historyScan() {
  if (!isGit) { notes.push('History scan skipped: not a git repository.'); return }
  const shallow = (git('rev-parse', '--is-shallow-repository') || '').trim() === 'true'
  if (shallow) notes.push('This clone is SHALLOW (only part of the history). The history scan only covers what is here. For a full check, clone again with full history (git clone without --depth).')
  // env files that were ever added
  const envEver = git('log', '--all', '--diff-filter=A', '--name-only', '--pretty=format:%h') || ''
  let cur = ''; const envHits = new Map()
  for (const l of envEver.split('\n')) {
    if (!l) continue
    if (/^[0-9a-f]{7,}$/.test(l)) { cur = l; continue }
    if (ENV_FILE.test(l) && !ENV_TEMPLATE.test(l) && !envHits.has(l)) envHits.set(l, cur)
  }
  for (const [f, c] of envHits) add('HIGH', 'REPO-04', 'Env file was committed at some point in git history', `${f} (commit ${c})`, 'Anything that was in it must be treated as leaked, even if the file was deleted later. Rotate those values.')
  // added lines in all commits, streamed
  await new Promise((resolve) => {
    const p = spawn('git', ['-C', ROOT, 'log', '--all', '-p', '--no-color', '--no-ext-diff', '--pretty=format:@@COMMIT %h', '-U0'], { stdio: ['ignore', 'pipe', 'ignore'] })
    let buf = '', commit = '', file = ''; const seen = new Set()
    const handle = (line) => {
      if (line.startsWith('@@COMMIT ')) { commit = line.slice(9); return }
      if (line.startsWith('+++ b/')) { file = line.slice(6); return }
      if (!line.startsWith('+') || line.startsWith('+++')) return
      if (/(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(file) || ENV_TEMPLATE.test(file)) return
      if (line.length > 2000) return
      scanText(line.slice(1), file, (kind) => {
        const k = kind + '|' + file; if (seen.has(k)) return; seen.add(k)
        add('HIGH', 'REPO-05', `Looks like a secret in git history: ${kind}`, `${file} (commit ${commit})`, 'Value not shown. Deleting the file now does not remove it from history. Rotate the secret.')
      })
    }
    p.stdout.on('data', (d) => { buf += d.toString('utf8'); let i; while ((i = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1) } })
    p.on('close', () => { if (buf) handle(buf); resolve() })
    p.on('error', resolve)
  })
}


// ------------------------------------------------ 3. what this project must keep true
// Comments are blanked (not removed) so line numbers stay right.
const blank = (m) => m.replace(/[^\n]/g, ' ')
const code = (f) => text(f).replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[\s;{}])\/\/.*$/gm, blank)
const isTestFile = (r) => /\.(test|spec)\.[a-z]+$/i.test(r) || /(^|\/)(test|tests|__tests__)\//i.test(r) || r === 'scripts/lib/fixture.mjs'
const appFiles = files.filter((f) => !/^security\//.test(rel(f)) && !isTestFile(rel(f)))
const hit = (s, re) => { const m = re.exec(s); return m ? lineOf(s, m.index) : 0 }

// ---- published data and the leak check's private context must never be in git
{
  const PRIVATE_OUTPUT = /^(site\/data\.json|\.tmp\/.*|.*leak-ctx.*\.json)$/
  if (isGit) {
    for (const r of (git('ls-files') || '').split('\n')) if (PRIVATE_OUTPUT.test(r))
      add('HIGH', 'DATA-01', 'Build output or private leak-check context is committed', r, 'site/data.json is built by the Action and .tmp holds private repo names. Neither belongs in git.')
    const ever = (git('log', '--all', '--diff-filter=A', '--name-only', '--pretty=format:') || '').split('\n')
    for (const r of new Set(ever.filter((x) => PRIVATE_OUTPUT.test(x))))
      add('HIGH', 'DATA-01', 'Build output or private leak-check context was committed at some point in history', r, 'Read what it held. Deleting the file does not remove it from history.')
    const gi = read(path.join(ROOT, '.gitignore'))
    for (const want of ['site/data.json', '.tmp/']) if (!gi.split('\n').some((l) => l.trim() === want))
      add('CHECK', 'DATA-02', `.gitignore no longer lists ${want}`, '.gitignore')
  }
}

// ---- browser code (everything under site/ is published to the world)
for (const f of appFiles) {
  const r = rel(f); if (!/^site\/.*\.(m?js|html|css|json)$/.test(r) || /(^|\/)data(\.sample)?\.json$/.test(r)) continue
  const s = /\.json$/.test(r) ? text(f) : code(f)
  let n = hit(s, /\.(inner|outer)HTML\s*\+?=|insertAdjacentHTML|document\.write|createContextualFragment|\beval\s*\(|new\s+Function\s*\(/)
  if (n) add('HIGH', 'WEB-01', 'Page turns text into HTML or code', `${r}:${n}`, 'Commit messages and titles end up on this page. Keep using textContent.')
  n = hit(s, /\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis|libsql):\/\/|\b(DATABASE_URL|GH_TOKEN|GH_FETCH_TOKEN|STAR_SALT|SITE_NAMES|VENTURE_MAP)\b|api\.github\.com|authorization['"]?\s*:/i)
  if (n) add('HIGH', 'WEB-02', 'Browser code refers to a database address, a token or the private GitHub data', `${r}:${n}`, 'The page should only load data.json. Anything in site/ is visible to every visitor.')
  n = hit(s, /<(script|link|iframe|img)\b[^>]*\b(src|href)\s*=\s*['"]?(https?:)?\/\//i)
  if (n) add('CHECK', 'WEB-03', 'Page loads something from another site', `${r}:${n}`)
}

// ---- the build scripts hold the token and see private repo names
for (const f of appFiles) {
  const r = rel(f); if (!isCode(f) || /^site\//.test(r)) continue
  const s = code(f)
  for (const m of s.matchAll(/\b(https?|wss?):\/\/([A-Za-z0-9.-]+|\$\{)/g)) {
    if (!['api.github.com', '127.0.0.1', 'localhost', 'x'].includes(m[2]))
      add('HIGH', 'TOK-01', 'Code refers to a network address other than the GitHub API', `${r}:${lineOf(s, m.index)}`, 'These scripts run with the token and private data. Confirm nothing is sent there.')
  }
  for (const m of s.matchAll(/console\.\w+\(.*$/gm)) {
    if (/::add-mask::/.test(m[0])) continue // hides the value in the log
    if (/\$\{[^}]*(token|salt|process\.env|\.name\b(?!\.length)|\.title|\.headline|privateNames(?!\.length))|[(,]\s*(token|salt|raw|ctx|config|process\.env|privateNames)\b(?!\.length)/i.test(m[0]))
      add('HIGH', 'TOK-02', 'Log line may print a secret or private repo data', `${r}:${lineOf(s, m.index)}`, 'Action logs of a public repository are public.')
  }
}

// ---- no server: the only one allowed is the local preview, scripts/serve.mjs
{
  const PREVIEW = 'scripts/serve.mjs'
  const WRITES = /\b(writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|unlink|unlinkSync|rm|rmSync)\b|\bINSERT\s+INTO\b|\bDELETE\s+FROM\b|\.(insert|update|upsert|delete)\s*\(/i
  for (const f of appFiles) {
    const r = rel(f); if (!isCode(f) || /^site\//.test(r)) continue
    const s = code(f)
    const listens = hit(s, /\bcreateServer\s*\(|\.listen\s*\(|\bBun\.serve\b|\bDeno\.serve\b/)
    const routeFile = /^(src\/)?(api|pages\/api|netlify\/functions|supabase\/functions|functions)\/|(^|\/)route\.[jt]s$/.test(r)
    if (r === PREVIEW) {
      if (WRITES.test(s)) add('HIGH', 'SRV-02', 'The local preview server now writes or deletes', r, 'It is meant to be read only.')
      if (listens && !/\.listen\s*\([^)]*['"](127\.0\.0\.1|localhost|::1)['"]/.test(s)) add('HIGH', 'SRV-02', 'The local preview server is not limited to this computer', `${r}:${listens}`, "Pass '127.0.0.1' to listen().")
    } else if (listens || routeFile) {
      add(WRITES.test(s) ? 'HIGH' : 'CHECK', 'SRV-01', WRITES.test(s) ? 'New server or route that writes data' : 'New server or route', r,
          'This project is a static page with no routes. This check knows nothing about who may call it.')
    }
  }
}

// ---- no database: say so if one appears
{
  for (const f of appFiles) if (/\.sql$/i.test(rel(f))) add('CHECK', 'DB-01', 'SQL file in a project with no database', rel(f), 'This kit has no database check. Nothing here looks at who can read or write the tables.')
  const pj = read(path.join(ROOT, 'package.json'))
  const m = /"(pg|postgres|@neondatabase\/[^"]+|@supabase\/[^"]+|mysql2?|mongodb|better-sqlite3|sqlite3|prisma|drizzle-orm)"\s*:/.exec(pj)
  if (m) add('CHECK', 'DB-01', `Database package added: ${m[1]}`, 'package.json', 'This kit has no database check.')
}

// ----------------------------------------------------------------- 4. code patterns
{
  const PATS = [
    ['PAT-02', 'HIGH', 'eval() or new Function()', /\beval\s*\(|new\s+Function\s*\(/],
    ['PAT-03', 'CHECK', 'Shell command run from code (check no outside text reaches it)', /['\"](node:)?child_process['\"]/],
    ['PAT-08', 'CHECK', 'Password or secret logged', /console\.(log|info|debug|warn|error)\([^)]*\$\{[^}]*(password|secret|api_?key|token|salt)/i],
    ['PAT-09', 'CHECK', 'TLS verification turned off', /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/],
  ]
  for (const f of appFiles) {
    if (!isCode(f)) continue
    const s = code(f)
    for (const [id, sev, title, re] of PATS) {
      const g = new RegExp(re.source, re.flags.includes('i') ? 'gi' : 'g'); let m; let n = 0
      while ((m = g.exec(s)) && n < 3) { add(sev, id, title, `${rel(f)}:${lineOf(s, m.index)}`); n++ }
    }
  }
}

// ---------------------------------------------------------- 5. CI workflows
{
  const wf = files.filter((f) => /^\.github\/workflows\/.*\.ya?ml$/.test(rel(f)))
  for (const f of wf) {
    const r = rel(f)
    const s = text(f).replace(/^\s*#.*$/gm, blank)
    const usesSecrets = /\$\{\{[^}]*secrets\./.test(s)
    const sensitive = usesSecrets || /:\s*write\b/.test(s)
    if (/pull_request_target/.test(s)) add('HIGH', 'CI-01', 'Workflow uses pull_request_target', r, 'It runs with secrets on code from forks. Unsafe unless it never checks out or runs PR code.')
    const inj = /run:\s*[|>]?[^\n]*\$\{\{\s*github\.(event\.(issue|pull_request|comment|review|head_commit)[^}]*|head_ref)\s*\}\}/g; let m
    while ((m = inj.exec(s))) add('HIGH', 'CI-02', 'Workflow puts untrusted text (title, branch, comment) straight into a shell command', `${r}:${lineOf(s, m.index)}`, 'Move it into an env: variable first.')
    if (!/^\s*permissions:/m.test(s)) add('INFO', 'CI-03', 'Workflow sets no permissions: block (token gets the repo default)', r)
    for (const u of s.matchAll(/uses:\s*([^\s@]+)@([^\s#]+)/g)) {
      if (/^[0-9a-f]{40}$/.test(u[2])) continue
      add(sensitive ? 'CHECK' : 'INFO', 'CI-04', `Action not pinned to a commit: ${u[1]}@${u[2]}`, `${r}:${lineOf(s, u.index)}`)
    }
    if (/echo\s+.*\$\{\{\s*secrets\./.test(s)) add('HIGH', 'CI-05', 'Workflow echoes a secret', r)
    if (!usesSecrets) continue
    let n = hit(s, /^\s*(pull_request|issue_comment|issues|workflow_run|discussion|discussion_comment)\s*:|^on:.*\b(pull_request|issue_comment|issues|workflow_run)\b/m)
    if (n) add('HIGH', 'CI-06', 'A workflow that holds secrets can be started by outside activity', `${r}:${n}`)
    // secrets belong on the one step that needs them (env indented deeper than a job's own keys)
    const lines = s.split('\n')
    lines.forEach((line, i) => {
      const e = /^( {0,4})env:\s*(.*)$/.exec(line); if (!e) return
      let block = e[2]
      for (let j = i + 1; j < lines.length && (!lines[j].trim() || lines[j].search(/\S/) > e[1].length); j++) block += '\n' + lines[j]
      if (/secrets\./.test(block)) add('HIGH', 'CI-07', 'Secrets are given to a whole job or workflow instead of one step', `${r}:${i + 1}`, 'Every step, including third-party actions, can then read them.')
    })
    n = hit(s, /\bset\s+-[a-z]*x|\bprintenv\b|\benv\s*\||\bcat\s+[^\n]*(\.tmp|leak-ctx)/)
    if (n) add('HIGH', 'CI-08', 'Workflow can print secrets or the private context into a public log', `${r}:${n}`)
    if (/actions\/checkout@/.test(s) && !/persist-credentials:\s*false/.test(s)) add('CHECK', 'CI-09', 'Checkout keeps its credentials for later steps', r, 'Set persist-credentials: false.')
    n = hit(s, /\bnpm\s+(ci|install|i)\b|\b(pnpm|yarn)\s+(install|add)\b|\bnpx\s/)
    if (n) add('CHECK', 'CI-10', 'Packages are installed in a workflow that holds secrets', `${r}:${n}`, 'Install code can read the job it runs in.')
  }

  // publishing: only the page goes out, and only after the leak check
  for (const f of wf) {
    const r = rel(f), s = text(f).replace(/^\s*#.*$/gm, blank)
    for (const u of s.matchAll(/uses:\s*actions\/upload(-pages)?-artifact@/g)) {
      const rest = s.slice(u.index), end = rest.search(/\n\s*- (name|uses|id|run):|\n {2}\S/)
      const step = end < 0 ? rest : rest.slice(0, end)
      const p = /^\s*path:\s*(.*)$/m.exec(step)
      const v = p ? p[1].trim().replace(/^['"]|['"]$/g, '') : ''
      if (!['site', 'site/', 'site/data.json'].includes(v))
        add('HIGH', 'PUB-01', 'Workflow uploads something other than the page or its data file', `${r}:${lineOf(s, u.index)}`, 'Artifacts of a public repository can be downloaded by other people. .tmp holds private repo names.')
    }
    const build = s.search(/build-data\.mjs|run:\s*npm run build:data/)
    const out = s.search(/actions\/upload(-pages)?-artifact@|actions\/deploy-pages@/)
    if (build >= 0 && out >= 0) {
      const gate = s.slice(build, out)
      const g = /(leak-check\.mjs|npm run leak-check)[^\n]*/.exec(gate)
      if (!g || /\|\|/.test(g[0]) || /continue-on-error:\s*true|if:\s*always\(\)/.test(s))
        add('HIGH', 'PUB-02', 'Data can be published without passing the leak check', r, 'Keep the leak-check step between the build and the upload, and let it fail the run.')
    }
  }
  if (!files.some((f) => rel(f) === 'scripts/lib/leak.mjs')) add('HIGH', 'PUB-02', 'The leak check file is missing', 'scripts/lib/leak.mjs')
}

// ----------------------------------------------------------- 8. dependencies
function audit() {
  if (flag('--no-audit')) { notes.push('npm audit skipped (--no-audit).'); return }
  const pj = path.join(ROOT, 'package.json')
  if (!fs.existsSync(pj)) { notes.push('No package.json: dependency check not run (this script only runs npm audit).'); return }
  let pkg; try { pkg = JSON.parse(read(pj)) } catch { notes.push('package.json could not be read: dependency check not run.'); return }
  for (const k of ['preinstall', 'install', 'postinstall', 'prepare']) if (pkg.scripts?.[k]) add('CHECK', 'DEP-02', `package.json runs a script on install: ${k}`, 'package.json')
  if (!Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies }).length) { add('INFO', 'DEP-00', 'No third-party packages, so there is nothing for npm audit to check', 'package.json'); return }
  if (!['package-lock.json', 'npm-shrinkwrap.json'].some((n) => fs.existsSync(path.join(ROOT, n)))) {
    add('CHECK', 'DEP-03', 'Packages were added without a package-lock.json', 'package.json', 'Versions are not pinned and npm audit cannot run.'); return
  }
  let out
  try { out = execFileSync('npm', ['audit', '--omit=dev', '--json', '--package-lock-only'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 27, stdio: ['ignore', 'pipe', 'ignore'] }) }
  catch (e) { out = e.stdout ? String(e.stdout) : '' }
  let j; try { j = JSON.parse(out) } catch { notes.push('npm audit gave no readable result (no network access, or npm too old). Run `npm audit --omit=dev` yourself.'); return }
  if (j.error) { notes.push('npm audit failed: ' + (j.error.summary || j.error.code || 'unknown')); return }
  const v = j.metadata?.vulnerabilities || {}
  const sumLine = `critical ${v.critical || 0}, high ${v.high || 0}, moderate ${v.moderate || 0}, low ${v.low || 0}`
  for (const [name, info] of Object.entries(j.vulnerabilities || {})) {
    if (!['critical', 'high'].includes(info.severity)) continue
    const fix = info.fixAvailable === true ? 'fix available without breaking changes' : info.fixAvailable ? `fix is a breaking change (${info.fixAvailable.name}@${info.fixAvailable.version})` : 'no fix available'
    add(info.severity === 'critical' ? 'HIGH' : 'CHECK', 'DEP-01', `Dependency with ${info.severity} advisories: ${name}`, `${info.range || ''}`.trim() || name,
        `${fix}. Read them before upgrading blindly.`)
  }
  add('INFO', 'DEP-00', `npm audit (production dependencies): ${sumLine}`, 'package-lock.json')
}

// ------------------------------------------------------------------- run it
await historyScan()
audit()

// ------------------------------------------------------------------- report
const order = { HIGH: 0, CHECK: 1, INFO: 2 }
findings.sort((a, b) => order[a.sev] - order[b.sev] || a.id.localeCompare(b.id) || a.where.localeCompare(b.where))
const n = (s) => findings.filter((x) => x.sev === s).length
const byId = new Map()
for (const f of findings) { const k = f.id + ' ' + f.title.replace(/:.*$/, ''); const e = byId.get(k) || { sev: f.sev, count: 0 }; e.count++; if (order[f.sev] < order[e.sev]) e.sev = f.sev; byId.set(k, e) }

const L = []
L.push(`# Repo security check: ${path.basename(ROOT)}`)
L.push(`Run ${new Date().toISOString().slice(0, 10)}. ${files.length} files looked at${isGit ? '' : ' (not a git repository)'}. Read only; no secret values are printed.`, '')
L.push('## Summary', '')
L.push(n('HIGH') === 0 ? '**No HIGH findings.** That does not mean the project is safe. See "What this cannot detect" at the bottom.' : `**${n('HIGH')} HIGH finding(s).** Start with the HIGH section.`)
L.push(`HIGH ${n('HIGH')} | CHECK ${n('CHECK')} | INFO ${n('INFO')}`, '')
for (const [k, e] of [...byId].sort((a, b) => order[a[1].sev] - order[b[1].sev])) if (e.sev !== 'INFO') L.push(`- ${e.sev}: ${k} (${e.count})`)
L.push('')
const MAX_PER_ID = 15
for (const sev of ['HIGH', 'CHECK']) {
  const items = findings.filter((f) => f.sev === sev)
  L.push(`## ${sev}${sev === 'HIGH' ? ' (fix soon)' : ' (needs a human look)'}`, '')
  if (!items.length) { L.push('None.', ''); continue }
  const shown = new Map()
  for (const f of items) {
    const c = (shown.get(f.id) || 0) + 1; shown.set(f.id, c)
    if (c > MAX_PER_ID) { if (c === MAX_PER_ID + 1) L.push(`- ...more ${f.id} findings not shown (${items.filter((x) => x.id === f.id).length} total)`); continue }
    L.push(`- **${f.id}** ${f.title}`, `  - where: \`${f.where}\``)
    if (f.note) L.push(`  - ${f.note}`)
  }
  L.push('')
}
const infos = findings.filter((f) => f.sev === 'INFO')
if (infos.length) {
  L.push('## INFO', '')
  const cnt = new Map(); for (const f of infos) cnt.set(f.id + ' ' + f.title.replace(/:.*$/, ''), (cnt.get(f.id + ' ' + f.title.replace(/:.*$/, '')) || 0) + 1)
  for (const [k, c] of cnt) L.push(`- ${k} (${c})`)
  L.push('')
}
if (notes.length) { L.push('## Could not check', '', ...notes.map((x) => `- ${x}`), '') }
L.push('## What this cannot detect', '',
  '- It matches text patterns. It will miss secrets in unusual formats and can be fooled by code written another way.',
  '- GitHub settings: who has access, branch rules, what the fetch token can actually do, Pages settings, who can see past runs.',
  '- What is in the published data.json. The leak check in the Update workflow does that, on the real data.',
  '- Logic mistakes in how scripts/ decides what is public.',
  '- Whether a leaked key is still valid. If a secret was ever in git, treat it as leaked.',
  '- Databases and server routes: this project has none, so there are no checks for them.')
const report = L.join('\n') + '\n'
process.stdout.write(report)
if (OUT) fs.writeFileSync(OUT, report)
process.exit(n('HIGH') ? 1 : 0)
