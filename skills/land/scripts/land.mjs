#!/usr/bin/env node
// land: puts an agent's finished change into the main branch without a pull request. The change is reviewed once, joins
// the queue, is merged with the newest main, and goes in only as the exact commit the checks passed on.
//
//   land start <name> [--from <ref>]   a worktree of its own for a change, from the newest main
//   land go [options]                  review, queue, check and land the branch you are on
//        --skip <review|check|ci|all>[,...] --why "<reason>"    what this change doesn't need; goes into the commit
//        --answer "<what you did about each finding>"           after a review that found something
//        --reviewer <who>  --message "<subject>"                for this change only
//        --full "<why>"      every check before main, where a lane would let it in sooner
//        --fixes <commit>    this repairs what that commit broke
//   land park "<note>" [--local]       stop, and keep the branch for later (pushed as parked/<name>)
//   land drop "<why>"                  stop, and leave it
//   land tidy                          remove the worktrees of changes that are done
//   land reviewer [<who>]              show or set who reviews: same (default), neon, claude:<model>, codex:<model> ...
//   land lane                          how much checking the branch you are on will get, and why
//   land sweep                         run the full checks on main; if they fail, find the change that did it
//   land undo                          take out the change that the sweep found
//   land report [days]                 whether the lanes pay off: waiting, and what broke
//   land status | land log [n]         what is under way here | what landed, and what it skipped
//
// Exit codes: 0 done, 1 sent back to you, 2 not set up or wrongly called, 3 waiting for the review.
// Needs git and node (tested with 22); gh too when the checks run on GitHub Actions. Nothing to install.
import { spawn } from 'node:child_process'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { candidates, isExplained, PROGRAM, readDiff } from './context.mjs'
import { CONFIG_FILE, isTest, judge } from './detect.mjs'
import { laneOf, matches, readLanes, report } from './lanes.mjs'
import { secretsIn } from './residue.mjs'
import { auditSettings, brief, parse, review, sendable } from './review.mjs'

const RULES = '.land.json'
const USER = join(homedir(), '.config', 'ystack', 'land.json')
/** Tries for the checks, reviews of one change, and rounds when main moves meanwhile: past these it stops, never loops. */
const [TRIES, REVIEWS, ROUNDS] = [2, 2, 3]
const EXAMPLE = '{ "checks": { "tests": "npm test" }, "ci": "test.yml", "always": ["src/auth/**"] }'

class Stop extends Error {
  constructor(text, code = 1) {
    super(text)
    this.code = code
  }
}
const say = text => console.log(text)
const line = s => String(s).replace(/\s+/g, ' ').trim()
const sleep = ms => new Promise(r => setTimeout(r, ms))
const readJson = file => JSON.parse(readFileSync(file, 'utf8'))
const plural = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`

function run(cmd, args, { cwd, input, env } = {}) {
  return new Promise(done => {
    const p = spawn(cmd, args, { cwd, windowsHide: true, env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', ...env } })
    const [out, err] = [[], []]
    p.stdout.on('data', d => out.push(d))
    p.stderr.on('data', d => err.push(d))
    p.stdin.on('error', () => {})
    p.on('error', e => done({ code: 127, out: '', err: e.message }))
    p.on('close', code => done({ code: code ?? 1, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() }))
    p.stdin.end(input)
  })
}

// ---- the repository ----

const PLAIN = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-relative', '--src-prefix=a/', '--dst-prefix=b/']

class Repo {
  static async open(dir = process.cwd()) {
    const r = new Repo()
    r.top = dir
    const at = await r.tryGit('rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir')
    if (at.code !== 0) throw new Stop('This is not a git repository.', 2)
    ;[r.top, r.common] = at.out.trim().split(/\r?\n/)
    r.store = join(r.common, 'land')
    mkdirSync(join(r.store, 'queue'), { recursive: true })
    r.branch = (await r.tryGit('symbolic-ref', '--short', '-q', 'HEAD')).out.trim()
    const head = (await r.tryGit('ls-remote', '--symref', 'origin', 'HEAD')).out
    r.main = /^ref: refs\/heads\/(\S+)/m.exec(head)?.[1] ?? 'main'
    r.target = `refs/remotes/origin/${r.main}`
    return r
  }
  tryGit(...args) {
    return run('git', ['-c', 'core.quotepath=off', ...args], { cwd: this.top })
  }
  async git(...args) {
    const r = await this.tryGit(...args)
    if (r.code !== 0) throw new Stop(`git ${args[0]} failed: ${line(r.err || r.out).slice(-400)}`)
    return r.out.trim()
  }
  show(ref, path) {
    return this.tryGit('show', `${ref}:${path}`).then(r => (r.code === 0 ? r.out : undefined))
  }
  async fetch() {
    const spec = `+refs/heads/${this.main}:${this.target}`
    // In a shallow clone a merge can't tell what is old and could bring back code that main removed.
    const deep = (await this.git('rev-parse', '--is-shallow-repository')) === 'true' ? ['--unshallow'] : []
    const get = () => this.tryGit('fetch', '--no-tags', ...deep, 'origin', spec)
    const first = await get()
    if (first.code === 0) return
    await sleep(1000) // another worktree was fetching the same branch
    const again = await get()
    if (again.code !== 0) throw new Stop(`Could not fetch ${this.main}: ${line(again.err).slice(-300)}`)
  }
  /** The rules as main has them. A change can't bring its own. */
  async rules() {
    const text = await this.show(this.target, RULES)
    if (text === undefined) throw new Stop(`Landing is off here: ${this.main} has no ${RULES}. The person turns it on by putting one there, for example:\n${EXAMPLE}\nchecks run in the worktree; ci is a GitHub Actions workflow that runs on push to land/**; nothing may be skipped for the paths in always.`, 2)
    let c
    try {
      c = JSON.parse(text)
    } catch (e) {
      throw new Stop(`${RULES} on ${this.main} is not valid JSON: ${e.message}`, 2)
    }
    const { checks = {}, ci = '', always = [], minutes = 30, lanes: given, ...other } = c
    const { lanes, bad: wrong } = readLanes(given)
    const bad =
      Object.keys(other).length > 0 ? `it doesn't know ${Object.keys(other).join(', ')}`
      : Object.entries(checks).some(([k, v]) => !/^[\w-]+$/.test(k) || /^(?:review|ci|all|quick-.*)$/.test(k) || typeof v !== 'string') ? 'checks is a list of names and commands'
      : typeof ci !== 'string' || (ci !== '' && !/^[\w.-]+\.ya?ml$/.test(ci)) ? 'ci is the file name of a workflow'
      : !Array.isArray(always) || always.some(a => typeof a !== 'string') ? 'always is a list of paths'
      : !(minutes > 0) ? 'minutes is a number'
      : wrong ? wrong
      : ci === '' && Object.keys(checks).length === 0 ? 'it names no checks and no ci, so nothing would be tested'
      : ''
    if (bad) throw new Stop(`${RULES} on ${this.main} can't be used: ${bad}.`, 2)
    return { checks, ci, always, minutes, lanes }
  }
}

/** A name for files and refs, different for "a/b" and "a-b". */
const slugOf = branch => {
  let h = 0
  for (const c of branch) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0
  return `${branch.replace(/[^\w.-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 60)}-${h.toString(36)}`
}

/** What is known about one branch: its reviews, tries and outcome. Kept in the git folder, shared by all worktrees. */
class Change {
  constructor(repo) {
    this.slug = slugOf(repo.branch)
    this.file = join(repo.store, `${this.slug}.json`)
    this.path = name => join(repo.store, `${this.slug}.${name}`)
    this.is = { branch: repo.branch, reviews: [], fails: 0, failed: [], passed: {}, ...(existsSync(this.file) ? readJson(this.file) : {}) }
  }
  save(what) {
    Object.assign(this.is, what)
    writeFileSync(this.file, JSON.stringify(this.is, null, 2))
  }
}

// ---- what a change may not do ----

async function filesIn(repo, base, head) {
  const parts = (await repo.git('diff', '--name-status', '-M', '-z', '--no-relative', base, head)).split('\0').filter(Boolean)
  const out = []
  while (parts.length > 0) {
    const how = parts.shift()[0]
    const was = parts.shift()
    out.push({ how, was, path: how === 'R' || how === 'C' ? parts.shift() : was })
  }
  return out
}

/** Tests that check less than on main, unless the change itself explains it. */
async function weaker(repo, base, head, files) {
  const hits = []
  for (const f of files) {
    if (f.how === 'A' || f.how === 'C') continue
    const isLost = f.how === 'D' || (f.how === 'R' && isTest(f.was) && !isTest(f.path))
    const path = isLost ? f.was : f.path
    if (!isTest(path) && !CONFIG_FILE.test(path) && !path.endsWith('.rs')) continue
    for (const finding of judge(path, await repo.show(base, f.was), isLost ? undefined : await repo.show(head, path))) hits.push({ path, finding })
  }
  if (hits.length === 0) return []
  const all = readDiff(await repo.git('diff', '-U0', '-M', ...PLAIN, base, head))
  const left = []
  for (const h of hits) {
    const changed = all.filter(c => c.path !== h.path)
    const look = candidates(h.finding, changed)
    const found = look.length === 0 ? '' : (await repo.tryGit('grep', '-hwoF', ...look.flatMap(w => ['-e', w]), head, '--', ...PROGRAM)).out
    const used = new Set(found.split(/\r?\n/).map(l => l.trim()))
    if (!isExplained(h.path, h.finding, changed, name => used.has(name))) left.push(`${h.finding.what} (${h.path})`)
  }
  return left
}

/** Free and quick, so it runs before the review and again on what main made of the change. */
async function gate(repo, rules, base, head, skip, isUndo) {
  const files = await filesIn(repo, base, head)
  if (files.length === 0) throw new Stop(`Nothing to land: ${repo.branch} holds nothing that ${repo.main} doesn't have.`)
  const paths = [...new Set(files.flatMap(f => [f.path, f.was]))]
  const own = paths.filter(p => p === RULES || (rules.ci !== '' && p === `.github/workflows/${rules.ci}`))
  if (own.length > 0) throw new Stop(`Not landed: this changes ${own.join(' and ')}, the checks it would have to pass. That goes in by the person's hand. Take it out of this change, or park it and tell them.`)
  const weak = isUndo ? [] : await weaker(repo, base, head, files) // an undo takes the tests of the change out with it
  if (weak.length > 0) throw new Stop(`Not landed: tests check less than on ${repo.main}.\n${weak.slice(0, 8).map(w => `- ${w}`).join('\n')}\nPut them back and fix the code. If a test itself is wrong, park the change and tell the person which one and why: only they can put it in.`)
  const added = (await repo.git('diff', '-U0', ...PLAIN, base, head)).split('\n').filter(l => /^\+(?!\+\+ )/.test(l)).join('\n')
  const keys = [...new Set(secretsIn(added).map(s => s.kind))]
  if (keys.length > 0) throw new Stop(`Not landed: the change holds what looks like a key (${keys.join(', ')}). Take it out of every commit of the branch; if it was real and has been pushed before, tell the person to replace it.`)
  const strict = paths.filter(p => rules.always.some(g => matches(g, p)))
  if (skip.size > 0 && strict.length > 0) throw new Stop(`Nothing can be skipped for ${strict.slice(0, 3).join(', ')}: ${RULES} says so. Run it again without --skip. What fails on ${repo.main} too is fixed there first, in a change of its own.`)
}

// ---- review ----

const count = async (repo, ...range) => (await repo.git('log', '--no-merges', '--format=', '--numstat', ...range)).split('\n').reduce((n, l) => n + l.split('\t').slice(0, 2).reduce((m, x) => m + (Number(x) || 0), 0), 0)

/** One review per change; says for the commit what came of it. A fix isn't reviewed again, unless it outgrew what was reviewed. */
async function reviewed(repo, change, base, head, { setting, answer, isSkipped }) {
  const { reviews } = change.is
  const reviewer = parse(setting)
  const messages = await repo.git('log', '--reverse', '--no-merges', '--format=%B', `${base}..${head}`)
  const [note, out] = [change.path('review.md'), change.path('findings.json')]
  const { pending } = change.is
  if (pending && existsSync(out)) {
    let got
    try {
      got = readJson(out)
    } catch {
      got = {}
    }
    rmSync(out)
    if (got.head !== pending.head || !Array.isArray(got.findings)) throw new Stop(`The review in ${out} doesn't fit: it has to be JSON with "head": "${pending.head}" and a list "findings". Have the reviewer write it again, then run this again.`, 3)
    reviews.push({ by: 'same model, fresh session', head: pending.head, size: pending.size, findings: got.findings.filter(f => f && typeof f === 'object') })
    change.save({ reviews, pending: undefined })
  }
  /** Findings are shown first; an answer counts from the next run on. */
  const settle = r => {
    if (r.findings.length === 0 || r.answer) return
    if (r.isShown && answer) r.answer = line(answer)
    r.isShown = true
    change.save({ reviews })
    if (r.answer) return
    throw new Stop(`The review (${r.by}) found ${plural(r.findings.length, 'problem')}:\n${r.findings.map((f, i) => `${i + 1}. ${f.file ?? '?'}: ${line(f.what ?? '')} ${line(f.why ?? '')}\n   ${line(f.quote ?? '').slice(0, 160)}`).join('\n')}\nCheck each one. Fix and commit what is real, then run this again with --answer "<what you did about each>". No second review follows a fix that is smaller than the change.`)
  }
  const last = reviews.at(-1)
  if (last) settle(last)
  const grown = last === undefined ? Infinity : await count(repo, `${last.head}..${head}`, `^${repo.target}`)
  if (!isSkipped && (last === undefined || grown > Math.max(40, last.size))) {
    if (reviews.length >= REVIEWS) throw new Stop(`Not landed: after ${REVIEWS} reviews the change grew past what was reviewed again (${grown} lines). Park it, or land it in smaller parts.`)
    const size = await count(repo, `${base}..${head}`)
    if (reviewer.kind === 'same') {
      rmSync(out, { force: true })
      writeFileSync(note, brief({ top: repo.top, base, head, out, messages }))
      change.save({ pending: { base, head, size } })
      throw new Stop(`Review first. Start one fresh subagent on your own model, tell it only this, and run the same command again when it is done:\nRead ${note} and do what it says.`, 3)
    }
    if (reviewer.kind === 'agy') {
      const low = p => p.replaceAll('\\', '/').toLowerCase()
      if (auditSettings().skip.some(s => [repo.top, repo.common].some(p => low(p).includes(low(s))))) throw new Stop('This folder is on the skip list in cross-audit.json, so its code may not go to that provider. Use --reviewer same.')
    }
    const files = (await filesIn(repo, base, head)).map(f => ({ ...f, may: sendable(f) }))
    const sent = files.filter(f => f.may.diff)
    const whole = {}
    let room = 300_000
    for (const f of sent) {
      const text = f.how === 'A' || f.how === 'D' || !f.may.whole ? undefined : await repo.show(head, f.path)
      if (text === undefined || text.length > room || text.includes('\0')) continue
      whole[f.path] = text
      room -= text.length
    }
    const patch = sent.length === 0 ? '' : await repo.git('diff', '-M', ...PLAIN, base, head, '--', ...new Set(sent.flatMap(f => [f.was, f.path])))
    if (patch.length > 240_000) throw new Stop(`The diff is too long for one review by ${reviewer.name} (${Math.round(patch.length / 1000)}k characters). Land it in smaller parts, or use --reviewer same.`)
    say(`Review by ${reviewer.name} ...`)
    const r = patch === '' ? { findings: [] } : await review(reviewer, { patch, messages, whole })
    if (r.error) throw new Stop(`${reviewer.name} gave no review: ${r.error}\nNothing was counted against the change. Run it again with --reviewer same, or park it.`)
    reviews.push({ by: reviewer.name, head, size, findings: r.findings, ...(files.length > sent.length ? { unseen: files.length - sent.length } : {}) })
    change.save({ reviews })
  }
  const now = reviews.at(-1)
  if (now === undefined) return undefined
  settle(now)
  const total = reviews.reduce((n, r) => n + r.findings.length, 0)
  return `${now.by}, ${total === 0 ? 'nothing found' : `${total} found: ${reviews.map(r => r.answer).filter(Boolean).join(' / ')}`}${now.unseen ? ` (${plural(now.unseen, 'file')} not shown to it)` : ''}`
}

// ---- the queue: one landing at a time on this computer. Between computers, git's push decides. ----

const BEAT = 10_000
async function queue(repo, slug) {
  const [dir, front] = [join(repo.store, 'queue'), join(repo.store, 'front')] // tickets give the order; the file `front` says whose turn it is
  const mine = `${String(Date.now()).padStart(15, '0')}-${process.pid}-${slug}`
  const isLive = name => {
    try {
      if (Date.now() - statSync(join(dir, name)).mtimeMs > 9 * BEAT) return false
      process.kill(Number(name.split('-')[1]), 0)
      return true
    } catch (e) {
      return e.code === 'EPERM'
    }
  }
  const others = () => readdirSync(dir).filter(n => n !== mine && (isLive(n) || rmSync(join(dir, n), { force: true }))).sort()
  if (others().some(n => n.endsWith(`-${slug}`))) throw new Stop('This branch is landing already, in another process.')
  writeFileSync(join(dir, mine), repo.branch)
  const beat = setInterval(() => {
    try {
      utimesSync(join(dir, mine), new Date(), new Date())
    } catch {}
  }, BEAT)
  const holder = () => {
    try {
      return readFileSync(front, 'utf8')
    } catch {
      return undefined
    }
  }
  const leave = () => {
    clearInterval(beat)
    if (holder() === mine) rmSync(front, { force: true })
    rmSync(join(dir, mine), { force: true })
  }
  process.on('exit', leave)
  let told = ''
  for (;;) {
    const ahead = others().filter(n => n < mine)
    if (ahead.length === 0) {
      try {
        writeFileSync(front, mine, { flag: 'wx' }) // only one can make it, however close two start
        return leave
      } catch (e) {
        if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e
      }
      const who = holder() // empty for the moment it takes to write it
      if (who ? !isLive(who) : who === '' && Date.now() - statSync(front, { throwIfNoEntry: false })?.mtimeMs > 9 * BEAT) rmSync(front, { force: true })
      else await sleep(500)
      continue
    }
    if (told !== ahead[0]) say(`In the queue behind ${ahead.length === 1 ? 'one other change' : `${ahead.length} other changes`} ...`)
    told = ahead[0]
    await sleep(500)
  }
}

// ---- checks ----

const running = new Set()
function kill(p) {
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true })
  else
    try {
      process.kill(-p.pid, 'SIGKILL') // the shell and all it started
    } catch {}
}
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]])
  process.on(signal, () => {
    for (const p of running) kill(p)
    process.exit(code)
  })

/** What a failure looks like when the machine, the network or a time limit may be behind it. It only earns the same check once more, never a pass. */
const MACHINE = /\b(?:ETIMEDOUT|ECONNRESET|EAI_AGAIN|ENETUNREACH|ENOTFOUND|ENOSPC)\b|could not resolve host|connection (?:reset by peer|timed out)|TLS handshake timeout|network is unreachable|no space left on device|\b(?:502 Bad Gateway|503 Service Unavailable|504 Gateway|429 Too Many Requests)|rate limit exceeded|runner (?:has )?(?:lost communication|received a shutdown signal)|timed out after \d+ ?m?s|exceeded timeout of \d+/i
const tail = (text, n = 40) => text.trimEnd().split(/\r?\n/).slice(-n).map(l => l.slice(0, 400)).join('\n')

async function check(repo, change, name, command, minutes, env) {
  const file = change.path(`${name}.log`)
  const log = openSync(file, 'w')
  const t0 = Date.now()
  let isLate = false
  const code = await new Promise(done => {
    const p = spawn(command, { cwd: repo.top, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', log, log], env: { ...process.env, ...env } })
    running.add(p)
    const timer = setTimeout(() => ((isLate = true), kill(p)), minutes * 60_000)
    const end = c => (clearTimeout(timer), running.delete(p), done(c))
    p.on('error', () => end(127))
    p.on('close', c => end(c ?? 1))
  })
  closeSync(log)
  const text = readFileSync(file, 'utf8')
  say(`${name}: ${isLate ? `stopped after ${plural(minutes, 'minute')}` : code === 0 ? 'passed' : 'failed'} (${Math.round((Date.now() - t0) / 1000)} s)`)
  return code === 0 ? undefined : { name, text: `${tail(text)}\nAll of it: ${file}`, isLate }
}

/** `gh api` for the repository on GitHub that origin is. */
async function github(repo) {
  const url = await repo.git('remote', 'get-url', 'origin')
  const name = /github\.com[:/]+([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url)?.[1] ?? process.env.LAND_REPO
  if (!name) throw new Stop(`"ci" in ${RULES} needs a repository on GitHub; origin is ${url.replace(/\/\/[^@/]*@/, '//')}.`, 2)
  return (path, ...more) => run('gh', ['api', `repos/${name}/${path}`, ...more], { cwd: repo.top })
}

/** Runs the workflow on exactly this commit, on a branch of its own, and waits. */
async function ci(repo, rules, sha, change, again, mayRepeat = () => false) {
  const api = await github(repo)
  if (again) {
    const r = await api(`actions/runs/${again}/rerun-failed-jobs`, '-X', 'POST')
    if (r.code !== 0) throw new Stop(`GitHub didn't run it a second time: ${line(r.err).slice(-300)}`)
  }
  const ref = `refs/heads/land/${change.slug}-${sha.slice(0, 8)}`
  await repo.git('push', '--quiet', 'origin', `${sha}:${ref}`)
  try {
    say(`${rules.ci}: running on GitHub ...`)
    const t0 = Date.now()
    let misses = 0
    for (;;) {
      const r = await api(`actions/workflows/${rules.ci}/runs?head_sha=${sha}&event=push`)
      const found = r.code === 0 ? JSON.parse(r.out).workflow_runs?.find(w => w.conclusion !== 'skipped' && !(w.conclusion === 'cancelled' && w.head_branch !== ref.slice(11)) && (!again || w.run_attempt > 1)) : undefined
      misses = r.code === 0 ? 0 : misses + 1
      const waited = (Date.now() - t0) / 60_000
      if (misses >= 8) throw new Stop(`GitHub didn't answer: ${line(r.err).slice(-300)}\nNothing was counted against the change. Run it again later, or park it.`)
      if (found?.status === 'completed') {
        const took = `${Math.round(waited)} min`
        if (found.conclusion === 'success') return void say(`${rules.ci}: passed (${took})`)
        const isNew = () => change.save({ candidate: undefined }) // the next try is a new commit, or GitHub would show this run again
        if (found.conclusion === 'cancelled') isNew()
        if (found.conclusion === 'cancelled') throw new Stop(`${rules.ci} was cancelled on GitHub: ${found.html_url}\nNothing was counted against the change. Run it again.`)
        say(`${rules.ci}: failed (${took})`)
        const jobs = JSON.parse((await api(`actions/runs/${found.id}/jobs?per_page=100`)).out || '{}').jobs?.filter(j => j.conclusion === 'failure') ?? []
        const log = jobs.length > 0 ? tail((await api(`actions/jobs/${jobs[0].id}/logs`)).out.replace(/^\S+Z /gm, '')) : ''
        const bad = { name: 'ci', id: found.id, text: `${jobs.map(j => j.name).join(', ')}\n${log}\nAll of it: ${found.html_url}` }
        if (!again && mayRepeat(bad)) {
          again = found.id
          if ((await api(`actions/runs/${again}/rerun-failed-jobs`, '-X', 'POST')).code === 0) continue
          isNew()
          throw new Stop(`The failed jobs can't be run again from here: ${found.html_url}\nNothing was counted against the change. Run this again.`)
        }
        isNew()
        // What main itself fails is for main to fix; it is never a pass for this change.
        const under = await api(`actions/workflows/${rules.ci}/runs?head_sha=${await repo.git('rev-parse', `${sha}^`)}&branch=${encodeURIComponent(repo.main)}`)
        const onMain = under.code === 0 ? JSON.parse(under.out).workflow_runs?.[0] : undefined
        return { ...bad, redMain: onMain?.conclusion === 'failure' ? onMain.html_url : undefined }
      }
      if (!found && waited > 4) throw new Stop(`${rules.ci} didn't start on GitHub. It has to run on push to land/**, and be on ${repo.main} that way. Nothing was counted against the change.`)
      if (waited > rules.minutes + 30) throw new Stop(`${rules.ci} is still not done after ${Math.round(waited)} minutes: ${found?.html_url ?? ''}. Run it again later.`)
      await sleep(Number(process.env.LAND_POLL_MS ?? 15_000))
    }
  } finally {
    // Some cloud sessions may push but not delete; `land tidy` elsewhere takes it away.
    if ((await repo.tryGit('push', '--quiet', 'origin', `:${ref}`)).code !== 0) say(`The branch ${ref.slice(11)} is left on GitHub: it can't be deleted from here. land tidy on another computer does it.`)
  }
}

// ---- landing ----

/** One commit for the whole change, so undoing it is one revert. It says what was checked and what was not. */
async function commit(repo, change, { message, notes }) {
  const shas = (await repo.git('log', '--reverse', '--no-merges', '--format=%H', `${repo.target}..HEAD`)).split('\n').filter(Boolean)
  const trailers = []
  const bodies = []
  for (const sha of shas) {
    const text = await repo.git('show', '-s', '--format=%B', sha)
    if (text.startsWith('Parked: ')) continue
    const own = (await run('git', ['interpret-trailers', '--parse'], { cwd: repo.top, input: `${text}\n` })).out.trim().split(/\r?\n/).filter(l => l !== '' && !l.startsWith('Land-'))
    trailers.push(...own)
    const at = text.lastIndexOf('\n\n')
    bodies.push(at > 0 && text.slice(at).trim().split(/\r?\n/).every(l => own.includes(l) || l.startsWith('Land-')) ? text.slice(0, at) : text)
  }
  const [first = repo.branch, ...rest] = bodies
  const subjects = rest.map(b => `- ${b.split('\n')[0]}`)
  const text = [message ? [message, first.split('\n').slice(1).join('\n').trim()].filter(Boolean).join('\n\n') : first, ...(subjects.length > 0 ? [subjects.join('\n')] : []), [...new Set([...trailers, ...notes])].join('\n')].join('\n\n')
  const [tree, base] = [await repo.git('rev-parse', 'HEAD^{tree}'), await repo.git('rev-parse', repo.target)]
  const had = change.is.candidate
  if (had?.tree === tree && had.base === base && had.text === text) return had.sha // started before and interrupted: its CI run still counts
  const [name, mail] = shas.length > 0 ? (await repo.git('show', '-s', '--format=%an%n%ae', shas[0])).split('\n') : []
  const sign = (await repo.tryGit('config', '--type=bool', 'commit.gpgsign')).out.trim() === 'true' ? ['-S'] : []
  const made = await run('git', ['commit-tree', ...sign, tree, '-p', base], { cwd: repo.top, input: `${text}\n`, env: name ? { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: mail } : {} })
  if (made.code !== 0) throw new Stop(`git commit-tree failed: ${line(made.err)}`)
  const sha = made.out.trim()
  change.save({ candidate: { sha, tree, base, text } })
  return sha
}

/** The pushed copy of a parked change goes once all of it has landed. */
async function unpark(repo, change, head) {
  const { copy } = change.is
  if (!copy || (await repo.tryGit('fetch', '--no-tags', 'origin', `refs/heads/${copy}`)).code !== 0) return
  if ((await repo.tryGit('merge-base', '--is-ancestor', 'FETCH_HEAD', head)).code === 0) await repo.tryGit('push', '--quiet', 'origin', `:refs/heads/${copy}`)
  change.save({ copy: undefined })
}

const isDirty = async (repo, ...how) => (await repo.git('status', '--porcelain', ...how)) !== ''

async function go(repo, o) {
  if (repo.branch === '' || repo.branch === repo.main) throw new Stop(`You are on ${repo.branch || 'no branch'}. Put the change on a branch of its own: land start <name>.`, 2)
  if (await isDirty(repo)) throw new Stop('There are uncommitted or untracked files here. Commit what belongs to the change and remove the rest, so that what is checked is what lands.')
  await repo.fetch()
  let rules = await repo.rules()
  const change = new Change(repo)
  const t0 = Date.now()
  const every = () => [...Object.keys(rules.checks), ...(rules.ci ? ['ci'] : [])]
  const pick = async from => (rules.lanes ? pickLane(repo, rules, from, o.undo ? 'an undo' : o.full && line(o.full)) : undefined)
  const base = await repo.git('merge-base', repo.target, 'HEAD')
  let lane = await pick(base)
  const known = () => ['review', ...(lane?.name === 'quick' ? lane.checks.map(c => `quick-${c}`) : every())]
  const named = (o.skip ?? '').split(',').map(s => s.trim()).filter(Boolean)
  const wrong = named.filter(s => s !== 'all' && !known().includes(s) && !every().includes(s) && !(s.startsWith('quick-') && rules.lanes?.quick[s.slice(6)]))
  if (wrong.length > 0) throw new Stop(`There is no check called ${wrong.join(', ')}. There are: ${known().join(', ')}.`, 2)
  const skipped = () => new Set(named.includes('all') ? known() : named)
  let skip = skipped()
  const why = line(o.why ?? '')
  if (skip.size > 0 && why === '') throw new Stop('Say in one line why it can be skipped: --why "...". It goes into the commit.', 2)
  const fixes = o.fixes && (await repo.git('rev-parse', '--verify', '--quiet', '--end-of-options', `${o.fixes}^{commit}`))
  const { fails, failed } = change.is
  // A check that isn't run any more (the change has moved to another lane) holds nothing up.
  if (fails >= TRIES && !failed.every(f => skip.has(f) || !known().includes(f)))
    throw new Stop(`Both tries are used up; the last failure was ${failed.join(', ')}. Don't start a third. Decide now:\n- land park "<what is left>" keeps it for later\n- land drop "<why>" leaves it\n- the failure has nothing to do with this change (it fails on ${repo.main} too): --skip ${failed.join(',')} --why "<how you know>"`)

  await gate(repo, rules, base, 'HEAD', skip, o.undo)
  const isPersons = () => lane?.name === 'person' && !o.undo
  const hand = () => new Stop(`Not landed: a person decides on ${lane.why} (lanes.person in ${RULES}). Push it with land park "<what it does and how you tested it>", and open a pull request from that branch.`)
  if (isPersons()) throw hand()
  if (lane) say(`Lane: ${lane.name} (${lane.why})`)
  let head = await repo.git('rev-parse', 'HEAD')
  const setting = o.reviewer ?? (existsSync(USER) ? readJson(USER).reviewer : undefined) ?? 'same'
  // What a review already found has to be answered, whatever is skipped.
  const verdict = await reviewed(repo, change, base, head, { setting, answer: o.answer, isSkipped: skip.has('review') || o.undo !== undefined || (lane?.name === 'quick' && rules.lanes.level === 'throwaway') })

  const leave = await queue(repo, change.slug)
  try {
    for (let round = 1; round <= ROUNDS; round++) {
      await repo.fetch()
      rules = await repo.rules()
      if ((await repo.git('rev-parse', 'HEAD')) !== head || (await isDirty(repo))) throw new Stop('This branch changed while it waited to land. Run this again, so that what was looked at is what goes in.')
      if ((await repo.tryGit('merge-base', '--is-ancestor', repo.target, 'HEAD')).code !== 0) {
        const m = await repo.tryGit('merge', '--no-edit', '-m', `Merge ${repo.main} into ${repo.branch}`, repo.target)
        if (m.code !== 0) {
          const both = await repo.git('diff', '--name-only', '--diff-filter=U')
          await repo.tryGit('merge', '--abort')
          throw new Stop(both ? `${repo.main} changed the same lines: ${both.split('\n').join(', ')}. Run git merge origin/${repo.main}, settle them, commit, and run this again.` : `Merging ${repo.main} failed: ${line(m.err || m.out).slice(-300)}`)
        }
      }
      lane = await pick(repo.target) // main may have gone red, or its rules have changed, while this waited
      if (isPersons()) throw hand()
      skip = skipped()
      await gate(repo, rules, repo.target, 'HEAD', skip, o.undo)
      head = await repo.git('rev-parse', 'HEAD')
      const tree = await repo.git('rev-parse', 'HEAD^{tree}')
      const ran = known().filter(k => k !== 'review' && !skip.has(k))
      /** What isn't counted as a try has an end as well: twice for a change. */
      const isFree = () => (change.is.repeats ?? 0) < TRIES && (change.save({ repeats: (change.is.repeats ?? 0) + 1 }), true)
      const mayRepeat = f => {
        if (!MACHINE.test(f.text) || !isFree()) return false
        say(`${f.name}: that may be the network, the machine or a time limit. Running it again on the same files; no try is used up.`)
        return true
      }
      const fail = f => {
        if (o.undo) throw new Stop(`Undoing ${o.undo.slice(0, 9)} doesn't make the checks pass: ${f.name} failed.\n${f.text}\nNothing went in. Tell the person: what fails, since which change, and what you tried.`)
        if (f.redMain && isFree()) throw new Stop(`Not landed: ${f.name} failed.\n${f.text}\n${repo.main} fails too, without this change: ${f.redMain}. Nothing was counted. If it is the same failure, fix ${repo.main} first in a change of its own, then run this again; if yours is another, fix that.`)
        const n = change.is.fails + 1
        change.save({ fails: n, failed: [f.name], passed: change.is.passed })
        const next = n < TRIES ? `One try left. If your change broke it, fix it, commit, and run this again. If it has nothing to do with your change, add --skip ${f.name} --why "<how you know>".` : `That was the last try. Run land park "<what is left>" or land drop "<why>", or, if it fails on ${repo.main} too, --skip ${f.name} --why "<how you know>".`
        const open = lane?.open ?? 0
        const maybe = open > 0 && lane.name === 'full' ? `${plural(open, 'change')} went into ${repo.main} since its last full run, so this may not be yours: land sweep tells.\n` : lane?.name === 'quick' ? 'If it is the quick check that is out of date, --full "<why>" runs the full ones instead.\n' : ''
        throw new Stop(`Not landed: ${f.name} failed.\n${f.text}\n${maybe}${next} Don't change a test to get past it.`)
      }
      for (const name of ran.filter(n => n !== 'ci')) {
        if (change.is.passed[name] === tree) continue // the same files passed it before
        const quick = lane?.name === 'quick' ? rules.lanes.quick[name.slice(6)] : undefined
        if (quick) writeFileSync(change.path('files.txt'), `${lane.paths.join('\n')}\n`)
        const run = () => check(repo, change, name, quick?.run ?? rules.checks[name], rules.minutes, quick && { LAND_FILES: change.path('files.txt') })
        let bad = await run()
        if (bad && !bad.isLate && mayRepeat(bad)) bad = await run()
        if (bad) fail(bad)
        change.save({ passed: { ...change.is.passed, [name]: tree } })
      }
      if ((await repo.git('rev-parse', 'HEAD')) !== head || (await isDirty(repo, '--untracked-files=no'))) throw new Stop('Files changed here while the checks ran, so they say nothing about the change. Commit or undo that, and run this again.')
      const notes = [
        ...(verdict ? [`Land-Review: ${verdict}`] : []),
        `Land-Checks: ${ran.length > 0 ? ran.map(k => (k === 'ci' ? rules.ci : k)).join(', ') : 'none'}`,
        ...(lane ? [`Land-Lane: ${lane.name} (${lane.why})${lane.name === 'quick' ? `, ${Math.round((Date.now() - t0) / 1000)} s` : ''}`] : []),
        ...(o.undo ? [`Land-Undoes: ${o.undo}`] : []),
        ...(fixes ? [`Land-Fixes: ${fixes}`] : []),
        ...(skip.size > 0 ? [`Land-Skipped: ${[...skip].join(', ')} (${why})`] : []),
      ]
      const sha = await commit(repo, change, { message: o.message && line(o.message), notes })
      if (ran.includes('ci')) {
        const bad = await ci(repo, rules, sha, change, undefined, mayRepeat)
        if (bad) fail(bad)
      }
      // Its parent is the main it was checked on: if another computer landed something meanwhile, git refuses this push.
      const pushed = await repo.tryGit('push', '--quiet', 'origin', `${sha}:refs/heads/${repo.main}`)
      await repo.fetch()
      if (pushed.code === 0 || (await repo.tryGit('merge-base', '--is-ancestor', sha, repo.target)).code === 0) {
        if ((await repo.git('rev-parse', 'HEAD')) === head) await repo.git('reset', '--soft', sha) // the same files, now as they are on main
        await unpark(repo, change, head)
        // What comes next on this branch is another change, with a review and tries of its own.
        change.save({ landed: sha, reviews: [], pending: undefined, fails: 0, repeats: 0, failed: [], candidate: undefined, parked: undefined, dropped: undefined })
        for (const f of readdirSync(repo.store)) if (f.startsWith(`${change.slug}.`) && f !== `${change.slug}.json`) rmSync(join(repo.store, f), { force: true })
        say(`Landed on ${repo.main} as ${sha.slice(0, 9)}: ${await repo.git('show', '-s', '--format=%s', sha)}`)
        for (const n of notes) say(n.replace('Land-', ''))
        return
      }
      if ((await repo.git('rev-parse', repo.target)) === (await repo.git('rev-parse', `${sha}^`))) throw new Stop(`${repo.main} refused the push: ${line(pushed.err).slice(-400)}`)
      say(`${repo.main} moved while this was checked; checking it on top of that ...`)
    }
    throw new Stop(`${repo.main} moved ${ROUNDS} times while this was checked. Run it again when it is quieter. Nothing was counted against the change.`)
  } finally {
    leave()
  }
}

// ---- lanes: quick changes go in on a few checks, and the full set looks at main later ----

const LOOK = 100
/** Main's commits back to the newest one the full checks passed on. `open` has the ones after it, newest first. */
async function mainState(repo, rules) {
  const want = [...Object.keys(rules.checks), ...(rules.ci ? [rules.ci] : [])]
  const swept = existsSync(join(repo.store, 'sweep.result')) ? readJson(join(repo.store, 'sweep.result')) : {}
  const log = (await repo.git('log', '--first-parent', `-${LOOK}`, '--format=%H%x1f%ct%x1f%s%x1f%(trailers:key=Land-Checks,valueonly,separator=%x2C)%x1e', repo.target)).split('\x1e').map(r => r.trim()).filter(Boolean)
  const runs = {}
  let isSilent = false
  if (rules.ci) {
    const r = await (await github(repo))(`actions/workflows/${rules.ci}/runs?per_page=100&status=completed`)
    isSilent = r.code !== 0
    for (const w of r.code === 0 ? (JSON.parse(r.out).workflow_runs ?? []) : []) if (['success', 'failure', 'timed_out'].includes(w.conclusion)) runs[w.head_sha] ??= w.conclusion === 'success'
  }
  const isGreen = (sha, checks) => {
    const ran = checks.split(',').map(s => s.trim())
    if (want.every(w => ran.includes(w)) || swept.good === sha) return true
    return Object.keys(rules.checks).length === 0 ? runs[sha] : runs[sha] === false ? false : undefined
  }
  const open = []
  let isRed
  for (const r of log) {
    const [sha, at, subject, checks] = r.split('\x1f')
    const green = swept.culprit && swept.tip === sha ? false : isGreen(sha, checks)
    isRed ??= green === undefined ? undefined : !green
    if (green) return { open, isRed, isKnown: true, isSilent: isSilent && open.length > 0, good: sha }
    open.push({ sha, at: Number(at) * 1000, subject, isBad: green === false, isLanded: checks !== '' })
  }
  return { open, isRed, isKnown: false, isSilent }
}

async function pickLane(repo, rules, base, asked) {
  const files = await filesIn(repo, base, 'HEAD')
  const paths = [...new Set(files.flatMap(f => [f.path, f.was]))]
  const lines = (await repo.git('diff', '--numstat', ...PLAIN, base, 'HEAD')).split('\n').reduce((n, l) => n + l.split('\t').slice(0, 2).reduce((m, x) => m + (Number(x) || 0), 0), 0)
  const state = await mainState(repo, rules)
  return { ...laneOf({ paths, lines, asked }, rules, state), paths, open: state.open.length }
}

async function showLane(repo, rules) {
  const lane = await pickLane(repo, rules, await repo.git('merge-base', repo.target, 'HEAD'))
  say(`${lane.name}: ${lane.why}`)
}

const UNDO = 'Undo '
/** Sweep and undo switch commits, so they stay out of the folder a person works in. */
async function ownFolder(repo) {
  const note = join(repo.store, 'sweep.folder') // which worktree and branch, for one that was stopped halfway
  const was = existsSync(note) ? readJson(note) : {}
  if (repo.branch === '' && was.top === repo.top) {
    await repo.git('checkout', '-q', '-f', was.branch)
    repo.branch = was.branch
  }
  const isLinked = lstatSync(join(repo.top, '.git')).isFile()
  const own = (await repo.git('log', '--format=%s', `${repo.target}..HEAD`)).split('\n').filter(s => s && !(was.top === repo.top && s.startsWith(UNDO)))
  if (isLinked && repo.branch !== '' && own.length === 0 && !(await isDirty(repo, '--untracked-files=no'))) writeFileSync(note, JSON.stringify({ top: repo.top, branch: repo.branch }))
  else
    throw new Stop('Run this in a worktree of its own that holds no work: land start sweep, install what the project needs, and run it there.', 2)
}

async function sweep(repo, rules) {
  await ownFolder(repo)
  const file = join(repo.store, 'sweep.result')
  const state = await mainState(repo, rules)
  if (state.open.length === 0) return say(`Nothing to check: the full set has passed on ${state.good.slice(0, 9)}, the newest commit.`)
  const change = { slug: 'sweep', path: n => join(repo.store, `sweep.${n}`), save() {} }
  const full = async (sha, again, only) => {
    for (const [name, command] of Object.entries(rules.checks)) {
      if (only && only !== name) continue
      await repo.git('checkout', '-q', '-f', '--detach', sha)
      const bad = await check(repo, change, name, command, rules.minutes)
      if (bad) return bad
    }
    return rules.ci && (!only || only === 'ci') ? ci(repo, rules, sha, change, again) : undefined
  }
  const list = state.open
  const tip = list[0]
  const name = c => `${c.sha.slice(0, 9)} ${c.subject}`
  let culprit
  let first
  try {
    say(`Full checks on ${name(tip)}, which has ${plural(list.length, 'change')} that none has covered ...`)
    first = await full(tip.sha)
    const second = first && (await full(tip.sha, first.id)) // once more, so that a flaky test undoes nobody's work
    if (!second) {
      writeFileSync(file, JSON.stringify({ good: tip.sha }))
      new Change(repo).save({ landed: await repo.git('rev-parse', repo.branch) }) // done with: land tidy takes the worktree
      return say(first ? `Passed the second time. ${first.name} is flaky, which hides real failures: the flaky-test skill is for that.\n${first.text}` : `Passed: ${plural(list.length, 'change')} covered.`)
    }
    first = second
    let [bad, good] = [0, list.length]
    if (!state.isKnown) {
      if (list.length > 1 ? await full(list.at(-1).sha, undefined, first.name) : true) throw new Stop(`${repo.main} fails, and no commit is known that passed: it failed already at ${name(list.at(-1))}. Nothing to undo. Fix it, or tell the person.\n${first.text}`)
      good = list.length - 1
    }
    while (good - bad > 1) {
      const mid = (bad + good) >> 1
      if (list[mid].isBad || (await full(list[mid].sha, undefined, first.name))) bad = mid
      else good = mid
    }
    culprit = list[bad]
  } finally {
    await repo.git('checkout', '-q', '-f', repo.branch)
  }
  writeFileSync(file, JSON.stringify({ tip: tip.sha, culprit: culprit.sha, subject: culprit.subject, failed: first.name, isLanded: culprit.isLanded }))
  throw new Stop(`${repo.main} fails its full checks since ${name(culprit)}.\n${first.text}\nUntil this is settled, every change gets the full checks.\n- You see the cause and it is small: fix it on a branch of its own and land it with --fixes ${culprit.sha.slice(0, 9)}. One try.\n- ${culprit.isLanded ? 'Otherwise: land undo, here. The work stays in its commit.' : "Otherwise tell the person. It didn't come in through land, so it isn't yours to take out."}`)
}

async function undo(repo, rules) {
  const file = join(repo.store, 'sweep.result')
  const { culprit, subject, failed, isLanded } = existsSync(file) ? readJson(file) : {}
  if (!culprit) throw new Stop('Nothing to undo: land sweep has to find the change first.', 2)
  if (!(await mainState(repo, rules)).isRed) throw new Stop(`${repo.main} has changed since that sweep and isn't known to fail. Run land sweep again.`)
  if (!isLanded) throw new Stop(`${culprit.slice(0, 9)} didn't come in through land, so a person put it there. Tell them; it isn't yours to take out.`)
  await ownFolder(repo)
  await repo.git('reset', '-q', '--hard', repo.target)
  if ((await repo.tryGit('revert', '--no-commit', culprit)).code !== 0) {
    await repo.tryGit('revert', '--abort')
    await repo.git('reset', '-q', '--hard', repo.target)
    throw new Stop(`${culprit.slice(0, 9)} can't be taken out by itself: later changes build on it. Fix it with --fixes ${culprit.slice(0, 9)}, or tell the person.`)
  }
  await repo.git('commit', '-q', '--no-verify', '-m', `${UNDO}"${subject}"\n\nThe full checks fail since it went in: ${failed}.`)
  try {
    await go(repo, { undo: culprit })
  } catch (e) {
    await repo.tryGit('reset', '-q', '--hard', repo.target) // so that it can simply be run again
    throw e
  }
  rmSync(file, { force: true })
  say(`Its work is still in ${culprit.slice(0, 9)}. Tell the person in one line what was undone and why.`)
}

async function showReport(repo, rules, days) {
  if (!(days > 0)) throw new Stop('land report [days]', 2)
  const log = (await repo.git('log', '--first-parent', `--since=${Math.ceil(days)} days ago`, `--format=%H%x1f%ct%x1f%s${['Checks', 'Lane', 'Undoes', 'Fixes'].map(k => `%x1f%(trailers:key=Land-${k},valueonly,separator=%x2C)`).join('')}%x1e`, repo.target)).split('\x1e').map(r => r.trim()).filter(Boolean)
  const commits = log.map(r => r.split('\x1f').map(s => s.trim())).map(([sha, at, subject, checks, lane, undoes, fixes]) => ({ sha, at: Number(at) * 1000, subject, checks, lane, undoes, fixes }))
  const runs = []
  if (rules.ci) {
    const api = await github(repo)
    const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
    for (let page = 1; page <= 10; page++) {
      const r = await api(`actions/workflows/${rules.ci}/runs?per_page=100&page=${page}&status=completed&created=%3E%3D${since}`)
      const got = r.code === 0 ? (JSON.parse(r.out).workflow_runs ?? []) : []
      runs.push(...got.map(w => ({ sha: w.head_sha, branch: w.head_branch ?? '', conclusion: w.conclusion, took: (Date.parse(w.updated_at) - Date.parse(w.run_started_at ?? w.created_at)) / 1000 })))
      if (got.length < 100) break
    }
  }
  const { open, isKnown } = await mainState(repo, rules)
  say(report({ commits, runs, open: isKnown ? open : [], days }))
}

// ---- the rest ----

async function begin(repo, name, from) {
  if (!name || (await repo.tryGit('check-ref-format', '--branch', name)).code !== 0) throw new Stop('land start <name>: a name that git takes for a branch.', 2)
  await repo.fetch()
  if (from) await repo.git('fetch', '--no-tags', 'origin', `+refs/heads/${from}:refs/remotes/origin/${from}`)
  const main = dirname(repo.common) // the first checkout, wherever this is called from
  const slug = slugOf(name)
  const path = join(dirname(main), `${basename(main)}-worktrees`, slug.replace(/-[^-]*$/, '') || slug.slice(1)) // a name in another script leaves only its number
  if (existsSync(path)) throw new Stop(`${path} is there already.`)
  await repo.git('worktree', 'add', '--no-track', '-b', name, path, from ? `refs/remotes/origin/${from}` : repo.target)
  rmSync(join(repo.store, `${slug}.json`), { force: true }) // an older branch of this name
  const change = new Change({ ...repo, branch: name })
  change.save({ made: path, ...(from?.startsWith('parked/') ? { copy: from } : {}) })
  say(`${path}\nWork there, on branch ${name}. Install what the project needs first.`)
}

async function end(repo, how, text, isLocal) {
  if (!text) throw new Stop(`land ${how} "<${how === 'park' ? 'what is left to do' : 'why'}>"`, 2)
  if (repo.branch === '' || repo.branch === repo.main) throw new Stop(`You are on ${repo.branch || 'no branch'}, not on a change.`, 2)
  const change = new Change(repo)
  if (how === 'drop') {
    change.save({ dropped: line(text) })
    return say(`Dropped. The branch ${repo.branch} stays; nothing was deleted.`)
  }
  if (await isDirty(repo)) throw new Stop('Commit what should be kept first.')
  await repo.fetch()
  // Every commit is pushed, so a key that a later one took out counts too.
  const added = (await repo.git('log', '-p', '-U0', '--format=%B', ...PLAIN, `${repo.target}..HEAD`)).split('\n').filter(l => !l.startsWith('-')).join('\n')
  if (!isLocal && secretsIn(added).length > 0) throw new Stop('Not pushed: the branch holds what looks like a key. Take it out, or park it with --local.')
  await repo.git('commit', '--allow-empty', '--no-verify', '-m', `Parked: ${line(text)}`)
  const name = `parked/${repo.branch}`
  if (!isLocal) await repo.git('push', '--quiet', 'origin', `HEAD:refs/heads/${name}`)
  change.save({ parked: line(text), ...(isLocal ? {} : { copy: name }) })
  say(isLocal ? `Parked here, on branch ${repo.branch}.` : `Parked as ${name}. To go on from any computer: land start <new name> --from ${name}`)
}

const states = repo => readdirSync(repo.store).filter(f => f.endsWith('.json') && !f.endsWith('.findings.json')).map(f => readJson(join(repo.store, f)))

/** A linked node_modules goes first: some ways to delete a folder follow the link and empty the real one. */
function unlink(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name)
    if (lstatSync(path).isSymbolicLink()) {
      if (e.name === 'node_modules') unlinkSync(path)
    } else if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') unlink(path)
  }
}

/** Branches made for a run on GitHub that nobody could take away: in main by now, or older than a day. */
async function leftovers(repo) {
  const all = (await repo.git('ls-remote', 'origin', 'refs/heads/land/*')).split('\n').map(l => l.split('\t')).filter(([sha, ref]) => ref && ref.endsWith(`-${sha.slice(0, 8)}`))
  if (all.length === 0) return
  await repo.fetch()
  let n = 0
  for (const [sha, ref] of all) {
    if ((await repo.tryGit('fetch', '--no-tags', 'origin', ref)).code !== 0) continue
    const age = Date.now() / 1000 - Number(await repo.git('show', '-s', '--format=%ct', sha))
    const isIn = (await repo.tryGit('merge-base', '--is-ancestor', sha, repo.target)).code === 0
    if ((isIn || age > 86_400) && (await repo.tryGit('push', '--quiet', `--force-with-lease=${ref}:${sha}`, 'origin', `:${ref}`)).code === 0) n++
  }
  if (n > 0) say(`Removed ${plural(n, 'leftover branch').replace(/hs$/, 'hes')} on GitHub.`)
}

async function tidy(repo) {
  await leftovers(repo)
  const here = realpathSync(process.cwd())
  let n = 0
  for (const s of states(repo)) {
    if (!s.made || !existsSync(s.made) || !(s.landed || s.dropped || s.parked)) continue
    const tree = Object.assign(new Repo(), { top: s.made })
    const real = realpathSync(s.made)
    const reason = here === real || here.startsWith(real + sep) ? 'you are in it' : (await isDirty(tree)) ? 'it has uncommitted files' : s.landed && !s.parked && !s.dropped && (await tree.git('rev-parse', 'HEAD')) !== s.landed ? 'it has newer commits' : ''
    if (reason) {
      say(`Kept ${s.made}: ${reason}.`)
      continue
    }
    unlink(s.made)
    await repo.git('worktree', 'remove', s.made)
    if (s.landed && !s.parked && !s.dropped) {
      await repo.git('branch', '-D', s.branch)
      rmSync(join(repo.store, `${slugOf(s.branch)}.json`), { force: true })
    }
    n++
  }
  say(`Removed ${plural(n, 'worktree')}.${n > 0 ? ' Branches that did not land are still there.' : ''}`)
}

async function status(repo) {
  const waiting = readdirSync(join(repo.store, 'queue')).sort().map(f => readFileSync(join(repo.store, 'queue', f), 'utf8'))
  if (waiting.length > 0) say(`Queue: ${waiting.join(', ')}`)
  for (const s of states(repo)) say(`${s.branch}: ${s.dropped ? `dropped, ${s.dropped}` : s.parked ? `parked, ${s.parked}` : s.landed ? `landed as ${s.landed.slice(0, 9)}` : s.fails > 0 ? `${s.failed.join(', ')} failed, ${s.fails} of ${TRIES} tries used` : s.pending ? 'waiting for its review' : 'under way'}`)
}

function setReviewer(who) {
  const now = existsSync(USER) ? readJson(USER) : {}
  if (!who) return say(`${now.reviewer ?? 'same'} (${USER})`)
  parse(who)
  mkdirSync(dirname(USER), { recursive: true })
  writeFileSync(USER, `${JSON.stringify({ ...now, reviewer: who.trim() }, null, 2)}\n`)
  say(`Changes on this computer are reviewed by ${who.trim()} from now on.`)
}

export async function main(argv) {
  const { values: o, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { skip: { type: 'string' }, why: { type: 'string' }, answer: { type: 'string' }, reviewer: { type: 'string' }, message: { type: 'string', short: 'm' }, from: { type: 'string' }, local: { type: 'boolean' }, full: { type: 'string' }, fixes: { type: 'string' } },
  })
  const [what, ...words] = positionals
  const text = words.join(' ')
  if (what === 'reviewer') return setReviewer(text)
  if (!['start', 'go', 'park', 'drop', 'tidy', 'status', 'log', 'lane', 'sweep', 'undo', 'report'].includes(what)) {
    const own = readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/).slice(1)
    say(own.slice(0, own.findIndex(l => !l.startsWith('//'))).map(l => l.slice(3)).join('\n'))
    throw new Stop('', what === undefined ? 0 : 2)
  }
  const repo = await Repo.open()
  if (what === 'start') return begin(repo, text, o.from)
  if (what === 'go') return go(repo, o)
  if (what === 'tidy') return tidy(repo)
  if (what === 'status') return status(repo)
  if (['lane', 'sweep', 'undo', 'report'].includes(what)) {
    await repo.fetch()
    const rules = await repo.rules()
    if (!rules.lanes) throw new Stop(`Lanes are off here: ${RULES} on ${repo.main} has no "lanes", so every change gets the full checks. references/lanes.md in the land skill says how the person turns them on.`, 2)
    return what === 'lane' ? showLane(repo, rules) : what === 'sweep' ? sweep(repo, rules) : what === 'undo' ? undo(repo, rules) : showReport(repo, rules, Number(text || 21))
  }
  if (what === 'log') {
    await repo.fetch()
    const n = Number(text || 20)
    return say((await repo.git('log', `-${n > 0 ? Math.floor(n) : 20}`, '--grep=^Land-Checks: ', '--format=%h %cs %s%n%(trailers:key=Land-Review,key=Land-Checks,key=Land-Skipped)', repo.target)) || 'Nothing has landed this way yet.')
  }
  return end(repo, what, text, o.local)
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url)))
  main(process.argv.slice(2)).then(
    () => process.exit(0),
    e => {
      if (e.message) console.error(e instanceof Stop ? e.message : /^ERR_PARSE_ARGS/.test(e.code) || /is no reviewer/.test(e.message) ? e.message : `land hit an error of its own (land log shows whether the change is in): ${e.stack}`)
      process.exit(e instanceof Stop ? e.code : 2)
    },
  )
