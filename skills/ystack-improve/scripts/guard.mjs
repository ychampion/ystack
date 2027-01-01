#!/usr/bin/env node
// A PreToolUse hook for the guards you accepted from /ystack-improve. It reads .claude/ystack-guards.json next to it and
// refuses a call that matches one, saying what to do instead. It costs no tokens until it refuses something.
// A guard must never be why no work gets done. It is off where the file it rests on is gone, and the same call made again
// goes through, for when the world has changed and the guard hasn't. Only a guard marked strict keeps refusing, also
// without that file: what it stops can't be undone, so the person decides.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const KINDS = { command: ['Bash', 'PowerShell'], path: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'] }

/**
 * The part of a command that runs: quoted text, comments and heredocs only talk about commands. What a quote runs with
 * $(...) is kept. A quote that never closes hides nothing.
 */
export function running(cmd, isPowerShell = false) {
  const escape = isPowerShell ? '`' : '\\'
  const end = cmd.length
  let i = 0
  let bodies = []

  const skipBodies = () => {
    for (const { word, isIndented } of bodies) {
      while (i < end) {
        const stop = cmd.indexOf('\n', i)
        const line = cmd.slice(i, stop < 0 ? end : stop).replace(/\r$/, '')
        i = stop < 0 ? end : stop + 1
        if ((isIndented ? line.replace(/^\t+/, '') : line) === word) break
      }
    }
    bodies = []
  }

  /** From after an opening quote to after the closing one. */
  const quoted = (q, hasEscapes, depth) => {
    const from = i
    let text = ''
    let words = ''
    let runs = ''
    const add = s => ((text += s), (words += s))
    while (i < end && cmd[i] !== q) {
      if (hasEscapes && cmd[i] === escape) {
        add(cmd.slice(i, i + 2))
        i += 2
      } else if (q === '"' && cmd.startsWith('$(', i) && !cmd.startsWith('$((', i) && depth < 50) {
        i += 2
        const inner = `$(${code(depth + 1)})`
        text += inner
        runs += ` ${inner}`
      } else add(cmd[i++])
    }
    if (i >= end) return cmd.slice(from - 1).replace(/<<-?\s*(["']?)[A-Za-z_]\w*\1[\s\S]*/, '')
    i++
    return /\s/.test(words) ? `""${runs}` : text
  }

  /** Up to the end, or to the bracket that closes a $( when nested. */
  const code = depth => {
    let out = ''
    let brackets = 0
    let isEscaped = false
    while (i < end) {
      const c = cmd[i]
      const isStart = !isEscaped && (i === 0 || /[\s;&|()]/.test(cmd[i - 1]))
      isEscaped = false
      if (c === escape) {
        out += cmd.slice(i, i + 2)
        i += 2
        isEscaped = true
      } else if (isPowerShell && /^@["']\r?\n/.test(cmd.slice(i, i + 4))) {
        const close = cmd.indexOf(`\n${cmd[i + 1]}@`, i)
        i = close < 0 ? end : close + 3
        out += '""'
      } else if (isPowerShell && cmd.startsWith('<#', i)) {
        const close = cmd.indexOf('#>', i)
        i = close < 0 ? end : close + 2
      } else if (c === '#' && isStart) {
        const stop = cmd.indexOf('\n', i)
        i = stop < 0 ? end : stop
      } else if (c === '"' || c === "'") {
        i++
        out += quoted(c, c === '"' || (!isPowerShell && cmd[i - 2] === '$'), depth)
      } else if (!isPowerShell && cmd.startsWith('((', i) && cmd.indexOf('))', i) > 0) {
        const close = cmd.indexOf('))', i) + 2
        out += cmd.slice(i, close)
        i = close
      } else if (!isPowerShell && cmd.startsWith('<<<', i)) {
        out += '<<<'
        i += 3
      } else if (!isPowerShell && cmd.startsWith('<<', i)) {
        const at = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([A-Za-z_][^\s;&|<>()'"]*))/.exec(cmd.slice(i, i + 200))
        if (at) bodies.push({ word: at[2] ?? at[3] ?? at[4], isIndented: at[1] === '-' })
        out += at?.[0] ?? '<<'
        i += at?.[0].length ?? 2
      } else {
        i++
        if (c === ')' && depth > 0 && brackets-- === 0) return out
        if (c === '(') brackets++
        out += c
        if (c === '\n' && bodies.length > 0) skipBodies()
      }
    }
    return out
  }
  return code(0)
}

/** Whether a guard stops this call. `on` is 'command' or 'path'; `unless` lets a match through; `quoted` looks inside quotes too, for a commit message. */
export function stops(guard, tool, input) {
  if (!KINDS[guard.on]?.includes(tool)) return false
  const text = guard.on === 'command' ? (guard.quoted ? String(input?.command ?? '') : running(String(input?.command ?? ''), tool === 'PowerShell')) : String(input?.file_path ?? input?.notebook_path ?? '').replace(/\\/g, '/')
  return text !== '' && new RegExp(guard.match, 'i').test(text) && !(guard.unless && new RegExp(guard.unless, 'i').test(text))
}

/** Whether the file a fix rests on is still there, and still says what it did. Without one, nothing here can tell. */
export function holds(needs, root) {
  if (!needs?.file) return true
  const file = join(root, needs.file)
  if (!existsSync(file)) return false
  try {
    return !needs.has || new RegExp(needs.has, 'im').test(readFileSync(file, 'utf8'))
  } catch {
    return true // a folder, or not readable: it is there
  }
}

/** What Claude is told when a guard steps in. */
export const refusal = g =>
  `${g.say}${g.while ? ` (This holds while ${g.while}.)` : ''} ${g.strict ? 'If that has changed, tell the person: only they can lift this one. Go on with the rest of the work meanwhile.' : 'If that has changed or this is meant, tell the person in a line and make the same call again: it will go through.'}`

/** True the second time a session makes the same call, and for that guard from then on. Claude words the description anew each time, so only the command or the path counts. */
function isInsisted(g, session, call) {
  const dir = join(tmpdir(), `ystack-guards-${process.getuid?.() ?? ''}`)
  const mark = text => join(dir, createHash('sha256').update(JSON.stringify([session, g.id, text])).digest('hex').slice(0, 32))
  if (existsSync(mark('off'))) return true
  const isAgain = existsSync(mark(call))
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(mark(isAgain ? 'off' : call), '')
  return isAgain
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const { tool_name, tool_input, session_id } = JSON.parse(readFileSync(0, 'utf8'))
    const claude = join(dirname(fileURLToPath(import.meta.url)), '..')
    const root = process.env.CLAUDE_PROJECT_DIR || dirname(claude)
    const { guards } = JSON.parse(readFileSync(join(claude, 'ystack-guards.json'), 'utf8'))
    const hit = guards.find(g => stops(g, tool_name, tool_input) && (g.strict || (holds(g.needs, root) && !isInsisted(g, session_id, g.on === 'command' ? String(tool_input.command).trim() : tool_input.file_path ?? tool_input.notebook_path))))
    if (hit) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: refusal(hit) } }))
  } catch {
    // A guard that can't be read stops nothing.
  }
}
