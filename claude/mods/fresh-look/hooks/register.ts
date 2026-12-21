import type { EngineInterface, Register } from 'claude-code'

import { FRAMING, JUDGE_SYSTEM, addedText, cautionReason, isGiven, isInstructionFile, isInstructionWork, judgeInput, nudge, refusal, restraints, soundsHeldBack, unattributed } from './look'

// Claude's caution is useful once and expensive as a standing rule. Three parts, each with its own setting:
// the write gate (tool.call), the framing line (prompt.submit), the fresh look at a stop (classic.Stop).

const typed: string[] = [] // what the person typed this session, newest last
const asks = new Map<string, string>() // subagent id -> its task
const looked = new Set<string>() // loops already given a fresh look for the current request
let isInstructionTurn = false
let isFramed = false
let isLoaded = false

const isPerson = (kind: string): boolean => kind === 'composer' || kind === 'bridge' || kind === 'sdk'

/** After a resume the earlier prompts are only in the transcript. */
async function loadTyped($: EngineInterface): Promise<void> {
  if (isLoaded) return
  isLoaded = true
  const past = await $.session.messages().catch(() => [])
  const earlier = past.filter(m => m.role === 'user' && m.text.trim() !== '' && !m.toolResults?.length && !m.text.trimStart().startsWith('<')).map(m => m.text)
  typed.unshift(...earlier.filter(t => !typed.includes(t)).slice(-60))
}

/** What the call would add to an instruction file, or undefined when it is not such an edit. */
async function added($: EngineInterface, call: { file_path: string; content?: string; old_string?: string; new_string?: string }): Promise<{ path: string; text: string } | undefined> {
  const path = call.file_path
  if (!isInstructionFile(path)) return undefined
  if (call.content === undefined) return { path, text: addedText(call.old_string ?? '', call.new_string ?? '') }
  const before = await $.fs.read(path).catch(() => '')
  return { path, text: addedText(typeof before === 'string' ? before : '', call.content) }
}

async function freshLook($: EngineInterface, loop: string, said: readonly string[], message: string, waiting: readonly unknown[] | undefined): Promise<string | undefined> {
  if (looked.has(loop) || (waiting && waiting.length > 0) || !soundsHeldBack(message)) return undefined
  looked.add(loop)
  const r = await $.model
    .complete({ model: await $.session.model(), system: JUDGE_SYSTEM, prompt: judgeInput(said, message), maxTokens: 2000, timeoutMs: 90_000 })
    .catch(() => undefined)
  const why = r?.isAnswered ? cautionReason(r.text) : undefined
  if (why === undefined) return undefined
  $.ui.toast('fresh-look: that stop looked like caution, not something you asked for. Sent Claude back.', { timeoutMs: 8000 })
  return nudge(why)
}

export const register: Register = (on, options) => {
  const isGateOn = options.writeGate !== false
  const isFramingOn = options.framing !== false
  const isLookOn = options.heldBack !== false

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'fresh-look', description: "List the rules in this project's memory notes that Claude added and you never gave, ready to rework or delete" })
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (!isPerson(e.origin.kind)) return next(e)
    await loadTyped($)
    isInstructionTurn = e.command !== undefined || isInstructionWork(e.text)
    if (e.command !== undefined) return next(e)
    typed.push(e.text)
    looked.delete('main')
    if (!isFramingOn || isFramed) return next(e)
    isFramed = true
    return next({ ...e, context: [...(e.context ?? []), FRAMING] })
  }).catch(($, e, next) => next(e))

  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    isFramed = false // the line went with the old messages
    return done
  }).catch(($, e, next) => next(e))

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    const id = (r as { agentId?: string }).agentId
    if (id !== undefined && e.resume === undefined) asks.set(id, e.prompt)
    return r
  })

  on('tool.call', async ($, e, next) => {
    if (!isGateOn || isInstructionTurn || (e.tool !== 'Write' && e.tool !== 'Edit')) return next(e)
    const edit = await added($, e)
    if (edit === undefined) return next(e)
    await loadTyped($)
    const own = restraints(edit.text).filter(l => !isGiven(l, typed))
    return own.length === 0 ? next(e) : { deny: refusal(edit.path, own) }
  }).catch(($, e, next) => next(e))

  on('classic.Stop', async ($, e, next) => {
    if (!isLookOn || e.stop_hook_active) return next(e)
    const reason = await freshLook($, 'main', typed, e.last_assistant_message ?? '', e.background_tasks)
    return reason ? { block: reason } : next(e)
  }).catch(($, e, next) => next(e))

  on('classic.SubagentStop', async ($, e, next) => {
    if (!isLookOn || e.stop_hook_active) return next(e)
    const task = asks.get(e.agent_id)
    const reason = await freshLook($, e.agent_id, task === undefined ? [] : [task], e.last_assistant_message ?? '', e.background_tasks)
    return reason ? { block: reason } : next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'fresh-look' }, async $ => {
    const home = ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')
    const dir = `${home}/.claude/projects/${(await $.session.root()).replace(/[^a-zA-Z0-9]/g, '-')}/memory`
    const rows: string[] = []
    let notes = 0
    for (const f of await $.fs.list(dir).catch(() => [])) {
      if (f.kind !== 'file' || !f.name.endsWith('.md') || f.name === 'MEMORY.md') continue
      const text = await $.fs.read(`${dir}/${f.name}`).catch(() => undefined)
      if (typeof text !== 'string') continue
      const own = unattributed(text)
      if (own.length === 0) continue
      notes++
      rows.push(`${f.name}`, ...own.slice(0, 4).map(l => `  - ${l.length > 150 ? `${l.slice(0, 149)}…` : l}`))
    }
    if (notes === 0) return { text: `Nothing in ${dir} holds Claude back without saying you asked for it.` }
    void $.prompt.suggest({
      text: 'Go through the notes /fresh-look listed. For each rule: if I said it, quote me; if it records one incident, rewrite it as what happened and when; if it no longer applies, delete it. Back up the folder first and show me the diff.',
    })
    return { text: [`${notes} ${notes === 1 ? 'note holds a line' : 'notes hold lines'} that would hold Claude back, with nothing to say you asked for it. Some may be plain technical facts worth keeping:`, '', ...rows, '', 'Press Tab to have Claude go through them with you: keep, reword as what happened, or delete.'].join('\n') }
  })
}
