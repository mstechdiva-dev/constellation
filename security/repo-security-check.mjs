#!/usr/bin/env node
// REPO SECURITY CHECK (reusable)
//
// Read only. No dependencies. Needs Node 18 or newer (and git, plus npm if you
// want the vulnerability check).
//
//   node repo-security-check.mjs [path-to-repo] [options]
//
//   --url https://example.com   also look at the live site's response headers (one GET request)
//   --no-history                skip the git history secret scan
//   --no-audit                  skip `npm audit` (it needs network access)
//   --out report.md             also write the report to a file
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
const optValues = new Set(['--url', '--out'])
const positional = args.filter((a, i) => !a.startsWith('--') && !optValues.has(args[i - 1]))
const ROOT = path.resolve(positional[0] || '.')
const LIVE_URL = opt('--url')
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
const CODE_EXT = /\.(m?[jt]sx?|cjs|py|rb|go|php|sql|ya?ml|json|toml|sh|env|md|html)$/i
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
  ['Database URL with password', /\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis):\/\/[^\s:@/'"]+:[^\s@/'"]{3,}@[^\s'"]+/],
]
// Supabase / generic JWTs: decode the payload to see if it is a service-role key.
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g
const GENERIC_ASSIGN = /\b([A-Za-z0-9_]*(secret|api_?key|apikey|passwd|password|private_?key|access_?token|auth_?token)[A-Za-z0-9_]*)\s*[:=]\s*['"`]([^'"`\s]{16,})['"`]/gi
const PLACEHOLDER = /(your[_-]|example|placeholder|changeme|xxxx|<[^>]+>|\.\.\.|process\.env|\$\{|test|dummy|sample|todo|redacted|insert)/i

function jwtRole(tok) {
  try { return JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString('utf8')).role || null } catch { return null }
}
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
  while ((m = JWT_RE.exec(src))) {
    const role = jwtRole(m[0])
    if (role === 'service_role') onHit('Supabase service-role key (bypasses all row security)', lineOf(src, m.index))
    else if (role === 'anon') { /* the anon key is public by design */ }
    else if (role) onHit(`JWT with role "${role}"`, lineOf(src, m.index))
  }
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


// ---- local import resolver (shared by the route and client checks)
const resolveImport = (from, spec) => {
  let base
  if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec)
  else if (/^[@~]\//.test(spec)) base = path.join(ROOT, fs.existsSync(path.join(ROOT, 'src')) && !fs.existsSync(path.join(ROOT, spec.slice(2).split('/')[0])) ? 'src' : '', spec.slice(2))
  else return null
  for (const c of ['', '.js', '.jsx', '.ts', '.tsx', '.mjs', '/index.js', '/index.ts', '/index.tsx', '/index.jsx']) { try { if (fs.statSync(base + c).isFile()) return base + c } catch {} }
  return null
}
const importsOf = (f) => { const out = []; const re = /(?:import[^'"]*from\s*|import\s*|require\(\s*|import\(\s*)['"]([^'"]+)['"]/g; let m; const s = text(f); while ((m = re.exec(s))) { const t = resolveImport(f, m[1]); if (t) out.push(t) } return out }


// ---- middleware: which paths does it guard? (lower-confidence signal, shown at a lower level, never hidden)
const mwFiles = files.filter((f) => /^(src\/)?middleware\.[mc]?[jt]s$/.test(rel(f)))
const mwSrc = mwFiles.map((f) => text(f)).join('\n')
const mwHasAuth = mwSrc && /(redirect|NextResponse\.(redirect|rewrite)|401|403|getToken|getUser|getSession|auth\(|jwt|cookie|authorization|clerk|next-auth|supabase)/i.test(mwSrc)
const mwPrefixes = []
if (mwHasAuth) {
  for (const m of mwSrc.matchAll(/['"`](\/[A-Za-z0-9_\-\/]*?)(?:\/?:[a-z]+[*+?]?|\(\.\*\)|\*)?['"`]/g)) mwPrefixes.push(m[1].replace(/\/$/, ''))
}
const mwCovers = (routeFile) => {
  if (!mwHasAuth) return false
  const url = '/' + rel(routeFile).replace(/^(src\/)?pages\//, '').replace(/^(src\/)?app\//, '').replace(/\/route\.[jt]sx?$/, '').replace(/\.[jt]sx?$/, '').replace(/\/index$/, '')
  if (/(matcher)/.test(mwSrc) && /\/api\/\(\?!|\(\?!api/.test(mwSrc)) return false   // matcher excludes /api
  return mwPrefixes.some((pre) => pre && pre !== '/' && (url === pre || url.startsWith(pre + '/')))
}

// ---------------------------------------------------- 3. routes / API surface
const ROUTE_FILE = (r) =>
  /^(src\/)?pages\/api\//.test(r) || /^(src\/)?app\/.*\/route\.[jt]sx?$/.test(r) || /^api\/[^/]+.*\.[jt]sx?$/.test(r) ||
  /^(src\/)?(routes|server\/routes|server\/api)\/.*\.[jt]sx?$/.test(r) || /^netlify\/functions\//.test(r) || /^supabase\/functions\/.*\.[jt]sx?$/.test(r)
const routes = files.filter((f) => isCode(f) && ROUTE_FILE(rel(f)))

// fix: only reading an incoming auth header counts; an outgoing Authorization / x-api-key header is not a sign-in check
const AUTH_RE = /(authenticate\w*|getUser\s*\(|getSession\s*\(|auth\(\)|requireAuth|withAuth|isAuthorized\w*|verifyToken|jwt\.verify|jwtVerify|CRON_SECRET|timingSafeEqual|req(uest)?\.headers\.authorization|headers(\(\))?\.get\(\s*['"](authorization|x-api-key)|headers\[\s*['"](authorization|x-api-key)['"]\s*\](?!\s*=[^=])|\{[^}]*\bauthorization\b[^}]*\}\s*=\s*req(uest)?\.headers|constructEvent|svix|webhook\.verify|verifySignature|getToken\s*\(|currentUser|clerk|next-auth|getServerSession|supabase\.auth|auth\.getUser|checkAdmin|isAdmin|role\s*===?\s*['"]admin)/i
const SERVICE_KEY_RE = /(SERVICE_ROLE|service_role|createPortalAdmin|supabaseAdmin|serviceClient|SUPABASE_SERVICE)/
const AI_RE = /(anthropic|api\.openai\.com|openai\.|@anthropic-ai|messages\.create|chat\.completions|generateContent)/i
const EMAIL_RE = /(resend|sendgrid|nodemailer|sendMail|emails\.send|postmark|mailgun|ses\.send)/i
// fix: raw SQL writes (sql`DELETE FROM ...`) count the same as query-builder calls
const DESTRUCTIVE_RE = /(\.delete\s*\(|\.truncate|\bDELETE\s+FROM\b|\bDROP\s+TABLE|\bTRUNCATE\b|rmSync|unlink)/i
const WRITE_RE = /(\.insert\s*\(|\.update\s*\(|\.upsert\s*\(|\.delete\s*\(|\.rpc\s*\(|\b[Ii][Nn][Ss][Ee][Rr][Tt]\s+[Ii][Nn][Tt][Oo]\b|\b[Dd][Ee][Ll][Ee][Tt][Ee]\s+[Ff][Rr][Oo][Mm]\b|\b(UPDATE|update)\s+[^\s;'"`]+\s+(SET|set)\b)/
const SENSITIVE_PATH = /(admin|backfill|cron|internal|migrate|seed|debug|reset|purge|cleanup|refresh|sync|import)/i
const LOGIN_PATH = /(sign-?in|sign-?up|log-?in|register|otp|magic|verify|reset|password|passphrase|passcode|access-?code|unlock|auth|subscribe|contact|lead|newsletter|invite|send)/i
const RATE_RE = /(rate-?limit|ratelimit|rateLimit|rateslot|reserveRate|spend-?guard|limiter|upstash|throttle|checkRate|too many requests|429|per.?ip|daily.?cap|dailyLimit|usageLimit|slowDown)/i
const MAXDUR_RE = /maxDuration\s*[:=]\s*(\d+)/
const VERCEL_JSON = fs.existsSync(path.join(ROOT, 'vercel.json')) ? read(path.join(ROOT, 'vercel.json')) : ''

let publicWithAI = 0
for (const f of routes) {
  const r = rel(f), src = text(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')  // comments don't count
  const viaHelper = importsOf(f).some((t) => !ROUTE_FILE(rel(t)) && AUTH_RE.test(text(t)))
  const hasAuth = AUTH_RE.test(src) || viaHelper
  const usesSvc = SERVICE_KEY_RE.test(src) || /from\s+['"][^'"]*(admin|service)[^'"]*['"]/i.test(src)
  const usesAI = AI_RE.test(src), sendsMail = EMAIL_RE.test(src)
  const destructive = DESTRUCTIVE_RE.test(src), writes = WRITE_RE.test(src)
  const risky = usesSvc || usesAI || sendsMail || destructive

  if (!hasAuth && mwCovers(f)) {
    add('CHECK', 'ROUTE-01', 'Route has no auth in its file, but middleware appears to guard its path (verify)', r,
        'Middleware matching is easy to get wrong (a missing path, a method, a trailing slash). Test it: call this route signed out and confirm it is refused.')
  } else if (!hasAuth) {
    const changes = writes || destructive
    if (!destructive && RATE_RE.test(src) && !SENSITIVE_PATH.test(r) && !usesAI && !sendsMail)
      add('CHECK', 'ROUTE-01', 'Public route with a rate limit, writes with the service/admin key and has no sign-in check', r, 'Fine if public on purpose (tracking, forms). Confirm what it can write and that the limit works.')
    else if (destructive || (usesSvc && changes) || (risky && SENSITIVE_PATH.test(r) && (usesSvc || usesAI || sendsMail)))
      add('HIGH', 'ROUTE-01', 'Route has no sign-in or secret check but can change data or use powerful access', r,
          'Uses ' + [usesSvc && 'the service/admin database key', destructive && 'delete/truncate', usesAI && 'an AI API', sendsMail && 'email sending'].filter(Boolean).join(', ') + '. Anyone who finds the URL can call it.')
    else if (usesAI || sendsMail)
      add('HIGH', 'ROUTE-01', 'Route has no sign-in or secret check but costs money or sends email', r,
          'Uses ' + [usesAI && 'an AI API', sendsMail && 'email sending'].filter(Boolean).join(', ') + '. Check whether it is limited some other way.')
    else if (usesSvc)
      add('CHECK', 'ROUTE-01', 'Public route reads with the service/admin database key (skips row security)', r, 'Fine if it returns only public data; make sure it never returns whole rows of private data.')
    else if (SENSITIVE_PATH.test(r) || writes)
      add('CHECK', 'ROUTE-01', 'Route changes data or has an admin-sounding name but no sign-in check', r, 'No auth indicator found in the file or the local files it imports. It may check elsewhere (middleware).')
    else add('INFO', 'ROUTE-01', 'Public route with no auth check (reads only?)', r)
  }
  // fail-open secret checks
  {
    // Only a COMPARISON of the incoming header counts (not an outgoing "Authorization: Bearer ${KEY}" header).
    const cmp = /(!==?|===?)\s*`Bearer\s*\$\{\s*process\.env\.([A-Z0-9_]+)\s*\}`|`Bearer\s*\$\{\s*process\.env\.([A-Z0-9_]+)\s*\}`\s*(!==?|===?)/.exec(src)
    if (cmp) {
      const v = cmp[2] || cmp[3]
      if (!new RegExp('!\\s*process\\.env\\.' + v + '\\b').test(src))
        add('HIGH', 'ROUTE-02', `Secret compared as "Bearer \${process.env.${v}}" with no check that it is set`, r, 'If the variable is missing on an environment (preview deploys, a typo), the header "Bearer undefined" gets in.')
    }
  }
  if (/if\s*\(\s*!\s*\w*secret\w*\s*\)\s*return\s+true/i.test(src))
    add('HIGH', 'ROUTE-02', 'Auth helper allows everything when the secret is not set (fails open)', r, 'Should refuse when the secret is missing.')
  // guards that stay open when their secret is unset, and plain (non constant-time) secret comparisons
  {
    const vars = new Map()
    for (const m of src.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*process\.env\.([A-Z0-9_]+)/g)) vars.set(m[1], m[2])
    const secretName = /(SECRET|TOKEN|PASSPHRASE|PASSWORD|PASSCODE|KEY|CODE|SIGNING)/
    const reported = new Set()
    const unguarded = (name, via) => {
      if (reported.has(name) || !secretName.test(name)) return
      const guard = new RegExp('!\\s*process\\.env\\.' + name + '\\b|process\\.env\\.' + name + '\\s*(\\|\\||\\?\\?)\\s*[\'"`]{2}')
      const varGuard = via ? new RegExp('(!\\s*' + via + '\\b|\\b' + via + '\\s*(===|!==)\\s*(undefined|null|\'\'))') : null
      if (guard.test(src) || (varGuard && varGuard.test(src)) || /!\s*(\w+)\s*\|\|\s*\1\s*(!==?|===?)/.test(src)) return
      reported.add(name)
      add('HIGH', 'ROUTE-02', `Secret check does not refuse when ${name} is unset`, r, 'If the variable is missing on an environment (preview deploys, a typo), a missing header can equal an undefined secret and get in. Refuse the request when the secret is not set.')
    }
    for (const m of src.matchAll(/(!==?|===?)\s*process\.env\.([A-Z0-9_]+)|process\.env\.([A-Z0-9_]+)\s*(!==?|===?)/g)) {
      const name = m[2] || m[3]
      const ctx = src.slice(Math.max(0, m.index - 140), m.index + 140)
      if (/(headers|query|body|searchParams|authorization|passphrase|password|passcode|token|secret|cookie)/i.test(ctx) && !/(NODE_ENV|VERCEL_ENV|NEXT_PUBLIC)/.test(name)) unguarded(name, null)
    }
    for (const [v, name] of vars) if (new RegExp('(!==?|===?)\\s*' + v + '\\b|\\b' + v + '\\s*(!==?|===?)').test(src)) unguarded(name, v)
    // guard that is only enforced when the secret exists:  if (SECRET && header !== SECRET) return 401
    if (/if\s*\(\s*(process\.env\.[A-Z0-9_]*(SECRET|TOKEN|KEY)[A-Z0-9_]*|\w*(secret|token)\w*)\s*&&[^)]*(!==?)/i.test(src))
      add('HIGH', 'ROUTE-02', 'Check only runs when the secret is set (open when it is not)', r, 'Written as "if (secret && header !== secret) refuse": with no secret set, everyone gets in.')
    // comparing a submitted passphrase / code / password to a secret with plain ===
    if (/(passphrase|passcode|access_?code|accessCode|password|pass)\w*\s*(!==?|===?)\s*(process\.env|\w*(secret|passphrase|expected)\w*)|(!==?|===?)\s*process\.env\.\w*(PASSPHRASE|PASSCODE|ACCESS|PASSWORD)\w*/i.test(src) && !/timingSafeEqual/.test(src))
      add('HIGH', 'ROUTE-06', 'Passphrase / access code compared with plain === or !== (not constant-time)', r, 'Combine with no attempt limit and it can be guessed. Use crypto.timingSafeEqual on equal-length hashes and limit attempts per IP.')
  }
  // login cookie whose value is the secret itself
  if (/(set-cookie|cookies\(\)\.set|cookies\.set|res\.cookie|cookie\.serialize|serialize\()[\s\S]{0,240}?process\.env\.[A-Z0-9_]*(SECRET|TOKEN|PASSPHRASE|PASSWORD|SESSION|KEY)/i.test(src)
      || /(const|let)\s+(\w+)\s*=\s*process\.env\.[A-Z0-9_]*(SECRET|TOKEN|PASSPHRASE|PASSWORD|SESSION)[A-Z0-9_]*[\s\S]{0,600}?(set-cookie|cookies?\.set|res\.cookie)[^\n]*\b\2\b/i.test(src))
    add('HIGH', 'COOKIE-01', 'Login cookie appears to carry the secret itself', r, 'Anyone who sees the cookie once (logs, a shared screen) has the secret forever. Store a random session id or a signed, expiring value instead.')
  if (/set-cookie/i.test(src) && !/httponly/i.test(src)) add('CHECK', 'COOKIE-02', 'Cookie set without HttpOnly in this file', r, 'Add HttpOnly, Secure and SameSite for login cookies.')
  // rate limits
  const loginish = /(sign-?in|log-?in|passphrase|passcode|access-?code|unlock|otp|verify|password|auth)/i.test(r)
  const verified = !loginish && (/(constructEvent|svix|verifySignature|CRON_SECRET|isAuthorizedCron)/.test(src) || /\/(cron|webhooks?)\//.test(r))
  const needsLimit = (LOGIN_PATH.test(r) || usesAI || sendsMail) && !hasAuthStrict(src) && !verified
  const rateViaHelper = importsOf(f).some((t) => !ROUTE_FILE(rel(t)) && RATE_RE.test(text(t)))
  if (needsLimit && !RATE_RE.test(src) && !rateViaHelper) {
    const sev = mwCovers(f) ? 'CHECK' : (usesAI || sendsMail || /(sign-?in|sign-?up|log-?in|otp|magic|reset|password|passphrase|passcode|access-?code|unlock|register)/i.test(r)) ? 'HIGH' : 'CHECK'
    add(sev, 'ROUTE-03', 'Public route that signs people in, sends email or calls AI, with no rate limit in the file', r,
        'Strangers can call it repeatedly: email flooding, junk accounts, or AI spend. A limit may exist in middleware or at the platform; this check can only see the file.')
  }
  // AI route time limit
  if (usesAI) {
    const m = MAXDUR_RE.exec(src)
    const vj = VERCEL_JSON && /maxDuration/.test(VERCEL_JSON)
    if (!m && !vj) add('CHECK', 'ROUTE-04', 'AI route sets no time limit in code', r, 'No maxDuration found. Platform defaults vary by plan; AI calls can run a long time. Time a real run and compare with the limit.')
    else if (m && Number(m[1]) < 120) add('CHECK', 'ROUTE-04', `AI route time limit is ${m[1]}s`, r, 'Long model calls (reports, summaries) can run longer than that. Time a real run; if it comes close, raise the limit.')
  }
  // CORS wildcard on writing routes
  if (/Access-Control-Allow-Origin['"]?\s*[,:]\s*['"]\*['"]/.test(src) && (writes || destructive || /method\s*===?\s*['"](POST|PUT|DELETE)/.test(src)))
    add('CHECK', 'ROUTE-05', 'Route that writes data allows any website to call it (CORS *)', r, 'Fine for public read data; unneeded on write routes.')
}
function hasAuthStrict(src) { return AUTH_RE.test(src) && !/^\s*$/.test(src) && /(getUser|authenticate|getSession|requireAuth|withAuth|getServerSession|currentUser)/i.test(src) }

// ------------------------------------------- 4. service key near browser code
{
  const isClientFile = (r) => (/^(src\/)?pages\//.test(r) && !/^(src\/)?pages\/api\//.test(r)) || /^(src\/)?components\//.test(r) || /^(src\/)?app\//.test(r) && !/route\.[jt]sx?$/.test(r)
  const codeFiles = files.filter((f) => isCode(f))
  const holders = codeFiles.filter((f) => /(SUPABASE_SERVICE_ROLE|SERVICE_ROLE_KEY|service_role)/.test(text(f)) && !ROUTE_FILE(rel(f)) && !/(\.(test|spec)\.|__tests__|\/tests?\/)/.test(rel(f)))
  const rev = new Map()   // file -> files that import it
  for (const f of codeFiles) for (const t of importsOf(f)) { if (!rev.has(t)) rev.set(t, []); rev.get(t).push(f) }
  for (const h of holders) {
    const r = rel(h)
    if (isClientFile(r)) {
      const gssp = /(getServerSideProps|getStaticProps|getInitialProps)/.test(text(h))
      add(gssp ? 'CHECK' : 'HIGH', 'CLIENT-01', 'Browser-side file refers to the service-role key', r,
          gssp ? 'Has getServerSideProps/getStaticProps, so it may only run on the server. Confirm.' : 'The service key skips all row security and must only run on the server.')
      continue
    }
    const seen = new Set([h]), q = [h], clients = []
    while (q.length) { const x = q.shift(); for (const y of rev.get(x) || []) { if (seen.has(y) || ROUTE_FILE(rel(y))) continue; seen.add(y); q.push(y); if (isClientFile(rel(y))) clients.push(rel(y)) } }
    if (clients.length) add('CHECK', 'CLIENT-01', 'Server module that reads the service-role key is imported by browser-side files', r,
      `${clients.length} browser-side file(s) import it, e.g. ${clients.slice(0, 2).join(', ')}. The key itself is not bundled unless its variable name starts with NEXT_PUBLIC_ / VITE_ etc., but keep service-key code in server-only files so a slip cannot ship it.`)
  }
  // public env vars that look like secrets
  const pub = /\b(NEXT_PUBLIC|VITE|REACT_APP|PUBLIC|EXPO_PUBLIC)_[A-Z0-9_]*(SECRET|SERVICE|PRIVATE|PASSWORD|TOKEN)[A-Z0-9_]*\b/g
  const seen = new Set()
  for (const f of files) {
    if (!CODE_EXT.test(f) && !ENV_FILE.test(rel(f))) continue
    const s = text(f); let m; pub.lastIndex = 0
    while ((m = pub.exec(s))) { const k = m[0]; if (seen.has(k)) continue; seen.add(k)
      add(/TOKEN/.test(k) && !/(SECRET|SERVICE|PRIVATE|PASSWORD)/.test(k) ? 'CHECK' : 'HIGH', 'CLIENT-02', `Variable name says it is both public and secret: ${k}`, `${rel(f)}:${lineOf(s, m.index)}`, 'Variables with these prefixes are shipped to every visitor\'s browser. Some tokens (a Mapbox pk. token, a Stripe publishable key) are meant to be public: check which kind it is.') }
  }
}


// ----------------------------------------------- account-wide tokens in hooks and scripts
{
  const TOK = /\b(SUPABASE_ACCESS_TOKEN|NEON_API_KEY|VERCEL_TOKEN|NETLIFY_AUTH_TOKEN|CLOUDFLARE_API_TOKEN|RAILWAY_TOKEN|RENDER_API_KEY|FLY_API_TOKEN|DIGITALOCEAN_ACCESS_TOKEN|GH_TOKEN|GITHUB_TOKEN)\b/
  for (const f of files) {
    const r = rel(f)
    if (!(/^\.claude\//.test(r) || /(^|\/)hooks?\//.test(r) || /\.sh$/.test(r))) continue
    const s = text(f); const m = TOK.exec(s); if (!m) continue
    add('HIGH', 'REPO-06', `Account-wide token (${m[1]}) used in a hook or script`, `${r}:${lineOf(s, m.index)}`,
      'These tokens can manage every project on the account, not just this one. If a hook copies it into session environments, anything running there can use it. Prefer a token limited to one project, or none.')
  }
}

// ----------------------------------------------------------- 5. code patterns
{
  const PATS = [
    ['PAT-01', 'CHECK', 'dangerouslySetInnerHTML (check nothing user-written reaches it)', /dangerouslySetInnerHTML/],
    ['PAT-02', 'HIGH', 'eval() or new Function()', /\beval\s*\(|new\s+Function\s*\(/],
    ['PAT-03', 'CHECK', 'Shell command run from code (check no user input reaches it)', /\b(exec|execSync|spawn|spawnSync)\s*\(\s*[`'"]?[^)]*\$\{|child_process/],
    ['PAT-04', 'CHECK', 'SQL built by string (check it is not built from user input)', /\b(query|execute|raw|sql|unsafe)\s*\(\s*`[^`]*\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b[^`]*\$\{/i],
    ['PAT-05', 'CHECK', 'fetch() of a URL that comes from the request (possible SSRF)', /fetch\s*\(\s*(req\.(query|body)|request\.|searchParams\.get)/],
    ['PAT-06', 'CHECK', 'Redirect to an address taken from the request (open redirect)', /redirect\s*\(\s*(req\.(query|body)\.|searchParams\.get\()/],
    ['PAT-07', 'CHECK', 'Cookie or session without httpOnly/secure flags nearby', /document\.cookie\s*=/],
    ['PAT-08', 'CHECK', 'Password or secret logged', /console\.(log|info|debug)\([^)]*(password|secret|api_?key|service_role|token)/i],
    ['PAT-09', 'CHECK', 'TLS verification turned off', /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/],
  ]
  for (const f of files) {
    if (!isCode(f)) continue
    const r = rel(f); if (/\.min\.m?js$/.test(r) || /(^|\/)(public|vendor|dist)\//.test(r) || /(^|\/)(test|tests|__tests__|scripts|tools)\//.test(r) || /(^|\/)repo-security-check\.mjs$/.test(r) || /\.(test|spec)\./.test(r)) continue
    const s = text(f)
    for (const [id, sev, title, re] of PATS) {
      const g = new RegExp(re.source, re.flags.includes('i') ? 'gi' : 'g'); let m; let n = 0
      while ((m = g.exec(s)) && n < 3) { add(sev, id, title, `${r}:${lineOf(s, m.index)}`); n++ }
    }
  }
}

// ---------------------------------------------------------- 6. CI workflows
{
  const wf = files.filter((f) => /^\.github\/workflows\/.*\.ya?ml$/.test(rel(f)))
  for (const f of wf) {
    const r = rel(f), s = text(f)
    if (/pull_request_target/.test(s)) add('HIGH', 'CI-01', 'Workflow uses pull_request_target', r, 'It runs with secrets on code from forks. Unsafe unless it never checks out or runs PR code.')
    const inj = /run:\s*[|>]?[^\n]*\$\{\{\s*github\.(event\.(issue|pull_request|comment|review|head_commit)[^}]*|head_ref)\s*\}\}/g; let m
    while ((m = inj.exec(s))) add('HIGH', 'CI-02', 'Workflow puts untrusted text (title, branch, comment) straight into a shell command', `${r}:${lineOf(s, m.index)}`, 'Move it into an env: variable first.')
    if (!/^\s*permissions:/m.test(s)) add('INFO', 'CI-03', 'Workflow sets no permissions: block (token gets the repo default)', r)
    const ua = /uses:\s*([^\s@]+)@([^\s#]+)/g
    while ((m = ua.exec(s))) if (!/^[0-9a-f]{40}$/.test(m[2]) && !/^(actions|github)\//.test(m[1])) add('INFO', 'CI-04', `Third-party action not pinned to a commit: ${m[1]}@${m[2]}`, r)
    if (/echo\s+.*\$\{\{\s*secrets\./.test(s)) add('HIGH', 'CI-05', 'Workflow echoes a secret', r)
  }
}

// ----------------------------------------------------------- 7. headers
{
  const cfgFiles = files.filter((f) => /(^|\/)(next\.config\.[mc]?js|vercel\.json|netlify\.toml|_headers|middleware\.[jt]s|nuxt\.config\.[jt]s|server\.[jt]s|app\.[jt]s|index\.[jt]s)$/.test(rel(f)) || /^src\/middleware\./.test(rel(f)))
  const all = cfgFiles.map((f) => text(f)).join('\n') + '\n' + (read(path.join(ROOT, 'package.json')))
  const want = [
    ['Content-Security-Policy', /content-security-policy/i],
    ['X-Frame-Options or frame-ancestors', /x-frame-options|frame-ancestors/i],
    ['X-Content-Type-Options', /x-content-type-options/i],
    ['Referrer-Policy', /referrer-policy/i],
    ['Strict-Transport-Security', /strict-transport-security/i],
  ]
  const helmet = /\bhelmet\b/.test(all)
  const isWeb = fs.existsSync(path.join(ROOT, 'package.json')) && /"(next|react|vite|express|nuxt|svelte|@sveltejs\/kit|astro|remix)"/.test(read(path.join(ROOT, 'package.json')))
  if (isWeb && !helmet) {
    const missing = want.filter(([, re]) => !re.test(all)).map(([n]) => n)
    if (missing.length) add('CHECK', 'HDR-01', 'Security headers not set anywhere in the repo config', missing.join(', '),
      'The host (Vercel, Netlify) may add some. Use --url to look at the live site.')
  }
}
async function liveHeaders() {
  if (!LIVE_URL) return
  try {
    const res = await fetch(LIVE_URL, { redirect: 'follow', headers: { 'user-agent': 'repo-security-check' } })
    const h = res.headers
    const want = [['content-security-policy', 'Content-Security-Policy'], ['content-security-policy-report-only', null], ['x-frame-options', 'X-Frame-Options'], ['x-content-type-options', 'X-Content-Type-Options'], ['referrer-policy', 'Referrer-Policy'], ['strict-transport-security', 'Strict-Transport-Security']]
    const has = (n) => h.has(n)
    const miss = []
    if (!has('content-security-policy') && !has('content-security-policy-report-only')) miss.push('Content-Security-Policy')
    else if (!has('content-security-policy')) add('INFO', 'LIVE-01', 'CSP is report-only (not enforced) on the live site', LIVE_URL)
    for (const [n, label] of want) if (label && n !== 'content-security-policy' && !has(n)) miss.push(label)
    if (!has('x-frame-options') && /frame-ancestors/.test(h.get('content-security-policy') || '')) miss.splice(miss.indexOf('X-Frame-Options'), 1)
    if (miss.length) add('CHECK', 'LIVE-01', 'Live site is missing security headers', LIVE_URL, miss.join(', '))
    else add('INFO', 'LIVE-01', 'Live site sends the usual security headers', LIVE_URL)
    if (h.get('access-control-allow-origin') === '*') add('INFO', 'LIVE-02', 'Live home page allows any origin (CORS *)', LIVE_URL)
    if (h.get('x-powered-by')) add('INFO', 'LIVE-03', `Live site reveals its framework (x-powered-by: ${h.get('x-powered-by')})`, LIVE_URL)
    if (LIVE_URL.startsWith('http://')) add('HIGH', 'LIVE-04', 'URL given is not https', LIVE_URL)
  } catch (e) { notes.push(`Live header check failed (${e.message}).`) }
}

// ----------------------------------------------------------- 8. dependencies
function audit() {
  if (flag('--no-audit')) { notes.push('npm audit skipped (--no-audit).'); return }
  const pj = path.join(ROOT, 'package.json')
  if (!fs.existsSync(pj)) { notes.push('No package.json: dependency check not run (this script only runs npm audit).'); return }
  if (!['package-lock.json', 'npm-shrinkwrap.json'].some((n) => fs.existsSync(path.join(ROOT, n)))) {
    notes.push('No package-lock.json: npm audit needs one. (pnpm/yarn projects: run `pnpm audit` or `yarn npm audit` yourself.)'); return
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
        `${fix}. Many advisories do not apply to how you host (App Router only, self-hosting only). Read them before upgrading blindly.`)
  }
  add('INFO', 'DEP-00', `npm audit (production dependencies): ${sumLine}`, 'package-lock.json')
}

// ------------------------------------------------------------------- run it
await historyScan()
await liveHeaders()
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
  for (const f of infos.filter((x) => x.id === 'DEP-00' || x.id === 'LIVE-01')) L.push(`- ${f.title}`)
  L.push('')
}
if (notes.length) { L.push('## Could not check', '', ...notes.map((x) => `- ${x}`), '') }
L.push('## What this cannot detect', '',
  '- It matches text patterns. It will miss secrets in unusual formats and will flag some harmless strings.',
  '- Whether a route is protected by middleware, a proxy, or a platform rule that lives outside the route file.',
  '- Whether the database rules are right. Run the database check that matches your database (Supabase or Neon) for that.',
  '- Settings in other places: Vercel/Netlify environment variables, Supabase Auth settings, Stripe/Resend/Anthropic spend limits, who has access to what.',
  '- Logic bugs, such as a user reading another user\'s data through a route that does check sign-in.',
  '- Anything in code that was not in this checkout (other repos, private packages).',
  '- Whether a leaked key is still valid. If a secret was ever in git, treat it as leaked.',
  '- Only JavaScript/TypeScript route layouts (Next.js pages/app, api/, Express-style routes, Netlify and Supabase functions) are understood. Other stacks get the secret, workflow and dependency checks only.')
const report = L.join('\n') + '\n'
process.stdout.write(report)
if (OUT) fs.writeFileSync(OUT, report)
process.exit(n('HIGH') ? 1 : 0)
