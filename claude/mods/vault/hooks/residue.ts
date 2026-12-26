import type { EngineInterface } from 'claude-code'

// /residue: secrets that agent logs on this machine still hold in plain text. The work is done by
// scripts/residue.mjs, which also runs by hand; this only passes the arguments on and shows what it prints.

export const RESIDUE_HELP = [
  '/residue: which kinds, how often and how old; never a value',
  '/residue files: also names the files',
  '/residue redact: shows exactly what blanking would change, and changes nothing',
  '/residue redact PLAN: does it, with the plan number that dry run printed',
  'Add "only KIND" to any of them for one kind, such as only github-token.',
].join('\n')

const TEN_MINUTES = 600_000
const KIND = /^[a-z][a-z0-9-]{2,40}$/
const PLAN = /^[0-9a-f]{10}$/

/** The script's arguments for what was typed, or undefined when it makes no sense. */
export function residueArgs(typed: string): string[] | undefined {
  const words = typed.trim().split(/\s+/).filter(Boolean)
  const out: string[] = []
  while (words.length > 0) {
    const w = (words.shift() as string).replace(/^--/, '')
    if (w === 'files' || w === 'summary') out.push(`--${w}`)
    else if (w === 'redact') {
      out.push('--redact')
      if (PLAN.test(words[0] ?? '')) out.push(words.shift() as string)
    } else if (w === 'only' && KIND.test(words[0] ?? '')) out.push('--only', words.shift() as string)
    else return undefined
  }
  return out
}

export async function runResidue($: EngineInterface, args: string[]): Promise<string> {
  const env = await $.process.hookEnv()
  const cwd = `${env.CLAUDE_PLUGIN_ROOT}/scripts`
  // Started in the mod's own folder: in the project, bun would read that project's bunfig.toml and .env first.
  for (const runtime of ['node', 'bun']) {
    try {
      const r = await $.process.run([runtime, './residue.mjs', ...args], { cwd, timeoutMs: TEN_MINUTES })
      return r.stdout.trim() || `residue: it stopped without an answer (exit code ${r.exitCode}).`
    } catch {
      // not installed: try the other one
    }
  }
  return 'residue: it needs node or bun on your PATH and could not start either, or it ran for more than ten minutes.'
}
