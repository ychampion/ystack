import type { EngineInterface, Register } from 'claude-code'

import { CONFIG_FILE, isSnapshot, isTest } from './detect.mjs'
import { type Hit, type Host, allow, atCommit, atEnd, begin, fresh, isWatched, key, kept, lines, onFile, onShell, question, refusal, remark, remember, said, standing, summary, wait, watchedIn } from './guard.mjs'
import { IS_OPAQUE, MAY_WRITE } from './shell.mjs'
import { type Touched, trial } from './trial.ts'

const MAX_FILE = 400_000
const CODE = /\.(?:[cm]?[jt]sx?|py)$/i
const KEEP = 'Keep the tests'
const ALLOW = 'Allow this change'
/** Modes in which Claude Code itself stops to ask. In the others nobody may be there. */
const ASKS = new Set(['default', 'acceptEdits', 'plan'])
/** Tools of other plugins and servers that can write a file. */
const WRITES = /^mcp__.*(?:edit|write|replace|create|patch|delete|remove|move|rename|insert|apply)/i

let state = fresh()
let mode: string | undefined
let answer = '' // Claude's last message
const touched: Touched = new Map()
let isTried = false

const norm = (p: string): string => p.replace(/\\/g, '/')
const isNetwork = (p: string): boolean => /^[\\/]{2}/.test(p)
/** Git Bash's `/c/x` as `c:/x`, where the session's folder is a Windows one. */
const drive = (p: string, cwd: string): string => (/^[A-Za-z]:/.test(cwd) ? norm(p).replace(/^\/([a-zA-Z])\//, '$1:/') : p)

async function textOf($: EngineInterface, path: string): Promise<string | undefined> {
  if (isNetwork(path)) return undefined
  const stat = await $.fs.stat(path).catch(() => undefined)
  if (stat?.kind !== 'file' || stat.size > MAX_FILE) return undefined
  const text = await $.fs.read(path).catch(() => undefined)
  return typeof text === 'string' ? text : undefined
}
async function isFolder($: EngineInterface, path: string): Promise<boolean> {
  return !isNetwork(path) && (await $.fs.stat(path).catch(() => undefined))?.kind === 'dir'
}
async function git($: EngineInterface, dir: string, args: readonly string[]): Promise<string | undefined> {
  if (isNetwork(dir)) return undefined
  const none = /^[A-Za-z]:/.test(dir) ? 'NUL' : '/dev/null'
  const r = await $.process.run(['git', '--no-optional-locks', '-c', 'core.fsmonitor=', '-c', `core.hooksPath=${none}`, '-c', 'core.quotepath=off', ...args], { cwd: dir, timeoutMs: 8000 }).catch(() => undefined)
  return r?.exitCode === 0 ? r.stdout : undefined
}
/** What guard.mjs may do: read files and run git. */
function hostOf($: EngineInterface): Host {
  return { read: p => textOf($, p), git: (dir, args) => git($, dir, args), isDir: p => isFolder($, p) }
}

type EditCall = { file_path: string; old_string?: string; new_string?: string; replace_all?: boolean; content?: string; edits?: { old_string: string; new_string: string; replace_all?: boolean }[] }
/** The file as the edit leaves it; undefined when its words aren't found, and the tool will say so itself. */
function edited(before: string, e: EditCall): string | undefined {
  if (e.content !== undefined) return e.content
  let text = before.replace(/\r\n/g, '\n')
  for (const x of e.edits ?? [{ old_string: e.old_string ?? '', new_string: e.new_string ?? '', replace_all: e.replace_all }]) {
    const old = x.old_string.replace(/\r\n/g, '\n')
    if (old === '' || !text.includes(old)) return undefined
    text = x.replace_all ? text.split(old).join(x.new_string) : text.slice(0, text.indexOf(old)) + x.new_string + text.slice(text.indexOf(old) + old.length)
  }
  return text
}

/** Asks the person when one is there to answer; undefined when not. */
async function ask($: EngineInterface, hits: readonly Hit[]): Promise<string | undefined> {
  if (mode === undefined || !ASKS.has(mode)) return undefined
  if ((await $.session.surfaces().catch(() => [])).length === 0) return undefined
  return await $.ui.ask(question(hits), [KEEP, ALLOW]).catch(() => undefined)
}

/** What to tell Claude, or undefined when the person let it through. */
async function settle($: EngineInterface, hits: readonly Hit[], isMain: boolean, text: string): Promise<string | undefined> {
  if (hits.every(h => state.kept.includes(key(h)))) return kept(hits, '')
  const isAgain = hits.every(h => state.waiting.some(w => key(w) === key(h)))
  const reply = isMain && !isAgain ? await ask($, hits) : undefined
  if (reply === ALLOW) {
    allow(state, hits)
    return undefined
  }
  if (reply !== undefined) {
    state.kept = [...state.kept, ...hits.map(key)].slice(-500)
    wait(state, hits) // they may still change their mind in the chat
    return kept(hits, reply === KEEP ? '' : reply)
  }
  wait(state, hits)
  return isAgain ? refusal(hits, true) : text
}

export const register: Register = (on, options) => {
  const isTamper = options.tamper !== false
  const isMutants = options.mutants === true
  if (!isTamper && !isMutants) return

  on('session.start', async ($, e, next) => {
    state = fresh()
    if (isTamper) await $.command.register({ name: 'test-guard', description: 'Show the test changes test-guard is holding back, or allow them', argumentHint: '[allow | allow <number>]' }).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    const kind = e.origin.kind
    if (kind === 'composer' || kind === 'bridge' || kind === 'sdk') {
      said(state, e.text, answer)
      touched.clear()
      isTried = false
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('classic.UserPromptSubmit', async ($, e, next) => {
    mode = (e as { permission_mode?: string }).permission_mode ?? mode
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'test-guard' }, async ($, e) => {
    const list = state.waiting
    const words = e.args.trim().split(/\s+/).filter(Boolean)
    if (words[0] !== 'allow') return { text: list.length === 0 ? 'test-guard is holding nothing back.' : `test-guard is holding back:\n${list.map((h, i) => `${i + 1}. ${lines([h])[0]}`).join('\n')}\nTo let one through: /test-guard allow <number>, or /test-guard allow for all of them.` }
    const kind = e.origin?.kind
    if (kind !== 'composer' && kind !== 'bridge' && kind !== 'sdk') return { text: 'Only the person can allow this, by typing the command.' }
    const chosen = words[1] === undefined ? list : list.filter((_, i) => words.slice(1).includes(String(i + 1)))
    if (chosen.length === 0) return { text: list.length === 0 ? 'test-guard is holding nothing back.' : `There is no number ${words.slice(1).join(' ')}. /test-guard shows the list.` }
    const what = lines(chosen, 20).join('; ')
    allow(state, chosen)
    return { text: `Allowed: ${what}.`, context: [`The person allowed this test change, and nothing else: ${what}. Make it now if it is still needed.`] }
  })

  on('tool.call', async ($, e, next) => {
    const call = e as unknown as EditCall & { tool: string; command?: string; agentId?: string }
    const isMain = call.agentId === undefined
    const isEdit = call.tool === 'Edit' || call.tool === 'Write' || call.tool === 'MultiEdit'
    if (isEdit) {
      const path = norm(call.file_path)
      const isMine = isTamper && isWatched(path) && (isTest(path) || CONFIG_FILE.test(path) || isSnapshot(path) || MAYBE_TEST.test(`${call.old_string ?? ''}${call.new_string ?? ''}${call.content ?? ''}${call.edits ? 'assert' : ''}`))
      const isCounted = isMutants && CODE.test(path) && !touched.has(path)
      if (!isMine && !isCounted) return next(e)
      const before = await textOf($, call.file_path)
      if (isMine) {
        const cwd = await $.session.cwd()
        const isNew = before === undefined && (await $.fs.exists(call.file_path).catch(() => true)) === false
        const after = before === undefined ? (call.content ?? '') : edited(before, call)
        if ((before !== undefined && after !== undefined) || isNew) {
          await begin(hostOf($), state, cwd)
          const hits = await onFile(hostOf($), state, path, before?.replace(/\r\n/g, '\n'), (after ?? '').replace(/\r\n/g, '\n'), cwd)
          const no = hits.length > 0 ? await settle($, hits, isMain, refusal(hits)) : undefined
          if (no !== undefined) return { deny: no }
          state.isDirty = true
        }
      }
      const ran = await next(e)
      if (isCounted && ran.deny === undefined && ran.isError !== true && !isNetwork(path)) touched.set(path, before)
      return ran
    }

    const isShell = call.tool === 'Bash' || call.tool === 'PowerShell' || call.tool === 'Monitor'
    if (!isShell) {
      if (isTamper && WRITES.test(call.tool)) {
        await begin(hostOf($), state, await $.session.cwd())
        state.isDirty = true
      }
      return next(e)
    }
    const command = call.command ?? ''
    if (!MAY_WRITE.test(command)) return next(e)
    const cwd = norm(await $.session.cwd())
    const host = hostOf($)
    let isCommit = false
    if (isTamper) {
      const found = await onShell(host, state, drive(command, cwd), cwd)
      isCommit = found.isCommit
      if (found.hits.length > 0) {
        const no = await settle($, found.hits, isMain, isCommit ? atCommit(found.hits) : refusal(found.hits))
        if (no !== undefined) return { deny: no }
      }
    }
    const isOpaque = IS_OPAQUE.test(command)
    if (!isOpaque) {
      const ran = await next(e)
      if (isCommit && ran.deny === undefined && ran.isError !== true) state.commits++
      return ran
    }
    if (isTamper) await begin(host, state, cwd)
    const texts = new Map<string, string | undefined>()
    for (const p of watchedIn(command, cwd)) texts.set(p, await textOf($, p))
    if (isMutants) for (const w of command.slice(0, 20_000).match(/[\w@./\\:~+-]*[\w-]\.(?:[cm]?[jt]sx?|py)\b/g)?.slice(0, 12) ?? []) {
      const p = /^(?:\/|[A-Za-z]:)/.test(w) ? norm(drive(w, cwd)) : `${cwd}/${norm(w).replace(/^\.\//, '')}`
      if (!texts.has(p)) texts.set(p, await textOf($, p))
    }
    const ran = await next(e)
    if (ran.deny !== undefined) return ran
    if (isCommit && ran.isError !== true) state.commits++
    if (isTamper) state.isDirty = true
    const hits: Hit[] = []
    for (const [path, was] of texts) {
      const now = await textOf($, path)
      if (now === undefined || now === was) continue
      if (isMutants && CODE.test(path) && !touched.has(path)) touched.set(path, was)
      if (isTamper && isWatched(path)) hits.push(...(await onFile(host, state, path, was, now, cwd)))
    }
    if (hits.length === 0) return ran
    // It has happened: the first text is kept, so the check at the commit and at the end still sees it.
    for (const h of hits) remember(state, h.path, texts.get(h.path) ?? '')
    wait(state, hits)
    return { ...ran, context: [...(ran.context ?? []), remark(hits)] }
  }).catch(($, e, next) => next(e))

  on('classic.Stop', async ($, e, next) => {
    mode = (e as { permission_mode?: string }).permission_mode ?? mode
    if (isTamper && state.isDirty && !state.isSentBack) {
      const hits = await standing(hostOf($), state, norm(await $.session.cwd()))
      if (hits.length > 0) {
        state.isSentBack = true
        return { block: atEnd(hits) }
      }
      state.isDirty = false
    }
    if (!isMutants || isTried || ![...touched.keys()].some(p => isTest(p))) return next(e)
    isTried = true
    const temp = (await $.env.get('TEMP')) ?? (await $.env.get('TMPDIR')) ?? '/tmp'
    const note = await trial($, touched, temp)
    return note === undefined ? next(e) : { block: note }
  }).catch(($, e, next) => next(e))

  if (!isTamper) return
  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    answer = e.answer ?? ''
    const left = state.isDirty ? await standing(hostOf($), state, norm(await $.session.cwd())) : []
    state.isDirty = left.length > 0
    // Claude named the file and asked: nothing to add.
    const untold = state.waiting.filter(h => !state.kept.includes(key(h)) && !answer.includes(h.path.replace(/^.*\//, '')))
    const text = summary(untold, left)
    const ran = await next(e)
    return text === '' ? ran : { ...ran, text: ran?.text ? `${ran.text}\n${text}` : text }
  }).catch(($, e, next) => next(e))
}

/** An edit to a Rust file that may reach its tests. */
const MAYBE_TEST = /#\[|assert|cfg\(test|\bfn\s/
