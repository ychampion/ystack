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
  const TO_FILE = /(?:\d|&)?>>?\s*(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"'|;&<>()]+))/g
  const target = (line: string) => [...line.matchAll(TO_FILE)].map(m => m[1] ?? m[2] ?? m[3] ?? '').find(isInstructionFile)
  // Here-documents first: the body belongs to the file its own line names. Then each command by itself.
  let found: { path: string; text: string } | undefined
  const rest = command.replace(/^([^\n]*<<-?\s*(["']?)(\w+)\2[^\n]*)\n([\s\S]*?)\n[ \t]*\3(?=\s|$)/gm, (_, line: string, _q, _end, body: string) => {
    const own = line.split(/&&|\|\||;/).find(part => part.includes('<<')) ?? line
    const path = target(own)
    if (path !== undefined && body !== '') found ??= { path, text: body }
    return line.replace(own, '')
  })
  if (found) return found
  const plain = rest.replace(/'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g, q => '_'.repeat(q.length))
  for (let at = 0; at < rest.length; ) {
    const end = /&&|\|\||[;\n]/.exec(plain.slice(at))
    const part = rest.slice(at, end ? at + end.index : undefined)
    at = end ? at + end.index + end[0].length : rest.length
    const path = target(part)
    if (path === undefined) continue
    const text = [...part.matchAll(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g)].map(m => (m[1] ?? m[2] ?? '').replace(/\\n/g, '\n')).filter(t => t !== path && t.includes(' ')).join('\n')
    if (text !== '') return { path, text }
  }
  return undefined
}

/** What the call would add to an instruction file, or undefined when it is not such an edit. */
export async function added($: EngineInterface, call: { file_path: string; content?: string; old_string?: string; new_string?: string }): Promise<{ path: string; text: string } | undefined> {
  const path = call.file_path
  if (!isInstructionFile(path)) return undefined
  if (call.content === undefined) return { path, text: addedText(call.old_string ?? '', call.new_string ?? '') }
  const before = await $.fs.read(path).catch(() => '')
  return { path, text: addedText(typeof before === 'string' ? before : '', call.content) }
}
