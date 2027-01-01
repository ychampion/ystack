// One line, once per project, when the project points at an MCP server nobody here has connected. Shown to the person
// only. The mcp-directory skill does the looking; this starts its script on this machine and reads the answer.
import { type Io, findCheckout } from './autoupdate.ts'
import { norm } from './files.ts'

const SEEN = 'mcpSeen' // repos already looked at, by their shared git folder: every worktree of one is the same project
const KEEP = 300

/** "Sentry", "Sentry and Neon", "Sentry, Neon and Linear". */
const names = (list: readonly string[]): string => (list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`)

/** The repo `root` belongs to. Undefined outside one, and for a home folder kept in git: neither is a project. */
async function project(io: Io, root: string): Promise<string | undefined> {
  const r = await io.run(['git', 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], { cwd: root, timeoutMs: 10_000 }).catch(() => undefined)
  const [top, shared] = r?.exitCode === 0 ? r.stdout.trim().split(/\r?\n/) : []
  const home = (await io.env('USERPROFILE')) ?? (await io.env('HOME')) ?? ''
  return !top || !shared || norm(top) === norm(home) ? undefined : norm(shared)
}

export async function mcpLine(io: Io, root: string): Promise<string | undefined> {
  const repo = await project(io, root)
  if (repo === undefined) return undefined
  const seen = await io.get(SEEN)
  const list = Array.isArray(seen) ? seen.filter((x): x is string => typeof x === 'string') : []
  if (list.includes(repo)) return undefined
  const checkout = await findCheckout(io)
  const script = `${checkout}/skills/mcp-directory/scripts/mcp.mjs`
  if (checkout === undefined || !(await io.exists(script))) return undefined
  const r = await io.run(['node', script, 'suggest', root, '--json'], { cwd: root, timeoutMs: 20_000 })
  if (r.exitCode !== 0) return undefined
  const { picks } = JSON.parse(r.stdout) as { picks: { name: string }[] }
  // Remembered only after a full look, so a run that failed is tried again.
  await io.set(SEEN, [...list, repo].slice(-KEEP))
  if (picks.length === 0) return undefined
  return `This project uses ${names(picks.map(p => p.name))}, and Claude may not be able to look inside. /mcp-directory shows what a connection would bring, or that you need none. Tab to take it.`
}
