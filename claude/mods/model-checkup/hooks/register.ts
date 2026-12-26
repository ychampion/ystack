import type { EngineInterface, Register } from 'claude-code'

import { AUDIT, isAudit, isNew, modelKey, oldPins, remember } from './checkup'
import { type Hard, add, asList, listText, parse, retryPrompt, worthRetrying } from './ledger'
import { agentModel, upgradeText } from './upgrade'

// Models reminded about (or audited), kept across sessions: each model is mentioned once, ever.
const SEEN = 'seen'
const HARD = 'too-hard'
let keepsHard = false
/** The last task the person typed, for /too-hard. */
let task = ''
// Headless (claude -p, an SDK host): nobody sees a suggestion there, so it must not use up the one reminder.
let interactive = true

async function seen($: EngineInterface): Promise<string[]> {
  const v = await $.store.get(SEEN)
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

async function pinsNow($: EngineInterface): Promise<Record<string, string | undefined>> {
  return {
    ANTHROPIC_DEFAULT_OPUS_MODEL: await $.env.get('ANTHROPIC_DEFAULT_OPUS_MODEL'),
    ANTHROPIC_DEFAULT_SONNET_MODEL: await $.env.get('ANTHROPIC_DEFAULT_SONNET_MODEL'),
    CLAUDE_CODE_SUBAGENT_MODEL: await $.env.get('CLAUDE_CODE_SUBAGENT_MODEL'),
  }
}

const slash = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')
const lastPart = (p: string): string => slash(p).replace(/^.*\//, '')

/** Everything /model-checkup upgrade looks at. Read only. */
async function upgrade($: EngineInterface): Promise<string> {
  const own = await $.env.get('CLAUDE_CONFIG_DIR')
  const cfg = own ? slash(own) : `${slash((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '')}/.claude`
  let settings: { env?: unknown; modelSettings?: unknown } = {}
  try {
    settings = (JSON.parse(await $.fs.read(`${cfg}/settings.json`)) as typeof settings | null) ?? {}
  } catch {
    // no settings file, or one that can't be read: nothing is pinned there as far as this can tell
  }
  const agents: { name: string; model: string }[] = []
  for (const f of await $.fs.list(`${cfg}/agents`).catch(() => [])) {
    if (f.kind !== 'file' || !f.name.endsWith('.md')) continue
    const model = agentModel(await $.fs.read(`${cfg}/agents/${f.name}`).catch(() => ''))
    if (model !== undefined) agents.push({ name: f.name, model })
  }
  const model = await $.session.model()
  const hard = keepsHard ? worthRetrying(asList(await $.store.get(HARD)), model).length : 0
  return upgradeText({ model, env: await pinsNow($), settings, agents, hard })
}

async function tooHard($: EngineInterface, args: string): Promise<string> {
  const list = asList(await $.store.get(HARD))
  const model = await $.session.model()
  const ask = parse(args)
  if (ask.kind === 'list') return listText(list, model)
  if (ask.kind === 'add') {
    const h: Hard = { at: await $.clock.now(), model, note: ask.note, task, folder: lastPart(await $.session.cwd()) }
    await $.store.set(HARD, add(list, h))
    return `Kept: "${ask.note}" (${modelKey(model)}). A newer model will be offered it. /too-hard shows the list.`
  }
  const h = list[ask.n - 1]
  if (!h) return `There is no task ${ask.n}. /too-hard shows the list.`
  if (ask.kind === 'done') {
    await $.store.set(HARD, list.filter(x => x !== h))
    return `Took "${h.note}" off the list.`
  }
  const { isFilled } = await $.prompt.fill({ text: retryPrompt(h) })
  return isFilled ? `Task ${ask.n} is in the prompt box${h.folder ? ` (it was in ${h.folder})` : ''}. Send it when ready.` : retryPrompt(h)
}

/** The current model is new: suggest the audit once, then remember the model. */
async function check($: EngineInterface): Promise<void> {
  const model = await $.session.model()
  const list = await seen($)
  if (!isNew(model, list)) return
  await $.store.set(SEEN, remember(model, list))
  const pins = oldPins(model, await pinsNow($))
  if (pins.length > 0) $.ui.toast(`Subagents have not moved to ${modelKey(model)}: ${pins.join(', ')} still names an older model. /ystack-setup can move it.`, { timeoutMs: 20_000 })
  $.ui.toast(`First time on ${modelKey(model)}: ${AUDIT} checks your CLAUDE.md, skills and agents for wording that works against it. Tab to take it.`, { timeoutMs: 12_000 })
  void $.prompt.suggest({ text: AUDIT })
  const retry = keepsHard ? worthRetrying(asList(await $.store.get(HARD)), model).length : 0
  if (retry > 0) $.ui.toast(`${retry === 1 ? 'One task' : `${retry} tasks`} an older model could not do: /too-hard lists them to try on ${modelKey(model)}.`, { timeoutMs: 20_000 })
}

export const register: Register = (on, options) => {
  keepsHard = options.tooHard === true

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: 'model-checkup', description: 'After a new model: `upgrade` lists what is still set for the old one and what to run', argumentHint: '[upgrade]' })
    if (keepsHard) await $.command.register({ name: 'too-hard', description: 'Keep a task this model could not do, to try on a newer one', argumentHint: '[what went wrong | try 1 | done 1]' })
    interactive = e.isInteractive
    if (interactive) void check($)
    return started
  })

  // A /model switch has no event of its own: look again when a turn ends, the moment a suggestion is shown.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (interactive && e.agentId === undefined) await check($)
    return done
  })

  on('command.run', { command: 'model-checkup' }, async $ => ({ text: await upgrade($) }))
  on('command.run', { command: 'too-hard' }, async ($, e, next) => (keepsHard ? { text: await tooHard($, e.args) } : next(e)))

  // Running the audit counts: no reminder later for this model.
  on('prompt.submit', async ($, e, next) => {
    if (keepsHard && !e.isMeta && e.command === undefined && (e.origin.kind === 'composer' || e.origin.kind === 'bridge') && !e.text.startsWith('/')) task = e.text
    if (isAudit(e.text)) {
      const model = await $.session.model()
      await $.store.set(SEEN, remember(model, await seen($)))
    }
    return next(e)
  })
}
