#!/usr/bin/env node
// ystack-cloud's skills, at no cost until one may help. The skills sit in library/, which Claude Code doesn't
// list, so they add nothing to a call. This hook reads each message you send, on this machine, and
//   - names the skill when the wording is clear (about 50 tokens),
//   - shows Claude the short index once per session when a message may be real work (about 400 tokens),
//   - says nothing for answers, small edits, commands and quick questions.
//   - lists the reference packs when the person writes #packs or "refer to packs" (about 300 tokens), never otherwise.
// While Claude works it also watches for three moments that call for a skill whatever was asked (see `midTask`).
// It also lets Claude read the plugin's own library without a permission prompt. Any error says nothing.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { asked, note } from '../library/packs/scripts/lib.mjs'
import { find } from '../library/packs/scripts/packs.mjs'
import { isWork, pick, TRIGGERS } from './triggers.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const LIBRARY = path.join(ROOT, 'library')

/**
 * The person's own words. Apps that run Claude in the cloud can wrap a message in tags, with notes from other
 * sessions around it: the parts marked as the person's count, and a turn with none of theirs is left alone.
 */
export function typed(prompt) {
  const t = String(prompt ?? '').replace(/<(system-reminder|task-notification|system-note|session-context|local-command-stdout)\b[\s\S]*?(<\/\1>|$)/g, ' ')
  const theirs = [...t.matchAll(/<cited\b[^>]*\bauthor="user"[^>]*>([\s\S]*?)<\/cited>/g), ...t.matchAll(/<message\b[^>]*\bfrom="human"[^>]*>([\s\S]*?)<\/message>/g)].map(m => m[1])
  if (theirs.length > 0) return theirs.join('\n')
  return /<(wake|coordinator-relay|cross-session-message|agent-message)\b/.test(t) ? '' : t
}

/** Skills Claude already lists because ystack's setup put them in the person's skills folder. */
function listed(configDir) {
  return Object.keys(TRIGGERS).filter(n => fs.existsSync(path.join(configDir, 'skills', n, 'SKILL.md')))
}

// `fails`: checks failed in a row. `last`: the check that just failed, until anything else happens.
const EMPTY = Object.freeze({ index: false, named: [], fails: 0, last: '' })
const stateFile = (dir, id) => path.join(dir, `skills-${String(id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120)}.json`)
function load(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'))
    return { ...EMPTY, index: s.index === true, named: Array.isArray(s.named) ? s.named : [], fails: Number(s.fails) || 0, last: typeof s.last === 'string' ? s.last : '' }
  } catch {
    return { ...EMPTY }
  }
}
// Written to a temporary file and renamed, so a hook running at the same moment never reads half a file.
function save(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(state))
  fs.renameSync(tmp, file)
}

export function indexText(names) {
  return `Skills for bigger work. If one fits, Read ${LIBRARY}/<name>/SKILL.md first and follow it; if none does, carry on and don't mention this. Subagents can't see this list: put the path in their brief.\n${names.map(n => `${n}: ${TRIGGERS[n].use}`).join('\n')}`
}

export function pointerText(names) {
  const lines = names.map(n => `${LIBRARY}/${n}/SKILL.md (${TRIGGERS[n].use})`)
  return `A skill may fit this: ${lines.join('; ')}. If it does, Read it and follow it before you start. Others are in ${LIBRARY}/index.md.`
}

/** What to tell Claude about this message, and the session's new state. */
export function advise(prompt, state, known = []) {
  const names = Object.keys(TRIGGERS).filter(n => !known.includes(n))
  const text = typed(prompt)
  // The index is already in the conversation, or every skill is in Claude Code's own list. `/` commands go straight through.
  if (state.index || names.length === 0 || /^\s*\//.test(text)) return { state }
  const picks = pick(text, { skip: [...known, ...state.named] })
  if (picks.length > 0) return { text: pointerText(picks), state: { ...state, named: [...state.named, ...picks] } }
  if (pick(text, { skip: known }).length === 0 && isWork(text)) return { text: indexText(names), state: { ...state, index: true } }
  return { state }
}

/** What Claude is told when the person asks for packs; undefined when they don't, or when the `packs` mod answers on this computer. */
export function packsAsked(prompt, cwd, env = process.env) {
  const text = typed(prompt)
  if (!/pack/i.test(text) || /^\s*\//.test(text)) return undefined
  if (env.CLAUDE_CODE_REMOTE !== 'true') {
    try {
      if (fs.readFileSync(path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'plugins', 'installed_plugins.json'), 'utf8').includes('"packs@ystack"')) return undefined
    } catch {
      // no plugins installed there
    }
  }
  const packs = find({ cwd: cwd || process.cwd() })
  const want = asked(text, packs)
  return want && note(packs, want.names)
}

const CHECK = /\b(?:test|tests|vitest|jest|pytest|tsc|typecheck|lint|clippy|build|cargo (?:check|run)|go vet|playwright|rspec|phpunit|gradlew?|mvn|xcodebuild|ctest)\b/i
const TEST = /test|spec|jest|playwright/i
const MIGRATION = /(?:^|[\\/])(?:migrations?|migrate|alembic[\\/]versions)[\\/][^\\/]+\.(?:sql|py|rb|ts|js|php|go|kt)$/i

/**
 * Moments in the work that call for a skill, whatever the request said: checks that failed three times in a row, a
 * test that failed and then passed with nothing changed in between, and a database migration being written. Each
 * skill is named at most once per session.
 */
export function midTask(input, state, known = []) {
  const failed = input.hook_event_name === 'PostToolUseFailure'
  const next = { ...state, last: '' }
  let name
  let why
  if (input.tool_name === 'Bash') {
    const cmd = String(input.tool_input?.command ?? '').trim().slice(0, 400)
    if (!CHECK.test(cmd) || input.is_interrupt === true) return { state: next }
    if (failed) {
      next.fails = state.fails + 1
      next.last = cmd
      if (next.fails >= 3) [name, why] = ['debug-loop', 'Checks have failed three times in a row.']
    } else {
      next.fails = 0
      if (state.last === cmd && TEST.test(cmd)) [name, why] = ['flaky-test', 'That test failed, then passed with nothing changed in between.']
    }
  } else if (!failed && MIGRATION.test(String(input.tool_input?.file_path ?? ''))) {
    ;[name, why] = ['migration-plan', 'This is a database migration.']
  }
  if (!name || state.named.includes(name) || known.includes(name)) return { state: next }
  return { text: `${why} A skill may help: ${LIBRARY}/${name}/SKILL.md (${TRIGGERS[name].use}).`, state: { ...next, named: [...state.named, name] } }
}

/** True for a file inside the library, symlinks resolved. */
export function inLibrary(file) {
  try {
    return typeof file === 'string' && fs.realpathSync(file).startsWith(fs.realpathSync(LIBRARY) + path.sep)
  } catch {
    return false
  }
}

export function handle(input, env = process.env) {
  const event = input?.hook_event_name
  if (event === 'PreToolUse') {
    if (input.tool_name !== 'Read' || !inLibrary(input.tool_input?.file_path)) return {}
    return { hookSpecificOutput: { hookEventName: event, permissionDecision: 'allow', permissionDecisionReason: "a skill file of the ystack-cloud plugin" } }
  }
  if (!input?.session_id) return {}
  const dir = env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'ystack-cloud')
  const file = stateFile(dir, input.session_id)
  if (event === 'SessionStart') {
    // The conversation that held the index is gone.
    fs.rmSync(file, { force: true })
    return {}
  }
  const before = load(file)
  const known = listed(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'))
  let said
  if (event === 'UserPromptSubmit') {
    // They said where to look, so the skill index can wait for another message.
    const packs = packsAsked(input.prompt, input.cwd, env)
    said = packs ? { text: packs, state: before } : advise(input.prompt, before, known)
  } else if (event === 'PostToolUse' || event === 'PostToolUseFailure') said = midTask(input, before, known)
  else return {}
  if (JSON.stringify(said.state) !== JSON.stringify(before)) save(file, said.state)
  return said.text ? { hookSpecificOutput: { hookEventName: event, additionalContext: said.text } } : {}
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  let out = {}
  try {
    out = handle(JSON.parse(fs.readFileSync(0, 'utf8') || '{}'))
  } catch (err) {
    process.stderr.write(`[ystack-cloud skills] ${err?.message ?? err}\n`)
  }
  process.stdout.write(JSON.stringify(out))
}
