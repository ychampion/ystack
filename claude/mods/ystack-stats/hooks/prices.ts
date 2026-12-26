// List prices in dollars per million input tokens (platform.claude.com, pricing page, checked 2026-12-27).
// Everything else is a multiple of the input price: 5-minute cache writes 1.25, 1-hour writes 2, output 5.

type Price = { input: number; read: number }
const PRICES: [RegExp, Price][] = [
  [/^claude-(fable|mythos)-5-2/, { input: 8, read: 0.025 }],
  [/^claude-(fable|mythos)-5-1/, { input: 10, read: 0.025 }],
  [/^claude-(fable|mythos)-5/, { input: 10, read: 0.1 }],
  [/^claude-opus-5-[56]/, { input: 4, read: 0.05 }],
  [/^claude-opus-(5|4-[5-8])/, { input: 5, read: 0.1 }],
  [/^claude-sonnet-5-[56]/, { input: 2, read: 0.05 }],
  [/^claude-sonnet-5/, { input: 2, read: 0.1 }],
  [/^claude-sonnet-4/, { input: 3, read: 0.1 }],
  [/^claude-haiku-5-5/, { input: 0.1, read: 0.1 }], // five times this for prompts over 100k tokens
  [/^claude-haiku-4-5/, { input: 1, read: 0.1 }],
]

/** One name per model: no `[1m]`, no date. */
export const modelKey = (model: string): string => model.toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '')

const priceOf = (model: string): Price | undefined => PRICES.find(([re]) => re.test(modelKey(model)))?.[1]

/** What reading a cached token costs, in input tokens: 0.1 for most models, less for the newest. */
export const readRate = (model: string | undefined): number => (model === undefined ? undefined : priceOf(model))?.read ?? 0.1

/** Dollars at list price for a cost in input-token equivalents, or undefined for a model without a known price. */
export function dollars(model: string, units: number, ctx: number): number | undefined {
  const p = priceOf(model)
  if (!p) return undefined
  const isLongHaiku = p.input === 0.1 && ctx > 100_000
  return (units * p.input * (isLongHaiku ? 5 : 1)) / 1e6
}
