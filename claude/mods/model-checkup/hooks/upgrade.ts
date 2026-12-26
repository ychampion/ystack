// Pure logic for /model-checkup upgrade: what is still set for the old model, and what to run, in one text.

import { AUDIT, modelKey, oldPins, version } from './checkup'

export type Setup = {
  model: string
  /** Pins as this session sees them, then as settings.json has them. */
  env: Readonly<Record<string, string | undefined>>
  settings: { env?: unknown; modelSettings?: unknown }
  /** Agent files and the `model:` line of each. */
  agents: readonly { name: string; model: string }[]
  hard: number
}

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})

/** The newest older model of the same family that has settings of its own, when the current one has none. */
export function missingSettings(model: string, modelSettings: unknown): string | undefined {
  const all = Object.keys(record(modelSettings))
  const now = version(model)
  if (now === undefined || all.some(k => modelKey(k) === modelKey(model))) return undefined
  return all
    .map(k => ({ k, v: version(k) }))
    .filter(x => x.v !== undefined && x.v.family === now.family && x.v.n < now.n)
    .sort((a, b) => (b.v?.n ?? 0) - (a.v?.n ?? 0))[0]?.k
}

export function upgradeText(s: Setup): string {
  const model = modelKey(s.model)
  const fromSettings = Object.fromEntries(Object.entries(record(s.settings.env)).filter((e): e is [string, string] => typeof e[1] === 'string' && /MODEL$/.test(e[0])))
  const pins = [...new Set([...oldPins(s.model, s.env), ...oldPins(s.model, fromSettings)])]
  const agents = s.agents.filter(a => oldPins(s.model, { [a.name]: a.model }).length > 0)
  const from = missingSettings(s.model, s.settings.modelSettings)
  const stale = [
    ...pins.map(p => `- ${p} still names an older model. Change it to ${model} in the env block of settings.json, or remove it.`),
    ...agents.map(a => `- The agent file ${a.name} asks for ${modelKey(a.model)}. Use the alias (opus, sonnet, haiku) and it follows every release.`),
    ...(from === undefined ? [] : [`- modelSettings has an entry for ${from} and none for ${model}: copy it, or the compaction size and effort you chose are not used.`]),
  ]
  return [
    `Moving to ${model}`,
    '',
    '1. Settings that did not move',
    ...(stale.length > 0 ? stale : ['- None: no pin, agent file or model setting still names an older model.']),
    '',
    '2. Text written for the old model',
    `- Run ${AUDIT}: it checks CLAUDE.md, skills and agents.`,
    '- Run /unhobble: hooks, briefs, review rituals and budgets that cost more than they give on a newer model.',
    '',
    '3. Which effort you need now (about 20 minutes)',
    '- Take three tasks you finished last week and can check: one small fix, one feature, one hard bug. Start each from the commit before it.',
    `- Run each twice, in its own worktree: claude -p "<task>" --model ${model} --effort medium, then --effort high.`,
    '- Keep medium where both pass. /ystack-stats models compares the new model with the old one on your real work after a few days.',
    ...(s.hard > 0 ? ['', `4. ${s.hard} task${s.hard === 1 ? '' : 's'} an older model could not do`, '- /too-hard lists them; /too-hard try 1 puts one in the prompt box.'] : []),
  ].join('\n')
}

/** The `model:` line of an agent file's header. */
export const agentModel = (text: string): string | undefined => /^---\r?\n[\s\S]*?^model:\s*["']?([^"'\s#]+)[\s\S]*?^---/m.exec(text)?.[1]
