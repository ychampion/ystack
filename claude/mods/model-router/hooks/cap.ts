// How many subagents may run at once, and how the person raises it. Pure: no `$`.

const VERB = '(?:use|using|spawn|run|running|launch|start|dispatch|allow|have|let|with|fan out(?: to)?)'
const SOFT = '(?:up ?to|upto|at most|about|around|like|say|maybe|as many as|a max(?:imum)? of|max(?:imum)?)'
const KIND = '(?:(?:more|parallel|concurrent|separate|different|background|opus|haiku|claude|helper|worker|review)\\s+)*'
const ASK = new RegExp(`\\b${VERB}\\s+(?:${SOFT}\\s+)*(\\d{1,3})(?:\\s*(?:-|–|to|or)\\s*(\\d{1,3}))?\\s+${KIND}(?:sub-?\\s?)?agents?\\b`, 'gi')

/** The Claude Code default ceiling; a larger ask is held to it. */
const MOST = 64

/** The number of agents a prompt asks for ("use 8 agents", "spawn up to 10-12 subagents"), or undefined. Pasted text doesn't count. */
export function askedFor(prompt: string): number | undefined {
  const own = prompt.replace(/<pasted_content\b[\s\S]*?(?:<\/pasted_content[^>]*>|$)/gi, ' ')
  let most: number | undefined
  for (const m of own.matchAll(ASK)) {
    const n = Math.min(MOST, Math.max(Number(m[1]), Number(m[2] ?? 0)))
    if (n > 0) most = Math.max(most ?? 0, n)
  }
  return most
}

export const capFrom = (v: unknown, d = 4): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isInteger(n) && n >= 0 && n <= MOST ? n : d
}

export const capDenial = (cap: number): string =>
  `model-router: ${cap} subagents are already running, the limit for this session, so this one was not started. Do the part yourself, or start it when one of them reports. Only the user raises the limit: by asking for a number of agents, or with /model-router agents <number>.`
