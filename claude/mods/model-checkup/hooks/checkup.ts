// Pure logic: which model counts as new, and when the person has already run the audit.

export const AUDIT = '/doctor prompt-audit'

/** One name per model: `claude-opus-5-6[1m]` and `claude-opus-5-6` are the same model for the audit. */
export const modelKey = (model: string): string => model.trim().toLowerCase().replace(/\[[^\]]*\]$/, '')

export const version = (model: string) => {
  const m = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(modelKey(model))
  return m?.[1] === undefined ? undefined : { family: m[1], n: Number(m[2]) * 100 + Number(m[3] ?? 0) }
}

/** `a` is a later model of the same family than `b`. */
export const isNewer = (a: string, b: string): boolean => {
  const x = version(a)
  const y = version(b)
  return x !== undefined && y !== undefined && x.family === y.family && x.n > y.n
}

/** Env vars that still name an older model of the same family: runs that use them did not move with the main session. */
export const oldPins = (model: string, pins: Readonly<Record<string, string | undefined>>): string[] => {
  const now = version(model)
  return Object.entries(pins).flatMap(([name, value]) => {
    const pin = value === undefined ? undefined : version(value)
    return now !== undefined && pin !== undefined && pin.family === now.family && pin.n < now.n ? [`${name} (${modelKey(value ?? '')})`] : []
  })
}

/** The audit, typed by the person (with or without a path after it). */
export const isAudit = (text: string): boolean => /^\/doctor\s+prompt-audit\b/.test(text.trim())

/** Models to remind about: the current one, unless it was seen before. */
export const isNew = (model: string, seen: readonly string[]): boolean => model !== '' && !seen.includes(modelKey(model))

export const remember = (model: string, seen: readonly string[]): string[] =>
  seen.includes(modelKey(model)) ? [...seen] : [...seen, modelKey(model)].slice(-50)
