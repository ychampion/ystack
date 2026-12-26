import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import { endsAskingYes, heldForSecurity, noYesHere, onlyAsksYes, relevantSecurity, securityNote } from './asking'
import { behaviourRules, factsText, isMemoryNote } from './facts'
import { OFFER, type Reviewed, reportText, reviewText } from './report'
import { keepText, widened } from './scope'
import { added, addedByShell, said } from './typed'

// The parts of fresh-look that are off until turned on (keepScope, memoryFacts, noAgentPermission, securityDoc) and the /fresh-look report.

const pointedOut = new Set<string>() // limits and rules already pointed out, once each
const answered = new Set<string>() // agents already told that another agent can't approve, per kind of ask

async function hasInbox($: EngineInterface): Promise<boolean> {
  return (await $.tool.list().catch(() => [])).some(t => t.name === 'mcp__decision-inbox__ask')
}

/** The part of the project's SECURITY.md that bears on a message in which Claude held something back for security. */
export async function securityFor($: EngineInterface, message: string): Promise<{ path: string; part: string } | undefined> {
  if (!heldForSecurity(message)) return undefined
  const root = (await $.session.root()).replace(/\\/g, '/')
  for (const path of ['SECURITY.md', 'docs/SECURITY.md', '.claude/SECURITY.md']) {
    const text = await $.fs.read(`${root}/${path}`).catch(() => undefined)
    const part = typeof text === 'string' ? relevantSecurity(text, message) : undefined
    if (part !== undefined) return { path, part }
  }
  return undefined
}
export const securityText = (doc: { path: string; part: string }): string => securityNote(doc.path, doc.part)

/** Every file that steers sessions in this folder: the project's and the person's own. */
async function instructionFiles($: EngineInterface): Promise<{ path: string; name: string; isNote: boolean }[]> {
  const home = ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')
  const root = (await $.session.root()).replace(/\\/g, '/').replace(/\/+$/, '')
  const memory = `${home}/.claude/projects/${root.replace(/[^a-zA-Z0-9]/g, '-')}/memory`
  const out = ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', 'AGENTS.md'].map(name => ({ path: `${root}/${name}`, name, isNote: false }))
  for (const [dir, label] of [[`${root}/.claude/rules`, '.claude/rules'], [`${home}/.claude/rules`, '~/.claude/rules']] as const) {
    const found = await $.fs.list(dir).catch(() => [])
    out.push(...found.filter(f => f.kind === 'file' && f.name.endsWith('.md')).map(f => ({ path: `${dir}/${f.name}`, name: `${label}/${f.name}`, isNote: false })))
  }
  out.push({ path: `${home}/.claude/CLAUDE.md`, name: '~/.claude/CLAUDE.md', isNote: false })
  const notes = await $.fs.list(memory).catch(() => [])
  out.push(...notes.filter(f => f.kind === 'file' && f.name.endsWith('.md') && f.name !== 'MEMORY.md').map(f => ({ path: `${memory}/${f.name}`, name: `memory/${f.name}`, isNote: true })))
  return [...new Map(out.map(f => [f.path.toLowerCase(), f])).values()] // in the home folder the two .claude/rules are one
}

type AgentStop = { agent_id: string; stop_hook_active: boolean; last_assistant_message?: string; background_tasks?: readonly unknown[] }

/** What to answer an agent that stopped only to ask for a yes; once per agent. */
export async function answerAsking($: EngineInterface, e: AgentStop): Promise<string | undefined> {
  const key = `stop:${e.agent_id}`
  if (e.stop_hook_active || answered.has(key) || (e.background_tasks?.length ?? 0) > 0 || !endsAskingYes(e.last_assistant_message ?? '')) return undefined
  answered.add(key)
  return noYesHere(await hasInbox($), true)
}

/** The note as it will read, near enough: an edit's new text can lean on a quote that is already there. */
async function noteAfter($: EngineInterface, call: { file_path: string; content?: string; new_string?: string }): Promise<string> {
  if (call.content !== undefined) return call.content
  const before = await $.fs.read(call.file_path).catch(() => '')
  return `${typeof before === 'string' ? before : ''}\n${call.new_string ?? ''}`
}

/** Why a text should not be saved as it is, said once per rule. */
async function wrongWith($: EngineInterface, edit: { path: string; text: string }, note: () => Promise<string>, parts: { isKeepOn: boolean; isFactsOn: boolean }): Promise<string | undefined> {
  const wide = parts.isKeepOn ? widened(edit.text, await said($)).filter(w => !pointedOut.has(w.words)) : []
  const orders = parts.isFactsOn && isMemoryNote(edit.path) ? behaviourRules(edit.text, await note()).filter(r => !pointedOut.has(r)) : []
  if (wide.length + orders.length === 0) return undefined
  for (const key of [...wide.map(w => w.words), ...orders]) pointedOut.add(key)
  return [...(wide.length > 0 ? [keepText(edit.path, wide)] : []), ...(orders.length > 0 ? [factsText(edit.path, orders)] : [])].join('\n\n')
}

export function registerExtras(on: Parameters<Register>[0], options: PluginOptions): void {
  on('command.run', { command: 'fresh-look' }, async $ => {
    const now = await $.clock.now()
    const files: Reviewed[] = []
    let read = 0
    for (const f of await instructionFiles($)) {
      const text = await $.fs.read(f.path).catch(() => undefined)
      if (typeof text !== 'string') continue
      read++
      files.push({ file: f.name, ...reviewText(text, f.isNote, now) })
    }
    const report = reportText(files)
    if (report === undefined) return { text: `Read ${read} instruction and memory ${read === 1 ? 'file' : 'files'}: no rule without your word, no limit that has run out.` }
    void $.prompt.suggest({ text: OFFER })
    return { text: `${report}\n\nNothing was changed. Press Tab to have Claude go through them with you.` }
  })

  const isKeepOn = options.keepScope === true
  const isFactsOn = options.memoryFacts === true
  if (isKeepOn || isFactsOn) {
    const parts = { isKeepOn, isFactsOn }
    on('tool.call', { tool: ['Write', 'Edit'] }, async ($, e, next) => {
      const edit = await added($, e)
      const wrong = edit === undefined ? undefined : await wrongWith($, edit, () => noteAfter($, e), parts)
      return wrong === undefined ? next(e) : { deny: wrong }
    }).catch(($, e, next) => next(e))

    on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
      const edit = addedByShell(e.command)
      const wrong = edit === undefined ? undefined : await wrongWith($, edit, async () => edit.text, parts)
      return wrong === undefined ? next(e) : { deny: wrong }
    }).catch(($, e, next) => next(e))
  }

  if (options.noAgentPermission === true) {
    on('tool.call', { tool: 'SendMessage' }, async ($, e, next) => {
      const key = `send:${e.agentId ?? 'main'}`
      if (answered.has(key) || !onlyAsksYes(String(e.message ?? ''))) return next(e)
      answered.add(key)
      return { deny: noYesHere(await hasInbox($), false) }
    }).catch(($, e, next) => next(e))
  }
}
