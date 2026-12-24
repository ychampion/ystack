import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import { askedFor, capDenial, capFrom } from './cap.ts'
import { DEFAULT_KEYWORDS, EFFORTS, REVIEW_WORDS, classify, decide, type Classified, type Config, type Decision, type Effort, type Request, type Tier } from './route.ts'

function list(v: unknown, d = ''): string[] {
  const raw = Array.isArray(v) ? v.join(',') : typeof v === 'string' ? v : d
  return raw
    .split(/[,\n]/)
    .map(s => s.trim())
    .filter(Boolean)
}

const effortOf = (v: unknown, d: Effort): Effort => ((EFFORTS as readonly unknown[]).includes(v) ? (v as Effort) : d)
const str = (v: unknown, d: string) => (typeof v === 'string' && v.trim() ? v.trim() : d)

function configFrom(o: PluginOptions): Config {
  // reviewTier medium: plain reviews and verification go to medium; security, parsers, concurrency, debugging
  // and edge cases keep their own high keywords, which are checked first.
  const reviewMedium = o.reviewTier === 'medium'
  return {
    strongModel: str(o.strongModel, ''),
    fastModel: str(o.fastModel, 'haiku'),
    highEffort: effortOf(o.highEffort, 'high'),
    mediumEffort: effortOf(o.mediumEffort, 'medium'),
    keywords: {
      high: [...DEFAULT_KEYWORDS.high.filter(k => !(reviewMedium && REVIEW_WORDS.includes(k))), ...list(o.highKeywords)],
      medium: [...DEFAULT_KEYWORDS.medium, ...(reviewMedium ? REVIEW_WORDS : []), ...list(o.mediumKeywords)],
      fast: [...DEFAULT_KEYWORDS.fast, ...list(o.fastKeywords)],
    },
    unmatched: o.unmatched === 'leave' ? 'leave' : 'medium',
    bannedModels: list(o.bannedModels),
    fallbackModels: list(o.fallbackModels, 'opus, sonnet, haiku'),
    genericTypes: list(o.genericTypes, 'general-purpose'),
    enforce: o.enforce === true,
    classifier: o.classifier === 'haiku' ? 'haiku' : 'off',
  }
}

type Logged ={ task: string; model: string; effort: string; why: string }

// Per session. `pending` carries the decision made at the Agent tool call to the spawn it starts.
let log: Logged[] = []
let pending = new Map<string, Decision>()

// The effort of each agent, applied to its own model requests: by id once its spawn has answered, and by
// prompt until then, since its first request can come before that answer.
let efforts = new Map<string, Effort>()
let starting = new Set<{ prompt: string; effort: Effort }>()

// Agent calls let through whose agent hasn't started yet, and the ids of those that have.
let cap = 4
let launching = new Set<string>()
let started = new Set<string>()

const keyOf = (description: string, prompt: string) => `${description}\u0000${prompt}`

function remember(task: string, d: Decision) {
  log.push({ task: task.slice(0, 60) || '(no description)', model: d.model ?? 'as asked', effort: d.effort ?? 'as asked', why: d.why })
  if (log.length > 20) log = log.slice(-20)
}

/** Keyword rules, then (only when set to `haiku`) one small-model call for a task no rule matched. */
async function classifyTask($: EngineInterface, req: Request, cfg: Config): Promise<Classified> {
  const c = classify(req.description, req.prompt, req.subagentType, cfg.keywords)
  if (c.tier || cfg.classifier === 'off') return c
  try {
    const text = `Task: ${req.description}\n\n${req.prompt.slice(0, 2000)}`
    const label = await $.model.classify(text, ['high', 'medium', 'fast'], { model: cfg.fastModel })
    if (label === 'high' || label === 'medium' || label === 'fast') return { tier: label as Tier, why: 'the classifier model picked it' }
  } catch {
    // A failed classifier call leaves the task unmatched.
  }
  return c
}

/** The ids of the agents that are alive now, or undefined when the engine doesn't say. */
async function aliveNow($: EngineInterface): Promise<Set<string> | undefined> {
  const all = await $.agent.list().catch(() => undefined)
  return all && new Set<string>(all.filter(a => a.status === 'pending' || a.status === 'running' || a.status === 'waiting').map(a => a.id))
}

async function noteMain($: EngineInterface, text: string) {
  try {
    await $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } } as never)
  } catch {
    // The note is a courtesy: the decision log still has it.
  }
}

const strongText = (cfg: Config) => cfg.strongModel || "the session's model"

function tableText(cfg: Config): string {
  const lines = [
    'model-router table:',
    `- high (verification, review, security, unknown-cause bugs, concurrency, parsers): ${strongText(cfg)} at ${cfg.highEffort} effort`,
    `- medium (builds, features, refactors, tests, docs, research, fix rounds): ${strongText(cfg)} at ${cfg.mediumEffort} effort`,
    `- fast (locating files, log triage, classification, reshaping data, polling): ${cfg.fastModel}`,
    `- no rule matched: ${cfg.unmatched === 'medium' ? 'medium' : 'left as asked'}`,
    `Banned models: ${cfg.bannedModels.join(', ') || 'none'} (replaced with ${cfg.strongModel || 'the first allowed of'} ${cfg.strongModel ? `or, if banned, the first allowed of ` : ''}${cfg.fallbackModels.join(', ')}). Routed agent types: ${cfg.genericTypes.join(', ') || 'none'} (others keep their own model and effort${cfg.enforce ? ', except that enforce is on' : ''}).`,
    `Explicit choices: ${cfg.enforce ? 'overridden (enforce is on)' : 'kept'}. Classifier: ${cfg.classifier === 'off' ? 'off, keyword rules only, nothing is sent anywhere' : `${cfg.fastModel}, for tasks no rule matched`}.`,
    `Subagents at once: ${cap === 0 ? 'no limit' : `up to ${cap}`} this session (/model-router agents <number> changes it, 0 lifts it).`,
    '',
  ]
  if (log.length === 0) lines.push('No subagents routed this session yet.')
  else {
    lines.push(`Last ${log.length} decisions:`)
    for (const l of log) lines.push(`- ${l.task}: ${l.model}, effort ${l.effort} (${l.why})`)
  }
  return lines.join('\n')
}

/** The person's own words: typed, through Remote Control, or the prompt of a `claude -p` run. */
const isPerson = (o: { kind: string }): boolean => o.kind === 'composer' || o.kind === 'bridge' || o.kind === 'sdk'

export const register: Register = (on, options) => {
  const cfg = configFrom(options)
  cap = capFrom(options.maxAgents)

  on('session.start', async ($, e, next) => {
    log = []
    pending = new Map()
    efforts = new Map()
    starting = new Set()
    launching = new Set()
    started = new Set()
    cap = capFrom(options.maxAgents)
    await $.command.register({ name: 'model-router', description: 'Show the subagent routing table and recent decisions; "agents 8" sets how many may run at once' })
    return next(e)
  })

  on('command.run', { command: 'model-router' }, async ($, e) => {
    const set = /^\s*agents\s+(\S+)\s*$/i.exec(e.args ?? '')
    if (!set) return { text: tableText(cfg) }
    if (!isPerson(e.origin)) return { text: 'model-router: only the user can change the limit (type the command yourself).' }
    const n = capFrom(set[1], -1)
    if (n < 0) return { text: 'Give a whole number from 0 to 64, for example: /model-router agents 8' }
    cap = n
    return { text: cap === 0 ? 'No limit on subagents this session.' : `Up to ${cap} subagents at once this session.` }
  })

  // "Use 8 agents" from the person is their yes to that many, for this session.
  on('prompt.submit', async ($, e, next) => {
    if (cap > 0 && !e.command && isPerson(e.origin)) {
      const n = askedFor(e.text)
      if (n !== undefined && n > cap) {
        cap = n
        $.ui.toast(`model-router: up to ${cap} subagents at once this session, as you asked`)
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // The Agent tool call: decided here, never rewritten. Auto mode has reviewed the call as Claude wrote it, and
  // refuses one a hook changed since ("that check does not cover this call"). What the router picks is applied
  // after that review instead: the model at the spawn, the effort on the agent's own requests.
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    if (e.tool !== 'Agent') return next(e)
    const req: Request = {
      description: e.description,
      prompt: e.prompt,
      ...(e.subagent_type !== undefined ? { subagentType: e.subagent_type } : {}),
      ...(e.model !== undefined ? { model: e.model } : {}),
      ...(e.effort !== undefined ? { effort: e.effort } : {}),
      fork: e.subagent_type === 'fork',
    }
    const d = decide(req, await classifyTask($, req, cfg), cfg)
    const alive = cap > 0 && started.size > 0 ? await aliveNow($) : undefined
    // Counted and taken in one step, with nothing awaited between: several calls can arrive at once.
    const busy = [...started].filter(id => alive?.has(id) ?? true).length + launching.size
    if (cap > 0 && busy >= cap) return { deny: capDenial(cap) }
    launching.add(e.tool_use_id)
    remember(e.description, d)
    pending.set(e.tool_use_id, d)
    pending.set(keyOf(e.description, e.prompt), d)
    try {
      const ran = await next(e)
      if (!d.note || ran.deny !== undefined) return ran
      return { ...ran, context: [...(ran.context ?? []), d.note] }
    } finally {
      launching.delete(e.tool_use_id)
      pending.delete(e.tool_use_id)
      pending.delete(keyOf(e.description, e.prompt))
    }
  })

  // Every spawn: applies the model (any alias or full id). Spawns with no Agent tool call (workflow agents,
  // other plugins) are decided here. The effort their caller chose isn't visible, so it is left alone.
  on('agent.spawn', async ($, e, next) => {
    if (e.resume) return next(e)
    if (e.fork) {
      const ran = await next(e)
      // A fork is never routed, but it carries the whole context: it counts like any other agent.
      if (ran.deny === undefined && ran.agentId && launching.delete(e.tool_use_id)) started.add(ran.agentId)
      return ran
    }
    let d = pending.get(e.tool_use_id) ?? pending.get(keyOf(e.description, e.prompt))
    if (!d) {
      const req: Request = { description: e.description, prompt: e.prompt, subagentType: e.subagentType, ...(e.model !== undefined ? { model: e.model } : {}) }
      d = decide(req, await classifyTask($, req, cfg), cfg)
      const { effort: _unsettable, ...rest } = d
      d = { ...rest, why: d.effort ? `${d.why}; effort left as the caller set it` : d.why }
      remember(e.description, d)
      if (d.note) await noteMain($, d.note)
    }
    const mine = d.effort ? { prompt: e.prompt, effort: d.effort } : undefined
    if (mine) starting.add(mine)
    try {
      const ran = await next(d.model && d.model !== e.model ? { ...e, model: d.model } : e)
      if (ran.deny === undefined && ran.agentId) {
        if (d.effort) efforts.set(ran.agentId, d.effort)
        // From here the agent counts by its id, not by its call.
        if (launching.delete(e.tool_use_id)) started.add(ran.agentId)
      }
      return ran
    } finally {
      if (mine) starting.delete(mine)
    }
  })

  // Other plugins add to a brief but keep its text, so an agent whose spawn hasn't answered is known by it.
  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined && !efforts.has(e.agentId)) {
      for (const s of starting) if (e.text.includes(s.prompt)) efforts.set(e.agentId, s.effort)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.step', async function* ($, e, next) {
    const effort = e.agentId === undefined ? undefined : efforts.get(e.agentId)
    // A model without effort levels has none on the request, and gets none.
    return yield* next(effort !== undefined && e.effort !== undefined && e.effort !== effort ? { ...e, effort } : e)
  })
}
