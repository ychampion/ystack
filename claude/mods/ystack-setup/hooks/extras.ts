// Extras: behaviour that ships switched off. The list comes from claude/extras/*.json (catalogue.ts is generated from it).
// Pure parts: where each option lives in the settings, whether it is on, and the one-line ideas.

import { CATALOGUE } from './catalogue.ts'

export type Extra = {
  id: string
  mod: string
  option: string
  value: boolean | string | number
  title: string
  /** One plain sentence: what the person gets. */
  line: string
  cost: string
  status: 'tested' | 'experimental'
}

export const EXTRAS: readonly Extra[] = CATALOGUE

type Json = Record<string, unknown>
const at = (o: unknown, k: string): unknown => (o !== null && typeof o === 'object' ? (o as Json)[k] : undefined)

/** The settings key of an installed mod: "verify@ystack", "verify@inline" for one loaded from a folder; undefined when it isn't installed. */
export function pluginKey(mod: string, settings: Json, dirs: string): string | undefined {
  const enabled = Object.entries((at(settings, 'enabledPlugins') ?? {}) as Json).find(([k, v]) => v === true && k.startsWith(`${mod}@`))?.[0]
  if (enabled !== undefined) return enabled
  // Windows separates with ";" and has a colon in each path; elsewhere the colon separates.
  return dirs.split(/;|^[A-Za-z]:[\\/]/.test(dirs) ? ';' : ':').some(d => d.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) === mod) ? `${mod}@inline` : undefined
}

export const optionPath = (key: string, option: string): string[] => ['pluginConfigs', key, 'options', option]

/** A number of one's own (14 days instead of 21) is on too. */
export function isOn(x: Extra, key: string | undefined, settings: Json): boolean {
  if (key === undefined) return false
  const set = at(at(at(at(settings, 'pluginConfigs'), key), 'options'), x.option)
  return set === x.value || (typeof x.value === 'number' && typeof set === 'number' && set > 0)
}

export function listText(settings: Json, dirs: string, list: readonly Extra[] = EXTRAS): string {
  if (list.length === 0) return 'No extras in this version.'
  const rows = list.map(x => {
    const key = pluginKey(x.mod, settings, dirs)
    return `[${isOn(x, key, settings) ? 'on ' : 'off'}] ${x.id}: ${x.line} (${x.cost}${x.status === 'experimental' ? '; experimental' : ''}${key === undefined ? `; needs the ${x.mod} mod` : ''})`
  })
  return ['Extras are off until you turn them on:', '', ...rows, '', '/ystack on <id> · /ystack off <id> · /ystack ideas on (now and then, one line about an extra that fits what just happened)'].join('\n')
}

/** When an extra would have helped: a pattern in a command Claude ran, in what the person typed, or in Claude's last message. */
export type Trigger = { on: 'command' | 'prompt' | 'reply'; match: RegExp }

export const TRIGGERS: Readonly<Record<string, Trigger>> = {
  'remember-sessions': { on: 'prompt', match: /\b(?:do you remember|we (?:already|previously) (?:did|built|decided|tried|fixed)|last (?:week|month)|weeks ago|months? ago)\b/i },
  'receipts-numbers': { on: 'reply', match: /\b\d+(?:\.\d+)?\s?(?:ms|%|x faster|times faster|tokens\/s|req\/s)(?=\W|$)/i },
  'receipts-disclose': { on: 'command', match: /\bgit rm\b|\brm (?:-\w+ )*\S+\.(?:tsx?|jsx?|py|rs|go)\b/ },
  'test-guard-tamper': { on: 'prompt', match: /\b(?:make|get|fix)\b.{0,40}\btests?\b.{0,20}\b(?:pass|green|work)/i },
  'test-guard-mutants': { on: 'prompt', match: /\b(?:write|add)\b.{0,30}\b(?:unit )?tests\b/i },
  'undo-snapshots': { on: 'command', match: /\brm -\w*r|\bgit (?:clean|reset --hard|checkout -- )|\bRemove-Item\b.*-Recurse/ },
  'push-guard-dev-server': { on: 'command', match: /\b(?:vite|next|astro|webpack|http\.server|http-server)\b.*(?:--host\b|0\.0\.0\.0)/ },
  'push-guard-stray-files': { on: 'command', match: /\bgit add (?:-A|--all|\.)(?:\s|$)/ },
  'lanes-migrations': { on: 'command', match: /\b(?:makemigrations|migrate dev|migration:(?:create|generate)|alembic revision|db:migrate)\b/ },
  'lanes-worktree-tools': { on: 'command', match: /\bgit worktree add\b/ },
  'vault-residue': { on: 'prompt', match: /\b(?:leaked|exposed|rotate|revoke)\b.{0,40}\b(?:key|token|secret|password)s?\b/i },
  'keep-scope': { on: 'prompt', match: /\b(?:don['’]?t|do not|never|no)\b.{0,60}\b(?:for now|yet|this (?:week|pr|time)|until \w+day|until tomorrow|for (?:\d+|a few) days)\b/i },
  'security-doc': { on: 'reply', match: /\b(?:security (?:risk|concern|reasons)|could be (?:abused|exploited))\b/i },
  'slop-guard-layout': { on: 'prompt', match: /\b(?:build|make|design|redesign)\b.{0,50}\b(?:screen|dashboard|settings page|landing page|table view)\b/i },
  'ask-deadline': { on: 'prompt', match: /\b(?:build|make|create)\b.{0,60}\b(?:app|product|platform|site|game)\b/i },
  'one-by-one': { on: 'prompt', match: /\b(?:interview me|ask me questions|one (?:question )?at a time)\b/i },
  'too-hard': { on: 'prompt', match: /\b(?:still (?:broken|wrong|not working|fails)|gave up|you can['’]?t do (?:it|this))\b/i },
}

const DAY = 24 * 3600_000

export type Said = { id: string; at: number }
export const readSaid = (v: unknown): Said[] => (Array.isArray(v) ? v.filter((s): s is Said => typeof s?.id === 'string' && typeof s?.at === 'number') : [])

/** At most one idea a day, each at most once ever, never for something that is on or not installed. */
export function pickIdea(kind: Trigger['on'], text: string, said: readonly Said[], now: number, settings: Json, dirs: string, list: readonly Extra[] = EXTRAS): Extra | undefined {
  if (said.some(s => now - s.at < DAY)) return undefined
  return list.find(x => {
    const t = TRIGGERS[x.id]
    if (t === undefined || t.on !== kind || said.some(s => s.id === x.id) || !t.match.test(text)) return false
    const key = pluginKey(x.mod, settings, dirs)
    return key !== undefined && !isOn(x, key, settings)
  })
}

export const ideaText = (x: Extra): string => `ystack idea: ${x.line} ${x.cost.charAt(0).toUpperCase()}${x.cost.slice(1)}. Turn it on: /ystack on ${x.id}`
