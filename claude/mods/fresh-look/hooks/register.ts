import type { EngineInterface, Register } from 'claude-code'

import { EVERYWHERE, type Scoped, askedSteps, givenKey, goKey, isPlainYes, listText, offerText, offeredKey, parseGoArgs, readGiven, readYeses, repeatedSteps, agentText, isOwnCommand, mayLimit, standingText } from './goahead'
import { SECURITY_SYSTEM, withSecurity } from './asking'
import { answerAsking, registerExtras, securityFor, securityText } from './extras'
import { BRIEF_SYSTEM, FRAMING, JUDGE_SYSTEM, cautionReason, isGiven, isInstructionWork, judgeInput, nudge, refusal, restraints, soundsHeldBack, WORK } from './look'
import { lasting, limitIn } from './scope'
import { addTyped, added, addedByShell, forgetTyped, history, loadTyped, typed } from './typed'

// Claude's caution is useful once and expensive as a standing rule. Four parts, each with its own setting:
// the write gate (tool.call), the framing line (prompt.submit), the fresh look at a stop (classic.Stop), and
// /go-ahead, a yes the person gives once instead of at the end of every turn. Subagents get the framing and the yes too.

const shown = new Set<string>() // loops that already got the project's security doc for the current request
const asks = new Map<string, string>() // subagent id -> its task
const agentYeses = new Map<string, string[]>() // subagent id -> the standing yes it was given
const looked = new Set<string>() // loops already given a fresh look for the current request
let isInstructionTurn = false
let isFramed = false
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

/** The standing yeses; none while the person's earlier prompts can't be read. */
async function usableYeses($: EngineInterface): Promise<Scoped[]> {
  await loadTyped($)
  return history.isLoaded ? await standing($) : []
}

/** What a new subagent is told is approved. The main session has read everything and its brief wins, so a plain check is enough. */
async function yesesForAgent($: EngineInterface): Promise<Scoped[]> {
  const yeses = await usableYeses($) // reads the history first, so an old limit counts
  return mayLimit(typed) ? [] : yeses
}

/** What a subagent was told, less what the person has taken back or limited since. */
async function stillGiven($: EngineInterface, id: string): Promise<string[]> {
  const told = agentYeses.get(id) ?? []
  if (told.length === 0) return []
  const now = new Set((await usableYeses($)).map(y => y.text))
  return mayLimit(typed) ? [] : told.filter(t => now.has(t))
}

type Stopped = { loop: string; message: string; waiting: readonly unknown[] | undefined; brief?: string; yesesNow: () => Promise<string[]> }
type Parts = { isLookOn: boolean; isDocOn: boolean }

async function freshLook($: EngineInterface, { loop, message, waiting, brief, yesesNow }: Stopped, { isLookOn, isDocOn }: Parts): Promise<string | undefined> {
  if (waiting && waiting.length > 0) return undefined
  const doc = isDocOn && !shown.has(loop) ? await securityFor($, message).catch(() => undefined) : undefined
  if (doc !== undefined) shown.add(loop)
  const unjudged = doc && securityText(doc) // no judge for this stop: Claude reads the doc and decides itself
  if (!isLookOn || looked.has(loop)) return unjudged
  const yeses = await yesesNow()
  if (!soundsHeldBack(message) && (yeses.length === 0 || askedSteps(message).length === 0)) return unjudged
  looked.add(loop)
  const model = await $.session.model()
  const seen = JSON.stringify([typed, yeses])
  const system = [JUDGE_SYSTEM, ...(brief === undefined ? [] : [BRIEF_SYSTEM]), ...(doc ? [SECURITY_SYSTEM] : [])].join('\n')
  const input = judgeInput(typed, message, yeses, brief)
  const r = await $.model.complete({ model, system, prompt: doc ? withSecurity(input, doc.part) : input, maxTokens: 2000, timeoutMs: 90_000 }).catch(() => undefined)
  const why = r?.isAnswered ? cautionReason(r.text) : undefined
  if (why === undefined || JSON.stringify([typed, await yesesNow()]) !== seen) return undefined // the person typed or took a yes back meanwhile
  $.ui.toast('fresh-look: that stop looked like caution, not something you asked for. Sent Claude back.', { timeoutMs: 8000 })
  return doc ? `${nudge(why)}\n\n${securityText(doc)}` : nudge(why)
}

export const register: Register = (on, options) => {
  const isGateOn = options.writeGate !== false
  const isFramingOn = options.framing !== false
  const isLookOn = options.heldBack !== false
  const isGoOn = options.goAhead !== false
  const parts: Parts = { isLookOn, isDocOn: options.securityDoc === true }

  on('session.start', async ($, e, next) => {
    isFramed = false // also after /clear, which keeps the process
    isStandingSent = false
    asked = []
    offer = undefined
    forgetTyped() // read again from the conversation that starts now
    shown.clear()
    asks.clear()
    agentYeses.clear()
    await $.command.register({ name: 'fresh-look', description: "List the rules in CLAUDE.md, AGENTS.md and memory that you never gave, whose end has passed, or that were only meant for the moment" })
    if (isGoOn) await $.command.register({ name: 'go-ahead', description: 'Say yes once to steps Claude keeps asking about (commit, push, deploy); no text lists what you approved', argumentHint: '[--everywhere] <what, in your words> | remove <n>' })
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (!isPerson(e.origin.kind)) return next(e)
    await loadTyped($)
    isInstructionTurn = e.command !== undefined || isInstructionWork(e.text)
    if (e.command !== undefined) {
      if (!isOwnCommand(e.command.name) && e.command.args.trim() !== '') await addTyped($, e.command.args) // "/review but don't push" is the person's word too
      return next(e)
    }
    await addTyped($, e.text)
    looked.delete('main')
    shown.delete('main')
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

  registerExtras(on, options) // before the write gate: keepScope's answer, with the person's limit, is the better one

  on('tool.call', async ($, e, next) => {
    const isShell = e.tool === 'Bash' || e.tool === 'PowerShell'
    if (!isGateOn || isInstructionTurn || (e.tool !== 'Write' && e.tool !== 'Edit' && !isShell)) return next(e)
    const shell = isShell ? addedByShell(e.command) : undefined
    const edit = shell ? await added($, { file_path: shell.path, content: shell.text }) : isShell ? undefined : await added($, e)
    if (edit === undefined) return next(e)
    await loadTyped($)
    // With keepScope, "don't touch auth for now" gives no rule without an end; a line that keeps a limit may lean on it.
    const forGood = options.keepScope === true ? lasting(typed) : typed
    const own = restraints(edit.text).filter(l => !isGiven(l, limitIn(l) === undefined && !isShell ? forGood : typed))
    return own.length === 0 ? next(e) : { deny: `${refusal(edit.path, own)}${isShell ? '\nNothing else in that command ran either.' : ''}` }
  }).catch(($, e, next) => next(e))

  on('classic.Stop', async ($, e, next) => {
    if (e.stop_hook_active) {
      asked = isGoOn ? askedSteps(e.last_assistant_message ?? '') : []
      return next(e)
    }
    const message = e.last_assistant_message ?? ''
    const yesesNow = async () => (isGoOn ? (await usableYeses($)).map(y => y.text) : [])
    const reason = isLookOn || parts.isDocOn ? await freshLook($, { loop: 'main', message, waiting: e.background_tasks, yesesNow }, parts) : undefined
    if (reason) return { block: reason }
    if (isGoOn) {
      asked = askedSteps(message)
      await makeOffer($).catch(() => undefined)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('classic.SubagentStop', async ($, e, next) => {
    const answer = options.noAgentPermission === true ? await answerAsking($, e).catch(() => undefined) : undefined
    if (answer !== undefined) return { block: answer }
    if ((!isLookOn && !parts.isDocOn) || e.stop_hook_active) return next(e)
    const id = e.agent_id
    await loadTyped($)
    // A yes it was given and no longer has is a reason to stop, not one for a second opinion.
    if ((await stillGiven($, id)).length < (agentYeses.get(id) ?? []).length) return next(e)
    const reason = await freshLook($, { loop: id, message: e.last_assistant_message ?? '', waiting: e.background_tasks, brief: asks.get(id) ?? '(not available)', yesesNow: () => stillGiven($, id) }, parts)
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

}
