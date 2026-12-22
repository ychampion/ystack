// Decision dates in a founder hub's bottleneck.md that went by without a decision.

const DAY = 86_400_000

/** "Pass by 2026-12-16", "**Kill / pivot by 2026-12-16:**", "Deadline: 2026-12-16". A date in passing ("updated 2026-12-06") is not one. */
const DECIDE = /\b(pass|commit|sharpen|kill|pivot|decide|deadline)\b[^\n.;]{0,30}?(?:\bby\b|:)\s*\**\s*(\d{4}-\d{2}-\d{2})\b/gi

/** The latest decision date in the text that is before today, and how many days ago it was. */
export function passedDate(text: string, now: number): { date: string; daysAgo: number } | undefined {
  const d = new Date(now)
  const today = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  const past = [...text.matchAll(DECIDE)]
    .map(m => m[2] ?? '')
    .filter(date => Date.parse(date) < today)
    .sort()
  const date = past.at(-1)
  return date === undefined ? undefined : { date, daysAgo: Math.round((today - Date.parse(date)) / DAY) }
}

export const passedText = (p: { date: string; daysAgo: number }): string =>
  `The decision date in your bottleneck.md was ${p.date}, ${p.daysAgo === 1 ? 'yesterday' : `${p.daysAgo} days ago`}, and it is still there. /weekly settles it: commit, sharpen or kill.`
