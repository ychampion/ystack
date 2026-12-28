#!/usr/bin/env node
// A PreToolUse hook for the guards you accepted from /ystack-improve. It reads .claude/ystack-guards.json next to it and
// refuses a call that matches one, saying what to do instead. It costs no tokens until it refuses something.
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const KINDS = { command: ['Bash', 'PowerShell'], path: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'] }

function withoutHeredocs(cmd) {
  const out = []
  let end
  for (const line of cmd.split('\n')) {
    if (end !== undefined) {
      if (line.trim() === end) end = undefined
      continue
    }
    out.push(line)
    end = /<<-?\s*(['"]?)(\w+)\1/.exec(line)?.[2]
  }
  return out.join('\n')
}

/** The part of a command that runs: quoted text and heredocs only talk about commands. */
export const running = cmd => withoutHeredocs(cmd).replace(/(["'])(?:\\.|(?!\1)[\s\S])*\1/g, m => (/\s/.test(m) ? '""' : m.slice(1, -1)))

/** Whether a guard stops this call. `on` is 'command' or 'path'; `unless` lets a match through; `quoted` looks inside quotes too, for a commit message. */
export function stops(guard, tool, input) {
  if (!KINDS[guard.on]?.includes(tool)) return false
  const text = guard.on === 'command' ? (guard.quoted ? String(input?.command ?? '') : running(String(input?.command ?? ''))) : String(input?.file_path ?? input?.notebook_path ?? '').replace(/\\/g, '/')
  return text !== '' && new RegExp(guard.match, 'i').test(text) && !(guard.unless && new RegExp(guard.unless, 'i').test(text))
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const { tool_name, tool_input } = JSON.parse(readFileSync(0, 'utf8'))
    const { guards } = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'ystack-guards.json'), 'utf8'))
    const hit = guards.find(g => stops(g, tool_name, tool_input))
    if (hit) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: hit.say } }))
  } catch {
    // A guard that can't be read stops nothing.
  }
}
