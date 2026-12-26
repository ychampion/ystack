// Pure logic for the tasks a model could not do, kept until a newer one can try them.

import { isNewer, modelKey } from './checkup'

export type Hard = { at: number; model: string; note: string; task: string; folder: string }

const MAX = 50
const day = (at: number): string => new Date(at).toISOString().slice(0, 10)
const cut = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Whatever the store holds, as a list: another version may have written it. */
export const asList = (v: unknown): Hard[] =>
  Array.isArray(v) ? v.filter((x): x is Hard => typeof x === 'object' && x !== null && typeof (x as Hard).model === 'string' && typeof (x as Hard).note === 'string') : []

export const add = (list: readonly Hard[], h: Hard): Hard[] => [...list, { ...h, model: modelKey(h.model), task: cut(h.task.trim(), 2_000) }].slice(-MAX)

/** Tasks an older model of the same family could not do. Another family is no upgrade: Haiku gets no Opus leftovers. */
export const worthRetrying = (list: readonly Hard[], model: string): Hard[] => list.filter(h => isNewer(model, h.model))

export function listText(list: readonly Hard[], model: string): string {
  if (list.length === 0) return 'Nothing kept. When a task is beyond the model, type /too-hard and a few words; a newer model is offered it later.'
  const retry = new Set(worthRetrying(list, model))
  return [
    ...list.map((h, i) => `${i + 1}. ${day(h.at)}, ${h.model}${h.folder ? `, ${h.folder}` : ''}: ${h.note}${retry.has(h) ? ` (not tried on ${modelKey(model)})` : ''}`),
    '',
    '/too-hard try 1 puts a task in the prompt box, /too-hard done 1 takes it off the list. Kept on this machine only.',
  ].join('\n')
}

/** The prompt for another go: the person's own words, and what stopped the last one. */
export const retryPrompt = (h: Hard): string => `${h.task || h.note}${h.task ? `\n\n(${h.model} did not manage this on ${day(h.at)}: ${h.note}. Start fresh rather than from its approach.)` : ''}`

export type Ask = { kind: 'list' } | { kind: 'try' | 'done'; n: number } | { kind: 'add'; note: string }
export function parse(args: string): Ask {
  const t = args.trim()
  const m = /^(try|done)\s+(\d+)$/i.exec(t)
  if (m) return { kind: m[1]?.toLowerCase() === 'try' ? 'try' : 'done', n: Number(m[2]) }
  return t === '' || /^list$/i.test(t) ? { kind: 'list' } : { kind: 'add', note: cut(t.replace(/\s+/g, ' '), 300) }
}
