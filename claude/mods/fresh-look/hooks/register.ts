import type { EngineInterface, Register } from 'claude-code'

import { EVERYWHERE, type Scoped, askedSteps, givenKey, goKey, isPlainYes, listText, offerText, offeredKey, parseGoArgs, readGiven, readYeses, repeatedSteps, LIMIT_SYSTEM, agentText, isClear, isOwnCommand, limitInput, mayLimit, personText, standingText } from './goahead'
import { FRAMING, JUDGE_SYSTEM, addedText, canReadAll, cautionReason, isGiven, isInstructionFile, isInstructionWork, judgeInput, nudge, refusal, restraints, soundsHeldBack, unattributed, WORK } from './look'

// Claude's caution is useful once and expensive as a standing rule. Four parts, each with its own setting:
// the write gate (tool.call), the framing line (prompt.submit), the fresh look at a stop (classic.Stop), and
// /go-ahead, a yes the person gives once instead of at the end of every turn. Subagents get the framing and the yes too.

const typed: string[] = [] // what the person typed this session, newest last
const asks = new Map<string, string>() // subagent id -> its task
const agentYeses = new Map<string, string[]>() // subagent id -> the standing yes it was given
const looked = new Set<string>() // loops already given a fresh look for the current request
let isInstructionTurn = false
let isFramed = false
let isLoaded = false
let isHistoryWhole = false // everything the person typed is in `typed`; without that a standing yes never overrides a stop
let lastClear = '' // the last approval and prompts the model found no limit in
let isStandingSent = false // the standing yeses went to the model since the start or the last compaction
let asked: string[] = [] // the shipping steps Claude's last message asked a yes for
let offer: string | undefined // a /go-ahead to suggest when this turn ends

const isPerson = (kind: string): boolean => kind === 'composer' || kind === 'bridge' || kind === 'sdk'

/** Only the person's own keyboard or phone gives a standing yes: `claude -p`, a plugin or another session could be an agent. */
const isOwnHand = (kind: string): boolean => kind === 'composer' || kind === 'bridge'

/** Never throws: the other parts must work without it. */
async function standing($: EngineInterface): Promise<Scoped[]> {
  const root = await $.session.root().catch(() => undefined)
  if (root === undefined) return []
  const here = readYeses(await $.store.get(goKey(root)).catch(() => undefined))
  const wide = readYeses(await $.store.get(EVERYWHERE).catch(() => undefined))
  return [...here.map(y => ({ ...y, isEverywhere: false })), ...wide.map(y => ({ ...y, isEverywhere: true }))]
}

/** Counts a plain yes to a shipping step; the second one for a step readies the offer, once per folder. */
async function countYes($: EngineInterface, steps: readonly string[]): Promise<void> {
  const root = await $.session.root()
  const now = await $.clock.now()
  const given = [...readGiven(await $.store.get(givenKey(root))), { steps: [...steps], at: now }].slice(-20)
  await $.store.set(givenKey(root), given)
  if ((await $.store.get(offeredKey(root))) === true) return
  const again = repeatedSteps(given, await standing($), now)
  if (again.length > 0) offer = offerText(again)
}

async function makeOffer($: EngineInterface): Promise<void> {
  if (offer === undefined) return
  const text = offer
  offer = undefined
  await $.store.set(offeredKey(await $.session.root()), true)
  $.ui.toast(`fresh-look: you keep saying yes to the same steps. To say it once: ${text}`, { timeoutMs: 12_000 })
  void $.prompt.suggest({ text })
}

/** After a resume the earlier prompts are only in the transcript. */
async function loadTyped($: EngineInterface): Promise<void> {
  if (isLoaded) return
  const past = await $.session.messages().catch(() => undefined)
  if (past === undefined) return // try again at the next prompt or stop
  isLoaded = true
  const earlier = past.filter(m => m.role === 'user' && !m.toolResults?.length).flatMap(m => personText(m.text) ?? [])
  typed.unshift(...earlier.filter(t => !typed.includes(t)))
  // A conversation that goes on from a summary has lost the earlier prompts.
  isHistoryWhole = !past.some(m => /^\s*This session is being continued from a previous conversation/i.test(m.text))
}

/** The standing yeses, when nothing the person typed could be missing from view; otherwise none. */
async function usableYeses($: EngineInterface): Promise<Scoped[]> {
  await loadTyped($)
  return isHistoryWhole && typed.length > 0 && canReadAll(typed) ? await standing($) : []
}

/** What a new subagent may be told is approved: nothing once anything the person typed might limit it. */
async function yesesForAgent($: EngineInterface): Promise<Scoped[]> {
  const yeses = await usableYeses($) // reads the history first, so an old limit counts
  if (yeses.length === 0 || mayLimit(typed)) return []
  const prompt = limitInput(typed, yeses.map(y => y.text))
  if (prompt !== lastClear) {
    const r = await $.model.complete({ model: await $.session.model(), system: LIMIT_SYSTEM, prompt, maxTokens: 2000, timeoutMs: 30_000 })
    if (!r.isAnswered || !isClear(r.text)) return []
    lastClear = prompt
  }
  return yeses
}

/** What a subagent was told, less what the person has taken back or limited since. */
async function stillGiven($: EngineInterface, id: string): Promise<string[]> {
  const told = agentYeses.get(id) ?? []
  if (told.length === 0) return []
  const now = new Set((await usableYeses($)).map(y => y.text))
  return mayLimit(typed) ? [] : told.filter(t => now.has(t))
}

/** What the call would add to an instruction file, or undefined when it is not such an edit. */
async function added($: EngineInterface, call: { file_path: string; content?: string; old_string?: string; new_string?: string }): Promise<{ path: string; text: string } | undefined> {
  const path = call.file_path
  if (!isInstructionFile(path)) return undefined
  if (call.content === undefined) return { path, text: addedText(call.old_string ?? '', call.new_string ?? '') }
  const before = await $.fs.read(path).catch(() => '')
  return { path, text: addedText(typeof before === 'string' ? before : '', call.content) }
}

async function freshLook($: EngineInterface, loop: string, said: readonly string[], message: string, waiting: readonly unknown[] | undefined, yeses: readonly string[] = []): Promise<string | undefined> {
  if (looked.has(loop) || (waiting && waiting.length > 0)) return undefined
  if (!soundsHeldBack(message) && (yeses.length === 0 || askedSteps(message).length === 0)) return undefined
  looked.add(loop)
  const r = await $.model
    .complete({ model: await $.session.model(), system: JUDGE_SYSTEM, prompt: judgeInput(said, message, yeses), maxTokens: 2000, timeoutMs: 90_000 })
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
  const isGoOn = options.goAhead !== false

  on('session.start', async ($, e, next) => {
    isFramed = false // also after /clear, which keeps the process
    isStandingSent = false
    asked = []
    offer = undefined
    typed.length = 0 // read again from the conversation that starts now
    isLoaded = false
    isHistoryWhole = false
    asks.clear()
    agentYeses.clear()
    await $.command.register({ name: 'fresh-look', description: "List the rules in this project's memory notes that Claude added and you never gave, ready to rework or delete" })
    if (isGoOn) await $.command.register({ name: 'go-ahead', description: 'Say yes once to steps Claude keeps asking about (commit, push, deploy); no text lists what you approved', argumentHint: '[--everywhere] <what, in your words> | remove <n>' })
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (!isPerson(e.origin.kind)) return next(e)
    await loadTyped($)
    isInstructionTurn = e.command !== undefined || isInstructionWork(e.text)
    if (e.command !== undefined) {
      if (!isOwnCommand(e.command.name) && e.command.args.trim() !== '') typed.push(e.command.args) // "/review but don't push" is the person's word too
      return next(e)
    }
    typed.push(e.text)
    looked.delete('main')
    if (isGoOn && asked.length > 0 && isPlainYes(e.text)) await countYes($, asked).catch(() => undefined)
    asked = []
    const extra: string[] = []
    if (isFramingOn && !isFramed) extra.push(FRAMING)
    isFramed = true
    if (isGoOn && !isStandingSent) {
      const yeses = await standing($)
      if (yeses.length > 0) extra.push(standingText(yeses))
      isStandingSent = true
    }
    return next(extra.length === 0 ? e : { ...e, context: [...(e.context ?? []), ...extra] })
  }).catch(($, e, next) => next(e))

  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    isFramed = false // the line went with the old messages
    isStandingSent = false
    return done
  }).catch(($, e, next) => next(e))

  on('agent.spawn', async ($, e, next) => {
    const isNew = !e.fork && e.resume === undefined // a fork has the conversation, a resumed agent its first brief
    const yeses = isGoOn && isNew ? await yesesForAgent($).catch(() => []) : []
    const extra = isNew ? [...(isFramingOn ? [WORK] : []), ...(yeses.length > 0 ? [agentText(yeses)] : [])] : []
    const r = await next(extra.length === 0 ? e : { ...e, prompt: [e.prompt, ...extra].join('\n\n') })
    const id = (r as { agentId?: string }).agentId
    if (id !== undefined && e.resume === undefined) {
      asks.set(id, e.prompt)
      agentYeses.set(id, yeses.map(y => y.text))
    }
    return r
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    if (!isGateOn || isInstructionTurn || (e.tool !== 'Write' && e.tool !== 'Edit')) return next(e)
    const edit = await added($, e)
    if (edit === undefined) return next(e)
    await loadTyped($)
    const own = restraints(edit.text).filter(l => !isGiven(l, typed))
    return own.length === 0 ? next(e) : { deny: refusal(edit.path, own) }
  }).catch(($, e, next) => next(e))

  on('classic.Stop', async ($, e, next) => {
    if (e.stop_hook_active) {
      asked = isGoOn ? askedSteps(e.last_assistant_message ?? '') : []
      return next(e)
    }
    const message = e.last_assistant_message ?? ''
    const yeses = isGoOn ? (await usableYeses($)).map(y => y.text) : []
    const reason = isLookOn ? await freshLook($, 'main', typed, message, e.background_tasks, yeses) : undefined
    if (reason) return { block: reason }
    if (isGoOn) {
      asked = askedSteps(message)
      await makeOffer($).catch(() => undefined)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('classic.SubagentStop', async ($, e, next) => {
    if (!isLookOn || e.stop_hook_active) return next(e)
    const task = asks.get(e.agent_id)
    const yeses = isGoOn ? await stillGiven($, e.agent_id).catch(() => []) : []
    const said = [...(yeses.length > 0 ? typed : []), ...(task === undefined ? [] : [task])]
    const reason = await freshLook($, e.agent_id, said, e.last_assistant_message ?? '', e.background_tasks, yeses)
    return reason ? { block: reason } : next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'go-ahead' }, async ($, e, next) => {
    if (!isGoOn) return next(e)
    const a = parseGoArgs(e.args)
    const all = await standing($)
    if (a.kind === 'list') return { text: listText(all) }
    if (!isOwnHand(e.origin.kind)) return { text: 'Only you can give or take back a standing yes: type the command yourself.' }
    const root = await $.session.root()
    if (a.kind === 'remove') {
      const hit = all[a.n - 1]
      if (!hit) return { text: `No number ${a.n}.\n${listText(all)}` }
      const key = hit.isEverywhere ? EVERYWHERE : goKey(root)
      await $.store.set(key, readYeses(await $.store.get(key)).filter(y => y.text !== hit.text))
      return { text: `Taken back: ${hit.text}`, context: [`fresh-look: the person took back their standing yes "${hit.text}". Ask again before those steps.`] }
    }
    const key = a.isEverywhere ? EVERYWHERE : goKey(root)
    const yes = { text: a.text, at: await $.clock.now() }
    await $.store.set(key, [...readYeses(await $.store.get(key)).filter(y => y.text !== a.text), yes])
    return { text: `Standing yes ${a.isEverywhere ? 'in every folder' : 'in this folder'}: ${a.text}\nClaude won't ask again for what it names. /go-ahead lists them, /go-ahead remove <n> takes one back.`, context: [standingText([yes])] }
  })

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
