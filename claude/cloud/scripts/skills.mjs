#!/usr/bin/env node
// ystack-cloud's skills, at no cost until one may help. The skills sit in library/, which Claude Code doesn't
// list, so they add nothing to a call. This hook reads each message you send, on this machine, and
//   - names the skill when the wording is clear (about 60 tokens),
//   - shows Claude the short index once per session when a message asks for real work (about 650 tokens),
//   - otherwise says nothing.
// It also lets Claude read the plugin's own library without a permission prompt. Any error says nothing.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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

const stateFile = (dir, id) => path.join(dir, `skills-${String(id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120)}.json`)
function load(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'))
    return { index: s.index === true, named: Array.isArray(s.named) ? s.named : [] }
  } catch {
    return { index: false, named: [] }
  }
}

export function indexText(names) {
  return [
    `Skills you can open for this work. If one fits, Read ${LIBRARY}/<name>/SKILL.md and follow it before you start; if none does, carry on and don't mention this. Subagents can't see this list: put the path in their brief.`,
    ...names.map(n => `- ${n}: ${TRIGGERS[n].use}`),
  ].join('\n')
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
  if (event !== 'UserPromptSubmit') return {}
  const before = load(file)
  const { text, state } = advise(input.prompt, before, listed(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')))
  if (!text) return {}
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, JSON.stringify(state))
  return { hookSpecificOutput: { hookEventName: event, additionalContext: text } }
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
