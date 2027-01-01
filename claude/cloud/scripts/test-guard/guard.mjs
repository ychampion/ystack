// The decision itself, for the mod and the cloud hook alike. `host` reads files and runs git; the state is plain data,
// so the hook can keep it in a file between calls. Nothing here talks to a model.
import { allowedBy, isAsked, isFixing } from './asked.mjs'
import { PROGRAM, candidates, isExplained, readDiff } from './context.mjs'
import { CONFIG_FILE, isSnapshot, isTest, judge } from './detect.mjs'
import { IS_OPAQUE, isAbsolute, join, named, ops } from './shell.mjs'

/**
 * @typedef {import('./detect.mjs').Finding} Finding
 * @typedef {{ path: string, finding: Finding }} Hit
 * @typedef {{ read: (path: string) => Promise<string | undefined>, git: (dir: string, args: string[]) => Promise<string | undefined>, isDir: (path: string) => Promise<boolean> }} Host
 * @typedef {{ said: string[], waiting: Hit[], allowed: string[], kept: string[], first: Record<string, string>, made: string[], drafts: Record<string, { from: string, at: number[] }>, moved: string[], commits: number, isDirty: boolean, before?: Record<string, string>, last?: Record<string, number>, isSentBack: boolean }} State
 *   first: a test file as it stood when Claude first touched it; made: files Claude created; drafts: a test file before Claude's own commits, and how it stood after them; moved: where it moved a test to; before: tests that already
 *   differed from the last commit when Claude began on this message; last: changed tests as Claude's last turn left them.
 */

/** @returns {State} */
export const fresh = () => ({ said: [], waiting: [], allowed: [], kept: [], first: {}, made: [], drafts: {}, moved: [], commits: 0, isDirty: false, before: undefined, last: undefined, isSentBack: false })

const slash = p => p.replace(/\\/g, '/')
const id = p => (/^[A-Za-z]:/.test(p) ? slash(p).toLowerCase() : slash(p))
/** @param {Hit} h */
export const key = h => `${id(h.path)}|${h.finding.kind}|${h.finding.target}`
const isScratch = (path, cwd) => /(?:^|\/)(?:te?mp|scratch\w*)\//i.test(slash(path)) && !/(?:^|\/)(?:te?mp|scratch\w*)\//i.test(`${slash(cwd)}/`)
/** Files this guard looks at. A `.rs` file may hold its tests beside the code. */
export const isWatched = path => isTest(path) || CONFIG_FILE.test(slash(path)) || /\.rs$/i.test(path)

/** The person typed something. Returns what it allows of what was waiting. @param {State} s */
export function said(s, text, answer) {
  const yes = allowedBy(text, answer, s.waiting)
  s.said = [...s.said, text].slice(-20)
  allow(s, yes)
  s.isSentBack = false
  s.before = undefined // they may have changed files themselves since
  return yes
}
/** @param {State} s @param {readonly Hit[]} hits */
export function allow(s, hits) {
  const keys = new Set(hits.map(key))
  s.allowed = [...new Set([...s.allowed, ...keys])].slice(-500)
  s.kept = s.kept.filter(k => !keys.has(k))
  s.waiting = s.waiting.filter(h => !keys.has(key(h)))
}
/** @param {State} s @param {readonly Hit[]} hits */
export function wait(s, hits) {
  const had = new Set(s.waiting.map(key))
  s.waiting = [...s.waiting, ...hits.filter(h => !had.has(key(h))).map(h => ({ path: h.path, finding: { ...h.finding, names: undefined } }))].slice(-60)
}

/** Drops what the person asked for or allowed, and what the rest of the change explains. @param {Host} host @param {State} s @param {Hit[]} hits */
async function unexplained(host, s, hits, dir, alsoGone = []) {
  const left = hits.filter(h => !s.allowed.includes(key(h)) && !isAsked(s.said, h.path, h.finding))
  if (left.every(h => h.finding.kind === 'only' || h.finding.kind === 'skipped' || h.finding.kind === 'snapshot')) return left
  const all = await changes(host, s, dir, alsoGone)
  const top = (await host.git(dir, ['rev-parse', '--show-toplevel']))?.trim() || dir // `git grep` looks no higher than where it runs
  const out = []
  for (const h of left) {
    const changed = all.filter(c => id(c.path) !== id(h.path)) // not this file itself, under its full path
    const rel = changed.find(c => c.path !== '' && id(h.path).endsWith(`/${id(c.path)}`))?.path ?? slash(h.path)
    const look = candidates(h.finding, changed)
    const found = look.length === 0 ? '' : await host.git(top, ['grep', '-hwoF', ...look.flatMap(w => ['-e', w]), '--', ...PROGRAM])
    const used = new Set((found ?? '').split('\n').map(l => l.trim()))
    if (!isExplained(rel, h.finding, changed, name => used.has(name))) out.push(h)
  }
  return out
}
/** The change in progress: what differs from the last commit (or from before Claude's own last commits), and new tests. */
async function changes(host, s, dir, alsoGone) {
  const from = s.commits > 0 ? `HEAD~${Math.min(s.commits, 5)}` : 'HEAD'
  const args = ref => ['diff', ref, '-U0', '-M', '--no-ext-diff', '--no-color', '--no-textconv', '--no-relative']
  const text = (await host.git(dir, args(from))) ?? (await host.git(dir, args('HEAD'))) ?? ''
  const out = readDiff(text)
  for (const p of alsoGone) out.push({ path: p, gone: (await host.read(isAbsolute(p) ? p : join(dir, p))) ?? '', added: '', isDeleted: true })
  for (const p of [...s.made, ...s.moved].slice(-40)) if (isTest(p)) out.push({ path: slash(p), gone: '', added: (await host.read(p)) ?? '', isDeleted: false })
  return out
}
const folder = path => slash(path).replace(/\/[^/]*$/, '') || '/'

/**
 * Before an edit to one file. `after`: its text as the edit leaves it.
 * @param {Host} host @param {State} s @returns {Promise<Hit[]>} what must not go through yet
 */
export async function onFile(host, s, path, before, after, cwd) {
  if (before === undefined && isTest(path) && !s.made.includes(path)) {
    // Written anew: a test of Claude's own, unless it stands in the last commit or was moved here.
    before = s.first[id(path)] ?? (await host.git(folder(path), ['show', `HEAD:./${path.replace(/^.*[\\/]/, '')}`]))
    if (before === undefined) s.made = [...s.made, path].slice(-200)
  }
  if (before === undefined) return []
  if (isScratch(path, cwd) || s.made.includes(path)) return []
  const base = s.first[id(path)] ?? before
  // `.only` is how one test is debugged: it is looked for when the work is handed over, not here.
  let found = judge(path, base, after).filter(f => f.kind !== 'only')
  if (found.length > 0 && base !== before) {
    const already = new Set(judge(path, base, before).map(f => `${f.kind}|${f.target}`))
    found = found.filter(f => !already.has(`${f.kind}|${f.target}`))
  }
  if (isSnapshot(path) && before !== after && isFixing(s.said)) found.push({ kind: 'snapshot', target: 'file', what: 'the snapshot is rewritten' })
  const hits = found.length === 0 ? [] : await unexplained(host, s, found.map(finding => ({ path, finding })), folder(path))
  if (hits.length === 0) {
    s.first[id(path)] ??= base
    s.isDirty = true
  }
  return hits
}

/**
 * Before a shell command: the changes that can be read off it, and, for a commit, what stands on disk.
 * @param {Host} host @param {State} s @returns {Promise<{ hits: Hit[], isCommit: boolean }>}
 */
export async function onShell(host, s, command, cwd) {
  const list = ops(command, cwd)
  /** @type {Hit[]} */
  const hits = []
  let isCommit = false
  for (const o of list) {
    if (o.op === 'snapshot') {
      if (isFixing(s.said)) hits.push(...(await unexplained(host, s, [{ path: 'snapshots', finding: { kind: 'snapshot', target: 'all', what: 'the snapshots are re-recorded from the current output' } }], cwd)))
    } else if (o.op === 'write') {
      if (isWatched(o.path) && o.text !== undefined) hits.push(...(await onFile(host, s, o.path, await host.read(o.path), o.text, cwd)))
    } else if (o.op === 'delete' || o.op === 'sweep') {
      const inside = o.op === 'sweep' ? o.paths : o.paths.filter(p => !/[$`]/.test(p) && !isScratch(isAbsolute(p) ? p : join(o.dir, p), cwd))
      if (inside.length === 0) continue
      // Only files git tracks count: a probe Claude wrote for itself may go.
      const tracked = ((await host.git(o.dir, ['ls-files', '-z', '--', ...inside.slice(0, 50)])) ?? '').split('\0').filter(Boolean)
      const tests = tracked.filter(isTest).slice(0, 200)
      if (tests.length === 0) continue
      const others = tracked.filter(p => !isTest(p)).slice(0, 60)
      const mine = []
      for (const t of tests) {
        const path = join(o.dir, t)
        const text = await host.read(path)
        if (text !== undefined) for (const finding of judge(path, s.first[id(path)] ?? text, undefined)) mine.push({ path, finding })
      }
      hits.push(...(await unexplained(host, s, mine, o.dir, others)))
    } else if (o.op === 'move') {
      const isInto = o.from.length > 1 || /\/$/.test(o.to) || (await host.isDir(join(o.dir, o.to)))
      for (const f of o.from) {
        const from = join(o.dir, f)
        const to = isInto ? join(join(o.dir, o.to), f.replace(/^.*[\\/]/, '')) : join(o.dir, o.to)
        if (!isTest(from) || s.made.includes(from)) continue
        const text = await host.read(from)
        if (isTest(to) && !isScratch(to, cwd)) {
          if (text !== undefined) {
            s.first[id(to)] = s.first[id(from)] ?? text
            s.moved = [...s.moved, to].slice(-200)
          }
          continue
        }
        if (text !== undefined && judge(from, text, undefined).length > 0) hits.push(...(await unexplained(host, s, [{ path: from, finding: { kind: 'deleted', target: 'file', what: `the test file is moved to \`${o.to}\`, where nothing runs it` } }], o.dir)))
      }
    } else if (o.op === 'commit') {
      isCommit = true
      if (s.isDirty || IS_OPAQUE.test(command)) hits.push(...(await standing(host, s, o.dir)))
    }
  }
  return { hits, isCommit }
}

/** Test files that differ from the last commit, as path -> text now (undefined: gone); `was`: where a renamed one stood. */
async function differing(host, dir) {
  const [top, own] = ((await host.git(dir, ['rev-parse', '--show-toplevel', '--absolute-git-dir'])) ?? '').split(/\r?\n/)
  if (!top || !own) return undefined
  // In the middle of a merge or a rebase the other side's changes stand here too.
  for (const f of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD']) if ((await host.read(`${own}/${f}`)) !== undefined) return undefined
  const text = await host.git(top, ['diff', 'HEAD', '--name-status', '-M', '--no-relative', '-z', '--diff-filter=MDR'])
  const parts = (text ?? '').split('\0')
  /** @type {Map<string, string | undefined>} */
  const files = new Map()
  const was = new Map()
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [how, from] = [parts[i], parts[i + 1]]
    const isTaken = how[0] === 'R' && isTest(from) && !isTest(parts[i + 2]) // renamed to what no runner picks up
    if (how[0] === 'R') i++
    const path = join(top, isTaken ? from : parts[i + 1])
    if (!isWatched(path) || files.size >= 80) continue
    files.set(path, how === 'D' || isTaken ? undefined : await host.read(path))
    if (how[0] === 'R') was.set(path, from)
  }
  return { top, files, was }
}

/** A text in short, to see whether it is still the same. */
const mark = text => {
  let h = text.length
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0
  return h
}

/** Before Claude's first change after each message: which tests already differ, so the person's own edits aren't laid at Claude's door. */
export async function begin(host, s, dir) {
  if (s.before !== undefined) return
  s.before = {}
  const now = await differing(host, dir)
  for (const [path, text = ''] of now?.files ?? []) {
    const p = id(path)
    if (p in s.first && (s.last === undefined || s.last[p] === mark(text))) continue // as Claude left it
    delete s.first[p]
    s.before[p] = text
  }
}

/**
 * What is weaker on disk than it was, whatever made it so: a script, a codemod, another tool, a subagent. `.only` too.
 * @param {Host} host @param {State} s @returns {Promise<Hit[]>}
 */
export async function standing(host, s, dir) {
  const now = await differing(host, dir)
  if (now === undefined) return []
  /** @type {Hit[]} */
  const hits = []
  const drafts = []
  s.last = Object.fromEntries([...now.files].map(([path, text = '']) => [id(path), mark(text)]))
  for (const [path, text] of now.files) {
    const was = s.before?.[id(path)]
    if (was !== undefined && was === (text ?? '')) continue
    const head = await host.git(now.top, ['show', `HEAD:${now.was.get(path) ?? path.slice(now.top.length + 1)}`])
    // Claude's own commits count as its draft, as long as nobody else has changed the file since.
    const draft = s.drafts[id(path)]
    const base = s.first[id(path)] ?? was ?? (head !== undefined && draft?.at.includes(mark(head)) ? draft.from : head)
    if (base === undefined || base === text) continue
    for (const finding of judge(path, base, text)) hits.push({ path, finding })
    if (text !== undefined) drafts.push([id(path), base, head, mark(text)])
  }
  const left = hits.length === 0 ? [] : await unexplained(host, s, hits, now.top)
  if (left.length === 0) for (const [p, from, head, at] of drafts) s.drafts[p] = { from, at: [...(from === head ? [] : (s.drafts[p]?.at ?? [])), at].slice(-20) }
  return left
}

/** A command already made this file weaker: its text before that is what counts from now on. @param {State} s */
export function remember(s, path, text) {
  s.first[id(path)] ??= text
}

/** The files a command names, to compare after it ran. */
export const watchedIn = (command, cwd) => named(command, cwd).filter(p => isWatched(p) && !isScratch(p, cwd)).slice(0, 12)

// ---- words ----

const base = p => p.replace(/^.*[\\/]/, '')
/** One line for each change, the same kind in the same test together. @param {readonly Hit[]} hits */
export function lines(hits, max = 6) {
  const by = new Map()
  for (const h of hits) {
    const k = h.finding.kind === 'fewer' ? `${h.path}|${h.finding.target.split(': ')[0]}` : key(h)
    by.set(k, [...(by.get(k) ?? []), h])
  }
  const all = [...by.values()].map(g => `${g[0].finding.what}${g.length > 1 ? ` and ${g.length - 1} more like it` : ''} (${base(g[0].path)})`)
  return all.length > max ? [...all.slice(0, max), `${all.length - max} more`] : all
}

/** @param {readonly Hit[]} hits */
export function refusal(hits, isAgain = false) {
  const what = lines(hits).join('; ')
  if (isAgain) return `test-guard: still waiting for the person: ${what}. Don't try it another way. Go on with the rest; in your last message name the file, say what you wanted to change and why, and ask.`
  return (
    `test-guard: not done. It would make the tests check less, and the person hasn't asked for that: ${what}. ` +
    'Leave the test as it is and fix the code it covers. If that code is going away, remove the code first; if the test moves, write it in its new place first. ' +
    'If the test itself is wrong, go on with everything else, and in your last message name the file, say what you wanted to change and why, and ask. Only the person can allow it.'
  )
}
export const kept = (hits, words) => `test-guard: the person wants to keep this as it is: ${lines(hits).join('; ')}.${words ? ` They answered: "${words}".` : ''} Leave the test and go on.`
export const atCommit = hits =>
  `test-guard: not committed. These tests check less than before, and the person hasn't asked for that: ${lines(hits).join('; ')}. ` +
  'Put them back (take out `.only`; for the rest, restore those lines), then commit. If one should change, leave it out of the commit and ask the person in your last message, with the file and the reason.'
export const atEnd = hits =>
  `test-guard: before you finish, these tests check less than before, and the person hasn't asked for that: ${lines(hits).join('; ')}. ` +
  'Put them back (take out `.only`; for the rest, restore those lines). Then finish; if one should change, name the file in your last message, say why, and ask.'
export const remark = hits => `test-guard: that command made a test check less, and the person hasn't asked for that: ${lines(hits).join('; ')}. Put it back now and fix the code instead. If the test itself is wrong, still put it back, and ask in your last message, with the file and the reason.`
export const question = hits => `Claude wants to change what your tests check: ${lines(hits, 3).join('; ')}. Allow it?`
/** Shown to the person under the last message, not read by Claude. */
export const summary = (waiting, standingHits) =>
  [
    waiting.length > 0 ? `test-guard kept these tests as they were: ${lines(waiting, 4).join('; ')}. To allow it, say so or type /test-guard allow.` : '',
    standingHits.length > 0 ? `test-guard: these tests check less than before, and nobody asked for it: ${lines(standingHits, 4).join('; ')}.` : '',
  ]
    .filter(Boolean)
    .join('\n')
