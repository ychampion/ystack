#!/usr/bin/env node
// The MCP directory: which server fits this project, and how to connect it. Node 18+, no dependencies.
// Nothing here installs, connects or switches on a server, and no key is read: it prints, the person runs.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const DATA = path.join(HERE, '..', 'directory.json')
export const load = (file = DATA) => JSON.parse(fs.readFileSync(file, 'utf8'))
export const AGENTS = { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode', antigravity: 'Antigravity', devin: 'Devin', hermes: 'Hermes', openclaw: 'OpenClaw', grok: 'Grok Build' }
const MOST = 3
const MAX_FILES = 20_000
const MAX_BYTES = 1_000_000

const HELP = `Usage: node mcp.mjs <command>
  suggest [folder] [--need "<what the agent couldn't see>"] [--json]
                          servers worth connecting here, with the reason, or that none is
  show <id>               everything known about one
  connect <id> --agent <${Object.keys(AGENTS).join('|')}> [--param name=value] [--write-access]
                          the command for the person to run; reading only, unless asked otherwise. --param puts a
                          limit in the address, such as one project
  list                    every server, one line each
  page [file]             the whole directory as one HTML file to open in a browser
  check                   compare the list with the official registry and npm (needs the network)`

// --- What the project shows ---

/** Folders whose files say nothing about what this project runs on. */
const ASIDE = /(^|\/)(node_modules|vendor|third_party|dist|build|out|target|\.git|\.next|\.venv|venv|examples?|samples?|demos?|fixtures?|__fixtures__|tests?|__tests__|testdata|templates?|starters?|boilerplates?|benchmarks?|integration-tests|e2e|docs?(?:[-_]\w+)?|website|www-docs|adapters?|adapter-[\w-]+|plugins?|plugin-[\w-]+|integrations?|connectors?|providers?|storybook)\//i
const MANIFEST = /(^|\/)(package\.json|pyproject\.toml|requirements[\w.-]*\.txt|Pipfile|go\.mod|Gemfile|composer\.json|Cargo\.toml|pubspec\.yaml|build\.gradle(\.kts)?|libs\.versions\.toml|Podfile|Package\.swift)$/
const ENV_SAMPLE = /(^|\/)\.?env[\w.-]*\.?(example|sample|template|dist)$|(^|\/)\.env\.(example|sample|template|dist)[\w.-]*$/i
const PROSE = /(^|\/)(README|CONTRIBUTING|AGENTS|CLAUDE|DEVELOPMENT|PULL_REQUEST_TEMPLATE)(\.\w+)?$/i

const git = (cwd, args) => {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64e6, timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return undefined
  }
}

function walk(root) {
  const out = []
  const go = (dir, depth) => {
    let entries = []
    try { entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = dir ? `${dir}/${e.name}` : e.name
      if (out.length >= MAX_FILES) return
      if (e.isDirectory()) { if (depth < 5 && !ASIDE.test(`${p}/`)) go(p, depth + 1) } else if (e.isFile()) out.push(p)
    }
  }
  go('', 0)
  return out
}

const read = (file, most = MAX_BYTES) => {
  try {
    return fs.statSync(file).size > most ? '' : fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** The packages a manifest names. Only names: versions and scripts are not looked at. */
export function packages(file, text) {
  if (/(^|\/)(package|composer)\.json$/.test(file)) {
    try {
      const m = JSON.parse(text)
      return [m.dependencies, m.devDependencies, m.require].flatMap(d => (d && typeof d === 'object' ? Object.keys(d) : []))
    } catch {
      return []
    }
  }
  // A Go module marked indirect is someone else's choice.
  const lines = text.split(/\r?\n/).filter(l => !/\/\/ indirect\b/.test(l)).map(l => l.replace(/(^|\s)(#|\/\/).*$/, ''))
  if (/go\.mod$/.test(file)) return lines.flatMap(l => l.match(/^\s*(?:require\s+)?([\w.-]+\.[\w.-]+\/\S+)\s+v/)?.[1]?.toLowerCase() ?? [])
  // A name at the start of a line (requirements, TOML keys, YAML keys) or the first word inside quotes.
  return lines.flatMap(l => [l.match(/^\s*([A-Za-z][\w.-]*)\s*(?:\[[^\]]*\])?\s*(?:[=<>~!:;]|$)/)?.[1], ...[...l.matchAll(/["']([@\w./-]+)/g)].map(m => m[1])].filter(Boolean))
}

/** A package made for others to install: what it depends on is often something it supports, not something it runs on. */
function isPublished(file, text) {
  if (!/(^|\/)package\.json$/.test(file)) return false
  try {
    const m = JSON.parse(text)
    return m.private !== true && !!m.name && !!(m.exports || m.main || m.files || m.publishConfig)
  } catch {
    return false
  }
}

const glob = pattern => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
const named = (pattern, name) => (pattern.includes('*') ? glob(pattern).test(name) : pattern === name)

/** What a project shows, once for all servers: packages and where, files, variable names in sample env files, links. */
export function look(root) {
  const listed = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
  const files = (listed === undefined ? walk(root) : listed.split('\0')).filter(f => f && !ASIDE.test(f)).slice(0, MAX_FILES)
  // Vercel keeps its link to the project in a folder git ignores.
  if (fs.existsSync(path.join(root, '.vercel/project.json')) && !files.includes('.vercel/project.json')) files.push('.vercel/project.json')
  const deps = []
  const env = []
  const hosts = []
  for (const f of files) {
    if (MANIFEST.test(f)) {
      const text = read(path.join(root, f))
      for (const name of packages(f, text)) deps.push({ name, file: f, lib: isPublished(f, text) })
    }
    else if (ENV_SAMPLE.test(f)) {
      for (const line of read(path.join(root, f)).split(/\r?\n/)) {
        const name = line.match(/^\s*#?\s*(?:export\s+)?([A-Z][A-Z0-9_]+)\s*=/)?.[1]
        if (!name) continue
        env.push({ name, file: f })
        // Only the host of an address, never the value: samples sometimes hold real keys.
        const host = line.match(/@?([\w-]+(?:\.[\w-]+)+)(?=[:/?\s"']|$)/)?.[1]
        if (host && !/^\s*#/.test(line)) hosts.push({ name: host, file: f })
      }
    }
  }
  const links = []
  for (const f of files.filter(f => PROSE.test(f) && f.split('/').length <= 3)) links.push({ where: f, text: read(path.join(root, f)) })
  const log = git(root, ['log', '-n', '300', '--no-merges', '--format=%B%x00']) ?? ''
  const commits = log.split('\0').filter(c => c.trim())
  return { files, deps, env, hosts, links, commits }
}

const CONFIGS = ['.mcp.json', '.cursor/mcp.json', '.vscode/mcp.json', '.codex/config.toml', 'opencode.json', 'opencode.jsonc', '.agents/mcp_config.json', '.devin/mcp_config.json', '.devin/mcp_config.local.json', '.grok/config.toml']
const OWN = ['.codex/config.toml', '.config/opencode/opencode.json', '.config/opencode/opencode.jsonc', '.gemini/config/mcp_config.json', '.config/devin/mcp_config.json', '.cursor/mcp.json', '.grok/config.toml', '.hermes/config.yaml', '.openclaw/openclaw.json']

/** `up`: this folder and those above it to the repo's root. `folders`: where Claude Code may have filed this project's servers, which adds the main checkout of a worktree. */
function filedUnder(root) {
  const top = git(root, ['rev-parse', '--show-toplevel'])?.trim()
  const common = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])?.trim()
  const up = [root]
  if (top) for (let d = root; path.dirname(d) !== d && fs.realpathSync(d) !== fs.realpathSync(top);) up.push(d = path.dirname(d))
  const folders = [...up]
  if (top) folders.push(path.resolve(top))
  if (common && path.basename(common) === '.git') folders.push(path.dirname(path.resolve(common)))
  return { up, folders: [...new Set(folders.flatMap(d => [d, d.replace(/\\/g, '/')]))] }
}

/** Ids already set up, for the project or the person. The files are searched for an address or package; nothing else in them is used. */
export function connected(root, servers, home = os.homedir(), claude = home === os.homedir() && process.env.CLAUDE_CONFIG_DIR || home) {
  const found = new Map()
  const search = (file, label, pick = t => t) => {
    const text = pick(read(file, 200_000_000))
    if (!text) return
    for (const s of servers) {
      if (found.has(s.id)) continue
      const marks = [s.url && `//${new URL(s.url).host}`, s.npm?.name, ...(s.also ?? [])].filter(Boolean)
      if (marks.some(m => text.includes(m))) found.set(s.id, label)
    }
  }
  // Claude Code keeps every folder's servers in one file: count the person's own and this folder's, not another's.
  const { up, folders } = filedUnder(root)
  for (const d of up) for (const f of CONFIGS) search(path.join(d, f), d === root ? f : path.join(d, f))
  for (const f of OWN) search(path.join(home, f), `~/${f}`)
  if (home === os.homedir()) {
    if (process.env.CODEX_HOME) search(path.join(process.env.CODEX_HOME, 'config.toml'), 'the Codex settings')
    if (process.env.GROK_HOME) search(path.join(process.env.GROK_HOME, 'config.toml'), 'the Grok Build settings')
    if (process.env.APPDATA) search(path.join(process.env.APPDATA, 'devin/mcp_config.json'), 'the Devin settings')
    const hermes = process.env.HERMES_HOME ?? (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'hermes'))
    if (hermes) search(path.join(hermes, 'config.yaml'), 'the Hermes settings')
    if (process.env.OPENCLAW_STATE_DIR) search(path.join(process.env.OPENCLAW_STATE_DIR, 'openclaw.json'), 'the OpenClaw settings')
  }
  const mine = t => {
    try {
      const j = JSON.parse(t)
      return JSON.stringify([j.mcpServers, folders.map(d => j.projects?.[d]?.mcpServers)])
    } catch {
      return ''
    }
  }
  search(path.join(claude, '.claude.json'), claude === home ? '~/.claude.json' : `.claude.json in ${claude}`, mine)
  return found
}

const few = list => [...new Set(list)].slice(0, 3)

/** Why this project points at a server. `weight` 2: it runs on it. 1: a hint, not enough alone. */
export function evidence(server, seen) {
  const s = server.signs
  if (!s) return { weight: 0, why: [] }
  const why = []
  let weight = 0
  const file = few(seen.files.filter(f => (s.files ?? []).some(p => named(p, f) || named(p, f.replace(/^.*\//, '')) || f.endsWith(`/${p}`))))
  if (file.length) { weight += 2; why.push(file.join(', ')) }
  const hint = few(seen.files.filter(f => !/(^|\/)(src|lib|public|assets|static)\//.test(f) && (s.hintFiles ?? []).some(p => f === p || f.endsWith(`/${p}`))))
  if (hint.length) { weight += 1; why.push(hint.join(', ')) }
  const sure = d => !d.lib && (s.deps ?? []).some(p => named(p, d.name))
  const dep = seen.deps.filter(d => [...(s.deps ?? []), ...(s.hints ?? [])].some(p => named(p, d.name))).sort((a, b) => sure(b) - sure(a))
  if (dep.length) { weight += sure(dep[0]) ? 2 : 1; why.push(`${few(dep.map(d => d.name)).join(', ')} in ${few(dep.map(d => d.file)).join(', ')}`) }
  const env = seen.env.filter(e => (s.env ?? []).some(p => e.name.startsWith(p)))
  if (env.length) { weight += 1; why.push(`${few(env.map(e => e.name)).join(', ')} in ${few(env.map(e => e.file)).join(', ')}`) }
  const host = seen.hosts.filter(h => (s.hosts ?? []).some(x => h.name.endsWith(x)))
  if (host.length) { weight += 2; why.push(`a ${(s.hosts ?? []).find(x => host[0].name.endsWith(x))} address in ${host[0].file}`) }
  if (s.says) {
    const pages = seen.links.filter(x => new RegExp(s.says).test(x.text)).map(x => x.where)
    // What a project tells its agents about itself is meant; a README may only list what it can work with.
    if (pages.length) { weight += pages.some(p => /^(\.claude\/)?(AGENTS|CLAUDE)\.md$/i.test(p)) ? 2 : 1; why.push(`named in ${few(pages).join(', ')}`) }
  }
  for (const l of s.links ?? []) {
    const re = new RegExp(l)
    const commits = seen.commits.filter(c => re.test(c)).length
    const pages = seen.links.filter(x => re.test(x.text)).map(x => x.where)
    // One commit may be quoting someone else's ticket.
    if (commits >= 3) { weight += 2; why.push(`links in ${commits} of the last ${seen.commits.length} commits`) } else if (commits) weight += 0.5
    if (pages.length) { weight += 1; why.push(`a link in ${few(pages).join(', ')}`) }
  }
  return { weight, why }
}

const STANDARDS = /^(CVE|CWE|GHSA|UTF|ISO|RFC|PEP|JEP|EIP|ERC|BIP|NIP|SHA|MD|ES|WCAG|GPT|TC|HTTP|TLS|COVID)$/

/** Ticket keys such as ENG-1313 in the commits: there is a tracker, though not which. */
export function tickets(commits) {
  const by = new Map()
  for (const c of commits) for (const key of new Set(c.match(/\b[A-Z][A-Z0-9]{1,9}-\d{1,6}\b/g))) {
    const prefix = key.replace(/-\d+$/, '')
    if (STANDARDS.test(prefix)) continue
    const t = by.get(prefix) ?? { commits: new Set(), keys: new Set() }
    t.commits.add(c)
    t.keys.add(key)
    by.set(prefix, t)
  }
  const top = [...by.values()].sort((a, b) => b.commits.size - a.commits.size)[0]
  return top && top.keys.size >= 5 && top.commits.size >= Math.max(5, commits.length / 20) ? { example: [...top.keys][0], count: top.commits.size, of: commits.length } : undefined
}

/** Where a server stands in `views`, which are ordered by how often such facts change what an agent does. */
const place = (views, id) => { const i = views.findIndex(v => v.servers.includes(id)); return i < 0 ? views.length : i }
/** "crashes", "crashing" and "crash" are one word here. */
const stem = w => (w.length < 5 ? w : w.replace(/ies$/, 'y').replace(/(?<=sh|ch|ss|x)es$/, '').replace(/(?<=[^s])s$/, '').replace(/(?<=.{4})(?:ing|ed)$/, ''))
const words = text => ` ${text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem).join(' ')} `

export function suggest(root, { need, data = load(), home, which = onPath } = {}) {
  const { servers, views } = data
  const seen = look(root)
  const have = connected(root, servers, home)
  const rows = servers.map(s => {
    const asked = need ? s.needs.filter(n => words(need).includes(words(n))).length + (words(need).includes(words(s.name)) ? 5 : 0) : 0
    return { server: s, ...evidence(s, seen), asked, hasCli: s.cli ? which(s.cli.bin) : false }
  })
  const already = rows.filter(r => have.has(r.server.id) && (r.weight >= 2 || r.asked)).map(r => ({ ...r, where: have.get(r.server.id) }))
  const open = rows.filter(r => !have.has(r.server.id))
  const rank = (a, b) => b.asked * (b.weight >= 2 ? 3 : 1) - a.asked * (a.weight >= 2 ? 3 : 1) || place(views, a.server.id) - place(views, b.server.id) || b.weight - a.weight
  const asked = open.filter(r => r.asked)
  const used = asked.filter(r => r.weight >= 2)
  // A server no project can point at (a browser, docs) is offered only when nothing the project uses answers the need.
  const fits = (need ? (used.length ? used : asked.filter(r => !r.server.signs || r.asked >= 5)) : open.filter(r => r.weight >= 2)).sort(rank)
  // Where the maker or the sign-in makes the command line the better way, that is the answer.
  const cli = fits.filter(r => r.server.cli?.first)
  const picks = fits.filter(r => !r.server.cli?.first)
  // Asked for something nothing here points to: the person has to say which one they use.
  const ask = need && !fits.length && !already.length ? open.filter(r => r.asked).sort(rank).slice(0, 5) : []
  const around = need && !fits.length && !already.length && !ask.length ? open.filter(r => r.weight >= 2).sort(rank).slice(0, MOST) : []
  const trackers = ['linear', 'atlassian']
  const tracker = need || rows.some(r => trackers.includes(r.server.id) && (r.weight >= 2 || have.has(r.server.id))) ? undefined : tickets(seen.commits)
  return { picks: picks.slice(0, MOST), more: picks.slice(MOST), cli, already, ask, around, tracker }
}

function onPath(bin) {
  const ends = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  return (process.env.PATH ?? '').split(path.delimiter).some(d => d && ends.some(e => fs.existsSync(path.join(d, bin + e))))
}

// --- Words for people ---

const cost = s => (s.cost.tokens ? `about ${s.cost.tokens.toLocaleString('en-US')} tokens for ${s.cost.tools} tools` : s.cost.tools ? `${s.cost.tools} ${s.cost.tools === 1 ? 'tool' : 'tools'}, tokens not measured` : 'not measured')
const reading = s => (s.readOnly ? (s.readOnly.url ? `yes, the address does it${s.readOnly.note ? `. ${s.readOnly.note}` : ''}` : `yes. ${s.readOnly.note}`) : 'no such setting found in its docs')

function text({ picks, more, cli, already, ask, around, tracker }, need) {
  const out = []
  if (picks.length) {
    out.push(need ? 'These fit what was missing:' : 'This project points at these. Suggest one only if it would have changed a recent result, or will change the next one:')
    picks.forEach((r, i) => {
      const s = r.server
      out.push('', `${i + 1}. ${s.name} (${s.id}), by ${s.by}: ${s.gives}`)
      if (r.why.length) out.push(`   Why here: ${r.why.join('; ')}`)
      out.push(`   Reading only: ${reading(s)}`, `   Can change: ${s.writes}`, `   Context: ${cost(s)}`)
      if (s.warning) out.push(`   Careful: ${s.warning}`)
      if (s.note) out.push(`   Note: ${s.note}`)
      if (s.cli) out.push(`   Without connecting: ${s.cli.note}${r.hasCli ? ` ${s.cli.bin} is installed here.` : ''}`)
    })
    out.push('', 'Next, for one the person wants: `connect <id> --agent <agent>` prints the command to show them.')
  }
  if (more.length) out.push('', `Also used here, left out to keep it to ${MOST}: ${more.map(r => r.server.name).join(', ')}`)
  for (const r of cli) out.push('', `${r.server.name}: no connection needed. ${r.server.cli.note}${r.hasCli ? ` ${r.server.cli.bin} is installed here.` : ''}`)
  for (const r of already) out.push('', `${r.server.name} is set up already (${r.where}). If its tools are missing, it may need a sign-in or a new session.`)
  if (ask.length) out.push(`Nothing in this project shows which service holds that. If the person has not said which they use, ask: ${ask.map(r => r.server.name).join(', ')}, or another? For one that isn't in this list, go to its maker's docs.`)
  if (around.length) out.push(`No entry is listed for that in those words. This project does use ${around.map(r => `${r.server.name} (${r.server.id})`).join(', ')}: \`show <id>\` says what each holds.`)
  if (tracker) out.push('', `${tracker.count} of the last ${tracker.of} commits name tickets such as ${tracker.example}. If an agent had to work without reading them, ask where they are kept: Linear (linear) and Jira (atlassian) connect.`)
  if (!out.length) out.push(need ? 'Nothing in the directory covers that.' : 'None needed: nothing in this project points at a service in the directory.')
  return out.join('\n').trim()
}

/** Double quotes: cmd.exe keeps single ones as part of the word. An address always gets them, since people add to it. */
const quote = a => (/^[\w@%+=,./-]+$/.test(a) ? a : `"${a}"`)

/** The address with limits such as project_ref=abc in it. */
function limited(url, params) {
  if (!params.length) return url
  const u = new URL(url)
  for (const p of params) {
    const m = p.match(/^([A-Za-z][\w-]*)=([\w.,-]+)$/)
    if (!m) throw new Error(`--param takes name=value with plain letters, digits, dots, commas and dashes, not ${p}`)
    u.searchParams.set(m[1], m[2])
  }
  return u.href.replaceAll('%2C', ',')
}

/** What the person runs or pastes to connect `s` in `agent`. */
export function connect(s, agent, write = false, params = []) {
  const lines = []
  const url = s.url && limited(!write && s.readOnly?.url ? s.readOnly.url : s.url, params)
  if (params.length && !url) throw new Error(`${s.name} has no address to put a limit in`)
  const local = s.npm && ['npx', '-y', `${s.npm.name}@${s.npm.version}`, ...s.npm.args, ...(write ? [] : s.npm.readOnlyArgs ?? [])]
  const token = s.tokenEnv
  const own = s.connect?.[agent]
  if (own) lines.push(own)
  else if (s.manual) return { command: undefined, notes: [s.manual, s.docs] }
  else if (agent === 'antigravity') {
    const entry = local ? { command: local[0], args: local.slice(1) } : { serverUrl: url, ...(token ? { headers: { Authorization: `Bearer <your ${token}>` } } : {}) }
    lines.push(`# add to ~/.gemini/config/mcp_config.json, inside "mcpServers"`, `"${s.id}": ${JSON.stringify(entry)}`)
  } else if (token && (agent === 'claude-code' || agent === 'opencode')) {
    // As a file, not a command: no quotes keep ${NAME} as it is in every shell.
    const entry = agent === 'opencode' ? { type: 'remote', url, oauth: false, headers: { Authorization: `Bearer {env:${token}}` } } : { type: 'http', url, headers: { Authorization: `Bearer \${${token}}` } }
    lines.push(agent === 'opencode' ? '# add to opencode.json, inside "mcp"' : '# add to .mcp.json, inside "mcpServers"', `"${s.id}": ${JSON.stringify(entry)}`)
  } else if (agent === 'grok' && (token || s.npm?.env)) {
    // Grok Build fills in ${NAME} as it reads the file.
    const names = Object.entries(token ? { Authorization: `Bearer \${${token}}` } : Object.fromEntries(s.npm.env.map(n => [n, `\${${n}}`])))
    const filled = `{ ${names.map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')} }`
    lines.push('# add to ~/.grok/config.toml', `[mcp_servers.${s.id}]`, ...(token ? [`url = ${JSON.stringify(url)}`, `headers = ${filled}`] : [`command = ${JSON.stringify(local[0])}`, `args = ${JSON.stringify(local.slice(1))}`, `env = ${filled}`]))
  } else if (token && ['hermes', 'openclaw'].includes(agent)) {
    return { command: undefined, notes: [`It needs a token, which goes into the settings of ${AGENTS[agent]}. The docs of both have the steps.`, s.docs] }
  } else if (s.npm?.env && agent === 'codex') {
    // Codex hands a server only the variables its settings name.
    lines.push('# add to ~/.codex/config.toml', `[mcp_servers.${s.id}]`, `command = ${JSON.stringify(local[0])}`, `args = ${JSON.stringify(local.slice(1))}`, `env_vars = ${JSON.stringify(s.npm.env)}`)
  } else if (s.npm?.env && !['claude-code', 'opencode'].includes(agent)) {
    return { command: undefined, notes: [`It needs ${s.npm.env.join(' and ')}, which ${AGENTS[agent]} may not hand to a server by itself. The docs of both have the steps.`, s.docs] }
  } else if (local) {
    const [run, ...rest] = local.map(quote)
    lines.push({
      hermes: `hermes mcp add ${s.id} --command ${run} --args ${rest.join(' ')}`,
      openclaw: `openclaw mcp add ${s.id} --no-probe --command ${run} ${rest.map(a => `--arg=${a}`).join(' ')}`,
    }[agent] ?? `${{ 'claude-code': 'claude' }[agent] ?? agent} mcp add ${s.id} -- ${local.map(quote).join(' ')}`)
  } else {
    const signs = /browser/.test(s.signIn)
    lines.push({
      'claude-code': `claude mcp add --transport http ${s.id} ${quote(url)}`,
      codex: `codex mcp add ${s.id} --url ${quote(url)}${token ? ` --bearer-token-env-var ${token}` : ''}`,
      opencode: `opencode mcp add ${s.id} --url ${quote(url)}`,
      devin: `devin mcp add ${s.id} ${quote(url)}`,
      hermes: `hermes mcp add ${s.id} --url ${quote(url)}${signs ? ' --auth oauth' : ''}`,
      openclaw: `openclaw mcp add ${s.id} --no-probe --url ${quote(url)} --transport streamable-http${signs ? ' --auth oauth' : ''}`,
      grok: `grok mcp add --transport http ${s.id} ${quote(url)}`,
    }[agent])
    const signIn = { 'claude-code': `claude mcp login ${s.id}`, codex: `codex mcp login ${s.id}`, opencode: `opencode mcp auth ${s.id}`, devin: `devin mcp login ${s.id}`, openclaw: `openclaw mcp login ${s.id}`, grok: `# then inside Grok Build: /mcps, choose ${s.id} and press i` }[agent]
    // Hermes signs in as part of adding.
    if (!token && signs && signIn) lines.push(signIn)
  }
  const notes = [`Sign-in: ${s.signIn}.`]
  if (!write) notes.push(`Reading only: ${reading(s)}.`.replace('..', '.'))
  if (s.narrow) notes.push(`Narrower: ${s.narrow}`)
  notes.push(`Can change: ${s.writes}`)
  if (s.warning) notes.push(`Careful: ${s.warning}`)
  if (token && agent === 'devin') notes.push(`Devin: put the token in its own settings, as the docs say.`)
  notes.push(`Its tools appear in the next session. Docs: ${s.docs}`)
  return { command: lines.join('\n'), notes }
}

// --- Keeping it fresh ---

const REGISTRY = 'https://registry.modelcontextprotocol.io/v0/servers'
const base = url => url.replace(/[?#].*$/, '').replace(/\/+$/, '')
const DAY = 24 * 3600_000

/** What changed for one server since it was checked, as sentences. Empty: nothing seen. */
export async function stale(s, get, now = Date.now()) {
  const out = []
  const age = Math.floor((now - Date.parse(s.checked)) / DAY)
  if (age > 90) out.push(`last checked ${age} days ago`)
  if (s.registry) {
    const r = await get(`${REGISTRY}/${encodeURIComponent(s.registry)}/versions/latest`)
    if (!r) out.push(`${s.registry} is no longer in the registry`)
    else {
      const status = r._meta?.['io.modelcontextprotocol.registry/official']?.status
      if (status && status !== 'active') out.push(`the registry calls it ${status}`)
      const urls = (r.server?.remotes ?? []).map(x => base(x.url))
      if (s.url && urls.length && !urls.includes(base(s.url))) out.push(`its address in the registry is now ${urls[0]}`)
      const pkgs = (r.server?.packages ?? []).map(p => p.identifier)
      if (s.npm && pkgs.length && !pkgs.includes(s.npm.name)) out.push(`its package in the registry is now ${pkgs[0]}`)
    }
  }
  if (s.npm) {
    const p = await get(`https://registry.npmjs.org/${s.npm.name.replace('/', '%2f')}/latest`)
    if (!p) out.push(`${s.npm.name} is gone from npm`)
    else {
      if (p.deprecated) out.push(`npm calls ${s.npm.name} deprecated`)
      if (p.version !== s.npm.version) out.push(`npm has ${p.version}, the list has ${s.npm.version}`)
    }
  }
  return out
}

/** Undefined when it is gone (404); throws when it can't be told. */
async function getJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
  if (r.status === 404) return undefined
  if (!r.ok) throw new Error(`${r.status} from ${new URL(url).host}`)
  return r.json()
}

// --- Page ---

export function page(data = load()) {
  const rows = data.servers.map(s => ({ ...s, signs: undefined, connects: Object.fromEntries(Object.keys(AGENTS).map(a => [a, connect(s, a)])) }))
  const json = JSON.stringify({ ...data, servers: rows, agents: AGENTS }).replace(/</g, '\\u003c')
  return fs.readFileSync(path.join(HERE, '..', 'page.html'), 'utf8').replace('/*DATA*/null', () => json)
}

// --- Command line ---

const flag = (args, name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1] }
const has = (args, name) => { const i = args.indexOf(name); return i >= 0 && args.splice(i, 1).length > 0 }
const stop = message => { console.error(message); process.exit(1) }

async function main([command, ...args]) {
  const data = load()
  const find = id => data.servers.find(s => s.id === id) ?? stop(`No server "${id ?? ''}" in the directory. \`list\` shows them.`)
  if (command === 'suggest') {
    const need = flag(args, '--need')
    const json = has(args, '--json')
    const root = path.resolve(args[0] ?? '.')
    if (!fs.existsSync(root)) stop(`No folder ${root}`)
    const r = suggest(root, { need })
    const row = x => ({ id: x.server.id, name: x.server.name, why: x.why, where: x.where })
    console.log(json ? JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) ? v.map(row) : v]))) : text(r, need))
  } else if (command === 'show') {
    const { signs, needs, ...s } = find(args[0])
    console.log(JSON.stringify(s, null, 2))
  } else if (command === 'connect') {
    const agent = flag(args, '--agent')
    const write = has(args, '--write-access')
    const params = []
    for (let p; (p = flag(args, '--param')) !== undefined;) params.push(p)
    if (!Object.hasOwn(AGENTS, agent ?? '')) stop(`--agent is one of ${Object.keys(AGENTS).join(', ')}`)
    const s = find(args[0])
    let c
    try { c = connect(s, agent, write, params) } catch (e) { stop(e.message) }
    console.log([c.command && `For the person to run or paste:\n\n${c.command}`, ...c.notes].filter(Boolean).join('\n\n'))
  } else if (command === 'list') {
    for (const s of [...data.servers].sort((a, b) => place(data.views, a.id) - place(data.views, b.id))) console.log(`${s.id.padEnd(16)} ${s.gives}`)
  } else if (command === 'page') {
    const file = path.resolve(args[0] ?? 'mcp-directory.html')
    fs.writeFileSync(file, page(data))
    console.log(file)
  } else if (command === 'check') {
    let changed = 0
    let unknown = 0
    const rows = await Promise.all(data.servers.map(async s => {
      try { return [s.id, await stale(s, getJson)] } catch (e) { return [s.id, undefined, e.message] }
    }))
    for (const [id, notes, error] of rows) {
      if (error) { unknown++; console.log(`${id}: could not check (${error})`) } else if (notes.length) { changed++; console.log(`${id}: ${notes.join('; ')}`) }
    }
    console.log(`${rows.length} servers: ${changed} to look at, ${unknown} not checked. Read the maker's docs again before you change an entry and its date.`)
    process.exitCode = changed || unknown ? 1 : 0
  } else {
    console.log(HELP)
    process.exitCode = command === undefined || command === '--help' || command === 'help' ? 0 : 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) await main(process.argv.slice(2))
