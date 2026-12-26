import type { EngineInterface } from 'claude-code'

import { personText } from './goahead'
import { addedText, isInstructionFile } from './look'
import type { Said } from './scope'

// What the person typed this session, and what an edit adds to a file later sessions read. Shared by both hook files.

export const typed: string[] = [] // newest last
const saidAt = new Map<string, number>() // when; a prompt from before a resume has no time
export const history = { isLoaded: false }

export function forgetTyped(): void {
  typed.length = 0
  saidAt.clear()
  history.isLoaded = false
}

export async function addTyped($: EngineInterface, text: string): Promise<void> {
  typed.push(text)
  const now = await $.clock.now().catch(() => undefined)
  if (now !== undefined) saidAt.set(text, now)
}

/** After a resume the earlier prompts are only in the transcript. */
export async function loadTyped($: EngineInterface): Promise<void> {
  if (history.isLoaded) return
  const past = await $.session.messages().catch(() => undefined)
  if (past === undefined) return // try again at the next prompt or stop
  history.isLoaded = true
  const earlier = past.filter(m => m.role === 'user' && !m.toolResults?.length).flatMap(m => personText(m.text) ?? [])
  typed.unshift(...earlier.filter(t => !typed.includes(t)))
}

/** The same with the time of each; NaN when it isn't known. */
export async function said($: EngineInterface): Promise<Said[]> {
  await loadTyped($)
  return typed.map(text => ({ text, at: saidAt.get(text) ?? Number.NaN }))
}

/** What a shell command writes to an instruction file with `>` or `>>`: a here-document's body, or the quoted text. */
export function addedByShell(command: string): { path: string; text: string } | undefined {
  const path = [...command.matchAll(/>>?\s*(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"'|;&<>()]+))/g)].map(m => m[1] ?? m[2] ?? m[3] ?? '').find(isInstructionFile)
  if (path === undefined) return undefined
  const here = /<<-?\s*(["']?)(\w+)\1[^\n]*\n([\s\S]*?)\n\s*\2\b/.exec(command)?.[3]
  const text = here ?? [...command.matchAll(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g)].map(m => (m[1] ?? m[2] ?? '').replace(/\\n/g, '\n')).filter(t => t !== path && t.includes(' ')).join('\n')
  return text === '' ? undefined : { path, text }
}

/** What the call would add to an instruction file, or undefined when it is not such an edit. */
export async function added($: EngineInterface, call: { file_path: string; content?: string; old_string?: string; new_string?: string }): Promise<{ path: string; text: string } | undefined> {
  const path = call.file_path
  if (!isInstructionFile(path)) return undefined
  if (call.content === undefined) return { path, text: addedText(call.old_string ?? '', call.new_string ?? '') }
  const before = await $.fs.read(path).catch(() => '')
  return { path, text: addedText(typeof before === 'string' ? before : '', call.content) }
}
