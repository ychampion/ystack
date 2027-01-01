#!/usr/bin/env node
// residue: finds secrets that agent sessions left in plain text on this machine, and blanks them out on request.
// Reads the logs of Claude Code, Codex and Gemini / Antigravity. Prints the kind of secret, an id for this run,
// how often and how old: never a value. Uses nothing but node (or bun) itself.
//
//   residue                      list what is there
//   residue --summary            counts by kind only
//   residue --files              also name the files
//   residue --redact             dry run: exactly what would be blanked, and a plan number
//   residue --redact <plan>      do it, if nothing changed since that dry run
//   residue --only <kind>        only this kind, as listed, such as github-token (with any form)
//   residue --home <dir>         look under another home folder

import { createHash, createHmac, randomBytes } from 'node:crypto'
import { closeSync, existsSync, fstatSync, futimesSync, lstatSync, openSync, readFileSync, readSync, readdirSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const HOUR = 3600_000

/**
 * Each kind has text that starts it, searched for literally (fast on gigabytes), and a pattern tried there.
 * A group, where there is one, is the secret itself; else the whole match is.
 */
const KINDS = [
  { kind: 'private key', at: ['-----BEGIN '], re: /-----BEGIN (?:RSA |DSA |EC |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----([A-Za-z0-9+/=\s\\:,.-]{100,12000}?)-----END /dy },
  { kind: 'AWS access key ID', at: ['AKIA', 'ASIA'], re: /(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Za-z])/dy },
  { kind: 'AWS secret access key', at: ['ecret_access_key', 'ecretAccessKey', 'ECRET_ACCESS_KEY'], re: /ecret_?access_?key\\*["']?\s*[:=]\s*\\*["']?([A-Za-z0-9/+]{40})(?![A-Za-z0-9/+=])/diy, isInWord: true },
  { kind: 'GitHub token', at: ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_'], re: /gh[pousr]_[A-Za-z0-9]{36,}/dy },
  { kind: 'GitHub fine-grained token', at: ['github_pat_'], re: /github_pat_[A-Za-z0-9_]{50,}/dy },
  { kind: 'GitLab token', at: ['glpat-'], re: /glpat-[A-Za-z0-9_-]{20,}/dy },
  { kind: 'Anthropic key', at: ['sk-ant-'], re: /sk-ant-(?:api|admin|oat|ort|sid)\d{2}-[A-Za-z0-9_-]{40,}/dy },
  { kind: 'OpenAI key', at: ['sk-'], re: /sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}|sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}/dy },
  { kind: 'OpenRouter key', at: ['sk-or-v1-'], re: /sk-or-v1-[0-9a-f]{64}/dy },
  { kind: 'Slack token', at: ['xoxb-', 'xoxp-', 'xoxa-', 'xoxr-', 'xoxs-', 'xapp-'], re: /(?:xox[abprs]|xapp)-[A-Za-z0-9-]{20,}/dy },
  { kind: 'Slack webhook', at: ['https://hooks.slack.com/services/'], re: /https:\/\/hooks\.slack\.com\/services\/(T[A-Za-z0-9]+\/B[A-Za-z0-9]+\/[A-Za-z0-9]{16,})/dy },
  { kind: 'Stripe key', at: ['sk_live_', 'rk_live_', 'sk_test_', 'rk_test_'], re: /[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/dy },
  { kind: 'Stripe webhook secret', at: ['whsec_'], re: /whsec_[A-Za-z0-9+/=]{24,}/dy },
  { kind: 'Google API key', at: ['AIza'], re: /AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/dy },
  { kind: 'Google OAuth secret', at: ['GOCSPX-'], re: /GOCSPX-[A-Za-z0-9_-]{28}/dy },
  { kind: 'npm token', at: ['npm_'], re: /npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])/dy },
  { kind: 'PyPI token', at: ['pypi-AgE'], re: /pypi-AgE[A-Za-z0-9_-]{50,}/dy },
  { kind: 'Hugging Face token', at: ['hf_'], re: /hf_[A-Za-z0-9]{34}(?![A-Za-z0-9])/dy },
  { kind: 'xAI key', at: ['xai-'], re: /xai-[A-Za-z0-9]{70,}/dy },
  { kind: 'Groq key', at: ['gsk_'], re: /gsk_[A-Za-z0-9]{50,}/dy },
  { kind: 'SendGrid key', at: ['SG.'], re: /SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/dy },
  { kind: 'DigitalOcean token', at: ['dop_v1_', 'doo_v1_'], re: /do[op]_v1_[0-9a-f]{64}/dy },
  { kind: 'Linear key', at: ['lin_api_'], re: /lin_api_[A-Za-z0-9]{40}/dy },
  { kind: 'password in a URL', at: ['://'], re: /:\/\/[^\s:@/"'\\<>{}$`]{1,64}:([^\s:@/"'\\<>{}$`*%]{8,128})@(?!localhost|127\.|0\.0\.0\.0|\[::1|(?:[\w.-]*\.)?example\.)[A-Za-z0-9-]+\./dy, isInWord: true },
]

/** One pass over the text for all of them: ten times faster than one pass each. */
const STARTS = new RegExp(KINDS.flatMap(k => k.at).map(s => s.replace(/[.]/g, '[.]')).join('|'), 'g')

const PLACEHOLDER = /example|placeholder|your|fake|dummy|sample|redacted|changeme|password|passwd|postgres|xxxx|\.\.\.|0{8}|123456789|abcdefgh|deadbeef/i

/** Documented examples and made-up keys: a placeholder word, or few different characters. */
export function isMadeUp(value) {
  if (PLACEHOLDER.test(value)) return true
  const tail = value.slice(-32)
  return new Set(tail).size < Math.min(8, Math.ceil(tail.length / 2.5))
}

/**
 * Tells one secret from another within a run. The key is new each time and never leaves this process, so nobody can
 * test a guessed password against an id they saw.
 */
const KEY = randomBytes(32)
export const fingerprint = value => createHmac('sha256', KEY).update(value, 'latin1').digest('hex').slice(0, 8)

/** Every secret in a piece of text: kind, place and length of the secret itself. Text is latin1, one char a byte. */
export function secretsIn(text) {
  const found = []
  STARTS.lastIndex = 0
  for (let hit = STARTS.exec(text); hit; hit = STARTS.exec(text)) {
    const i = hit.index
    STARTS.lastIndex = i + 1
    const before = text[i - 1] ?? ' '
    // In JSON a line break is written \\n, so the letter before a key may be that n.
    const isInWord = /[A-Za-z0-9_]/.test(before) && !(/[nrt]/.test(before) && text[i - 2] === '\\')
    for (const k of KINDS) {
      if ((isInWord && !k.isInWord) || !k.at.some(s => text.startsWith(s, i))) continue
      k.re.lastIndex = i
      const m = k.re.exec(text)
      const value = m?.[1] ?? m?.[0]
      if (value === undefined || isMadeUp(value)) continue
      found.push({ kind: k.kind, start: (m.indices[1] ?? m.indices[0])[0], length: value.length, fp: fingerprint(value) })
    }
  }
  return found
}

const PIECE = 8 * 1024 * 1024
const OVERLAP = 16 * 1024
const buf = Buffer.allocUnsafe(PIECE)

/** Reads a file in pieces, so its size doesn't matter. */
export function scanFile(path) {
  const fd = openSync(path, 'r')
  try {
    const found = []
    for (let pos = 0; ; pos += PIECE - OVERLAP) {
      const n = readSync(fd, buf, 0, PIECE, pos)
      const isLast = n < PIECE
      for (const s of secretsIn(buf.latin1Slice(0, n))) {
        // The overlap is read again as the start of the next piece; what lies across its edge is whole there.
        if (!isLast && s.start >= PIECE - OVERLAP) continue
        if (!found.some(f => f.start === s.start + pos)) found.push({ ...s, start: s.start + pos })
      }
      if (isLast) return found
    }
  } finally {
    closeSync(fd)
  }
}

const TEXT = /\.(jsonl?|md|txt|log|output|sh|ya?ml|csv|html?|patch|diff)$|(^|\/)[^./]+(@v\d+)?$/i
const DATABASE = /\.(sqlite|db|pb|sqlite-wal|db-wal)$/i

/** Where each tool keeps its sessions, under a home folder. */
export function places(home, env = {}) {
  const claude = env.CLAUDE_CONFIG_DIR || join(home, '.claude')
  const codex = env.CODEX_HOME || join(home, '.codex')
  const gemini = join(home, '.gemini')
  const under = (dir, names) => names.map(n => join(dir, n))
  return [
    { tool: 'Claude Code', dir: claude, paths: under(claude, ['projects', 'recall', 'history.jsonl', 'file-history', 'paste-cache', 'shell-snapshots', 'debug', 'plans', 'jobs', 'uploads']) },
    { tool: 'Codex', dir: codex, paths: under(codex, ['sessions', 'archived_sessions', 'history.jsonl', 'log', 'logs', 'shell_snapshots', ...topDatabases(codex)]) },
    { tool: 'Gemini', dir: gemini, paths: [...under(gemini, ['tmp', 'history']), ...['antigravity', 'antigravity-cli'].flatMap(d => under(join(gemini, d), ['brain', 'conversations', 'implicit', 'log', 'logs', 'history.jsonl']))] },
  ]
}

function topDatabases(dir) {
  try {
    return readdirSync(dir).filter(n => DATABASE.test(n))
  } catch {
    return []
  }
}

/** Links are not followed: they may lead out of the logs. */
function* filesUnder(path) {
  let s
  try {
    s = lstatSync(path)
  } catch {
    return
  }
  if (s.isFile()) yield { path, size: s.size, mtimeMs: s.mtimeMs }
  else if (s.isDirectory()) {
    let names = []
    try {
      names = readdirSync(path)
    } catch {
      return
    }
    for (const n of names) if (n !== 'node_modules' && n !== '.git') yield* filesUnder(join(path, n))
  }
}

/** Ids of the Claude Code sessions running now. One whose process can't be checked counts as running. */
export function runningSessions(claudeDir) {
  const ids = []
  const dir = join(claudeDir, 'sessions')
  for (const n of existsSync(dir) ? readdirSync(dir) : []) {
    if (!n.endsWith('.json')) continue
    try {
      const { pid, sessionId } = JSON.parse(readFileSync(join(dir, n), 'utf8'))
      let isAlive = true
      try {
        process.kill(pid, 0)
      } catch (err) {
        isAlive = err.code !== 'ESRCH'
      }
      if (isAlive && sessionId) ids.push(sessionId)
    } catch {
      // half written: its session is starting, and its files are too new to touch anyway
    }
  }
  return ids
}

/** Why a file must not be changed, or undefined. */
function untouchable(f, tool, running, now) {
  if (DATABASE.test(f.path)) return 'a database'
  if (tool === 'Claude Code') {
    if (running.some(id => f.path.includes(id)) || (running.length > 0 && f.path.endsWith('history.jsonl'))) return 'in use by a running session'
    return now - f.mtimeMs < HOUR ? 'written to in the last hour' : undefined
  }
  // The others keep no list of running sessions, so leave a whole day.
  return now - f.mtimeMs < 24 * HOUR ? 'written to in the last day' : undefined
}

const slug = kind => kind.toLowerCase().replace(/[^a-z0-9]+/g, '-')

export function scan(home, env, only) {
  const now = Date.now()
  const out = { hits: [], files: 0, bytes: 0, unread: 0 }
  const all = places(home, env)
  const running = runningSessions(all[0].dir)
  for (const { tool, paths } of all)
    for (const p of paths)
      for (const f of filesUnder(p)) {
        if (!TEXT.test(f.path.split(sep).join('/')) && !DATABASE.test(f.path)) continue
        out.files++
        out.bytes += f.size
        let found
        try {
          found = scanFile(f.path)
        } catch {
          out.unread++
          continue
        }
        const spots = only ? found.filter(s => slug(s.kind) === only) : found
        if (spots.length > 0) out.hits.push({ ...f, tool, spots, keep: untouchable(f, tool, running, now) })
      }
  return out
}

/** Names exactly what would be changed: the files as they are, and every place in them. */
export function planOf(hits) {
  const h = createHash('sha256')
  for (const f of hits.filter(x => !x.keep)) h.update(`${f.path}|${f.size}|${f.mtimeMs}|${f.spots.map(s => `${s.kind}:${s.start}:${s.length}`).join()}\n`)
  return h.digest('hex').slice(0, 10)
}

const BLANK = '[redacted]'

/**
 * Writes over each secret in place, byte for byte as long, so the file keeps its size, its lines stay valid JSON and
 * nothing written to it meanwhile is lost. Each place is read again first and must still hold that secret.
 */
export function redactFile(f) {
  const fd = openSync(f.path, 'r+')
  let done = 0
  try {
    const { atimeMs, mtimeMs } = fstatSync(fd)
    for (const s of f.spots) {
      const buf = Buffer.alloc(s.length)
      if (readSync(fd, buf, 0, s.length, s.start) !== s.length || fingerprint(buf.latin1Slice()) !== s.fp) continue
      writeSync(fd, Buffer.from((s.length >= BLANK.length ? BLANK : '').padEnd(s.length, '*'), 'latin1'), 0, s.length, s.start)
      done++
    }
    // The clean-up by age goes by this time: a redaction must not make an old log live longer.
    futimesSync(fd, atimeMs / 1000, mtimeMs / 1000)
  } finally {
    closeSync(fd)
  }
  return done
}

const age = ms => {
  const d = Math.floor(ms / (24 * HOUR))
  return d < 1 ? 'today' : `${d}d`
}
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`

function table(hits, now) {
  const by = new Map()
  for (const f of hits)
    for (const s of f.spots) {
      const key = `${s.kind}|${s.fp}`
      const row = by.get(key) ?? { kind: s.kind, fp: s.fp, times: 0, files: new Set(), tools: new Set(), newest: 0, oldest: Infinity }
      row.times++
      row.files.add(f.path)
      row.tools.add(f.tool)
      row.newest = Math.max(row.newest, f.mtimeMs)
      row.oldest = Math.min(row.oldest, f.mtimeMs)
      by.set(key, row)
    }
  return [...by.values()].sort((a, b) => a.kind.localeCompare(b.kind) || b.times - a.times).map(r => {
    const [young, old] = [age(now - r.newest), age(now - r.oldest)]
    return { ...r, ages: young === old ? young : `${young} to ${old}` }
  })
}

function advice(home, env) {
  const claude = env.CLAUDE_CONFIG_DIR || join(home, '.claude')
  let days = 30
  try {
    days = JSON.parse(readFileSync(join(claude, 'settings.json'), 'utf8')).cleanupPeriodDays ?? 30
  } catch {
    // no settings yet: the default holds
  }
  const recall = join(claude, 'recall')
  return [
    'What helps:',
    '- A key that was in a log counts as leaked: replace it where it was issued. Blanking the log only stops the next reader.',
    `- Claude Code deletes its logs after ${days} days. For less, set "cleanupPeriodDays": 7 in ${join(claude, 'settings.json')} (1 is the least; sessions from the desktop app have their own "desktopSessionCleanupPeriodDays").`,
    ...(existsSync(recall) ? [`- ${recall} (memory-recall's old sessions) is never deleted by itself. Keys are taken out before anything is written there; what was missed is blanked by --redact like the rest.`] : []),
    '- To keep Claude\'s file tools out of .env files, add "Read(//**/.env)" and "Read(//**/.env.*)" to permissions.deny in the same file. A script Claude runs can still open them; only the sandbox stops that.',
  ].join('\n')
}

export function main(argv, env = process.env, print = console.log) {
  const value = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
  if (value('--only') !== undefined && !KINDS.some(k => slug(k.kind) === value('--only'))) {
    print(`--only takes one of: ${KINDS.map(k => slug(k.kind)).join(', ')}`)
    return 2
  }
  const known = new Set(['--summary', '--files', '--redact', '--only', '--home', '--help'])
  const odd = argv.find(a => a.startsWith('--') && !known.has(a))
  if (odd || argv.includes('--help')) {
    print(`${odd ? `Unknown option ${odd}.\n` : ''}Usage: residue [--summary | --files | --redact [<plan>]] [--only <kind>] [--home <dir>]`)
    return odd ? 2 : 0
  }
  const home = value('--home') ?? homedir()
  const only = value('--only')
  const now = Date.now()
  const found = scan(home, value('--home') ? {} : env, only)
  const rows = table(found.hits, now)
  const size = `${count(found.files, 'file')}, ${(found.bytes / 1e6).toFixed(0)} MB${found.unread ? `, ${found.unread} could not be read` : ''}`
  if (rows.length === 0) {
    print(`No secrets found in the agent logs (${size}).`)
    return 0
  }
  if (argv.includes('--summary')) {
    const kinds = new Map()
    for (const r of rows) kinds.set(r.kind, { keys: (kinds.get(r.kind)?.keys ?? 0) + 1, times: (kinds.get(r.kind)?.times ?? 0) + r.times })
    print([`Read ${size}.`, ...[...kinds].map(([k, v]) => `${k.padEnd(28)} ${count(v.keys, 'different one').padEnd(20)} ${count(v.times, 'time')}`)].join('\n'))
    return 0
  }
  if (!argv.includes('--redact')) {
    print(`Secrets in plain text in agent logs (${size}). Values are not shown; the id tells one from another in this list and is new each time.\n`)
    print(`${'kind'.padEnd(28)} ${'id'.padEnd(12)} ${'times'.padStart(6)} ${'files'.padStart(6)}  ${'file age'.padEnd(14)} where`)
    for (const r of rows) {
      print(`${r.kind.padEnd(28)} ${r.fp.padEnd(12)} ${String(r.times).padStart(6)} ${String(r.files.size).padStart(6)}  ${r.ages.padEnd(14)} ${[...r.tools].join(', ')}`)
      if (argv.includes('--files')) for (const f of r.files) print(`    ${f}`)
    }
    print(`\n${advice(home, env)}\n- --redact shows what blanking them would change, without changing anything.`)
    return 0
  }

  const change = found.hits.filter(f => !f.keep)
  const kept = found.hits.filter(f => f.keep)
  const plan = planOf(found.hits)
  const given = value('--redact')
  const isGo = given !== undefined && !given.startsWith('--')
  if (!isGo || given !== plan) {
    if (isGo) print(`The logs changed since plan ${given}, so nothing was done. This is how it is now:\n`)
    print(`Dry run, nothing changed. Would blank ${count(change.reduce((n, f) => n + f.spots.length, 0), 'place')} in ${count(change.length, 'file')}:`)
    for (const f of change) print(`  ${relative(home, f.path)}: ${f.spots.map(s => `${s.kind} at byte ${s.start}`).slice(0, 6).join('; ')}${f.spots.length > 6 ? `; and ${f.spots.length - 6} more` : ''}`)
    for (const f of kept) print(`  left alone (${f.keep}): ${relative(home, f.path)}`)
    if (change.length > 0) print(`\nTo do exactly this: --redact ${plan}${only ? ` --only ${only}` : ''}. It can't be undone.`)
    return 0
  }
  let done = 0
  for (const f of change) {
    try {
      // Asked again right before writing: a session may have opened it since the scan.
      const s = lstatSync(f.path)
      if (s.size !== f.size || s.mtimeMs !== f.mtimeMs) print(`  left alone (changed just now): ${relative(home, f.path)}`)
      else done += redactFile(f)
    } catch (err) {
      print(`  could not be changed (${err.code ?? 'error'}): ${relative(home, f.path)}`)
    }
  }
  print(`Blanked ${count(done, 'place')} in ${count(change.length, 'file')}.${kept.length > 0 ? ` Left alone: ${count(kept.length, 'file')} in use, too new, or a database.` : ''}\n\n${advice(home, env)}`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2))
