// Pure logic for how long a run has worked since anything landed.

const MIN = 60_000

// `git` with any global options before the subcommand, so `git log --grep commit` doesn't count.
const WORD = String.raw`(?:"[^"]*"|'[^']*'|[^\s"'])+`
const LANDS = new RegExp(
  String.raw`\bgit(?:\s+-[cC]\s+@|\s+--?[a-z][\w-]*(?:=@)?)*\s+(?:commit|push)\b|\bgh\s+(?:pr\s+(?:create|merge)|release\s+create)\b|\b(?:wrangler|vercel|netlify|fly|flyctl|firebase)\b[^\n|;&]*(?:\bdeploy\b|--prod\b)|\brailway\s+up\b|\b(?:npm|bun|pnpm|yarn|cargo)\s+publish\b`.replaceAll('@', WORD),
)

/** A command that puts finished work somewhere it can be used: a commit, push, PR, release or deploy. */
export const isLanding = (command: string): boolean => LANDS.test(command) && !/--dry-run\b/.test(command)

/** Work since the last landing, idle time left out. */
export type Unlanded = { activeMs: number; edits: number }

const IDLE_MS = 10 * MIN

export const worked = (activeMs: number, lastAt: number | undefined, now: number): number =>
  activeMs + (lastAt === undefined ? 0 : Math.min(IDLE_MS, Math.max(0, now - lastAt)))

/** Full hours of work since the last landing, once there are a handful of edits. Said once per hour, or it is noise. */
export const hoursUnlanded = (u: Unlanded): number => (u.edits >= 5 ? Math.floor(u.activeMs / (60 * MIN)) : 0)
