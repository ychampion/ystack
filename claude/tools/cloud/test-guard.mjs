#!/usr/bin/env node
// test-guard for cloud sessions, where its mod may not load: the same decisions (test-guard/*.mjs are copies of the
// mod's own files), as an ordinary hook. There is no question to press here: what makes a test check less is refused,
// and goes through once the person asks for it or says yes in the chat. Any error lets the call through.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { HOST, isMain, runHook } from './lib.mjs'
import { typed } from './skills.mjs'
import { atCommit, atEnd, begin, fresh, isWatched, lines, onFile, onShell, refusal, key, said, standing, wait } from './test-guard/guard.mjs'
import { IS_OPAQUE, MAY_WRITE } from './test-guard/shell.mjs'

const MAX_FILE = 400_000
const slash = p => p.replace(/\\/g, '/')
const read = p => {
  try {
    const s = fs.statSync(p)
    return s.isFile() && s.size <= MAX_FILE ? fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n') : undefined
  } catch {
    return undefined
  }
}
const host = {
  read: async p => read(p),
  isDir: async p => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() === true,
  git: async (cwd, args) => {
    const r = spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=', '-c', `core.hooksPath=${os.devNull}`, '-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8', timeout: 8000, maxBuffer: 64e6, windowsHide: true })
    return r.status === 0 ? r.stdout : undefined
  },
}

/** The file as an edit leaves it; undefined when its words aren't found, and the tool will say so itself. */
function edited(before, e) {
  if (typeof e.content === 'string') return e.content.replace(/\r\n/g, '\n')
  let text = before ?? ''
  for (const x of e.edits ?? [e]) {
    const old = String(x.old_string ?? '').replace(/\r\n/g, '\n')
    const now = String(x.new_string ?? '').replace(/\r\n/g, '\n')
    if (old === '') return before === undefined ? now : undefined
    if (!text.includes(old)) return undefined
    text = x.replace_all ? text.split(old).join(now) : text.replace(old, () => now)
  }
  return text
}

const stateFile = (dir, id) => path.join(dir, `test-guard-${String(id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120)}.json`)
function load(file) {
  try {
    return { ...fresh(), ...JSON.parse(fs.readFileSync(file, 'utf8')) }
  } catch {
    return fresh()
  }
}
// Written to a temporary file and renamed, so a hook running at the same moment never reads half a file.
function save(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 })
  fs.renameSync(tmp, file)
}

/** One hook event; changes `s` and returns an answer, or undefined for no objection. */
async function decide(input, s) {
  const cwd = slash(input.cwd ?? process.cwd())
  const e = input.tool_input ?? {}
  if (input.hook_event_name === 'UserPromptSubmit') {
    const text = typed(input.prompt)
    if (text.trim() !== '') said(s, text, s.answer ?? '')
    s.isSentBack = false
  } else if (input.hook_event_name === 'Stop') {
    s.answer = String(input.last_assistant_message ?? '').slice(-6000)
    if (s.isSentBack || input.stop_hook_active === true) return undefined
    const hits = s.isDirty ? await standing(host, s, cwd) : []
    s.isDirty = hits.length > 0
    const untold = s.waiting.filter(h => !s.answer.includes(h.path.replace(/^.*\//, '')))
    s.isSentBack = hits.length > 0 || untold.length > 0
    if (hits.length > 0) return { decision: 'continue', reason: atEnd(hits) }
    if (untold.length > 0) return { decision: 'continue', reason: `test-guard: tell the person about the test change that was not made: ${lines(untold).join('; ')}. Name the file, say what you wanted to change and why, and ask whether they want it. If it is no longer needed, say so in a line.` }
  } else if (input.tool_name === 'Bash') {
    const command = String(e.command ?? '')
    const { hits, isCommit } = await onShell(host, s, command, cwd)
    if (hits.length > 0) return no(s, hits, isCommit ? atCommit(hits) : refusal(hits))
    if (isCommit) s.commits++
    if (IS_OPAQUE.test(command)) {
      await begin(host, s, cwd)
      s.isDirty = true
    }
  } else if (typeof e.file_path === 'string') {
    const file = slash(path.resolve(cwd, e.file_path))
    const before = read(file)
    const after = edited(before, e)
    if (after === undefined || (before === undefined && fs.existsSync(file))) return undefined
    await begin(host, s, cwd)
    const hits = await onFile(host, s, file, before, after, cwd)
    if (hits.length > 0) return no(s, hits, refusal(hits))
  }
  return undefined
}
function no(s, hits, text) {
  const isAgain = hits.every(h => s.waiting.some(w => key(w) === key(h)))
  wait(s, hits)
  return { decision: 'deny', reason: isAgain ? refusal(hits, true) : text }
}

/** Calls that can't touch a test: answered without reading or writing anything. */
const isIdle = i => (i.tool_name === 'Bash' ? !MAY_WRITE.test(String(i.tool_input?.command ?? '')) : i.tool_name !== undefined && !isWatched(slash(String(i.tool_input?.file_path ?? ''))))

export async function handle(input, env = process.env) {
  if (isIdle(input)) return {}
  const file = stateFile(env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'ystack-cloud'), input.session_id ?? 'none')
  const s = load(file)
  const was = JSON.stringify(s)
  const answer = await decide(input, s)
  if (JSON.stringify(s) !== was) save(file, s)
  return answer ?? {}
}

if (isMain(import.meta.url)) runHook('test-guard', input => handle(input), { pass: {}, host: HOST })
