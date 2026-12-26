import type { EngineInterface } from 'claude-code'

import { baseName, normPath, repoHash } from './lanes.ts'

// /lanes env: values that differ per worktree, so two of them can run side by side.

const FILE = '.env.lane'
const MARK = '# Written by /lanes env'
const FIRST = 11_000 // above the usual dev ports and the one (10080) browsers refuse
const BLOCKS = 1800 // of ten ports each: ends below the ports systems hand out themselves

export const slug = (s: string, max: number) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, max)
    .replace(/^-+|-+$/g, '') || 'lane'

/** The first port of this branch's ten: from a hash of its name, moved on past those other worktrees hold. */
export function portBase(branch: string, taken: readonly number[]): number {
  let n = parseInt(repoHash(branch), 16) % BLOCKS
  for (let i = 0; i < BLOCKS && taken.includes(FIRST + n * 10); i++) n = (n + 1) % BLOCKS
  return FIRST + n * 10
}

/** A name cut short gets a piece of the hash, so two long branches that start alike stay apart. */
const unique = (branch: string, max: number) => {
  const s = slug(branch, 200)
  return s.length <= max ? s : `${s.slice(0, max - 7).replace(/-+$/, '')}-${repoHash(branch).slice(0, 6)}`
}

export function envText(repo: string, branch: string, base: number): string {
  return [
    `${MARK} for branch ${branch}. Yours to edit: it is only written again when the branch changes.`,
    `LANE=${unique(branch, 40)}`,
    `PORT=${base}`,
    `API_PORT=${base + 1}`,
    `DB_PORT=${base + 2}`,
    `REDIS_PORT=${base + 3}`,
    `HMR_PORT=${base + 4}`,
    `COMPOSE_PROJECT_NAME=${slug(repo, 20)}-${unique(branch, 40)}`,
    `DB_SCHEMA=lane_${unique(branch, 40).replace(/-/g, '_')}`,
    '',
  ].join('\n')
}

const HOW = [
  'Load it:',
  '- bash or zsh: set -a; . ./.env.lane; set +a',
  '- docker: docker compose --env-file .env.lane up (add --env-file .env in front if you have one)',
  '- node or bun: --env-file=.env.lane',
  'It has an effect only where the project reads these names: PORT, COMPOSE_PROJECT_NAME and DB_SCHEMA are the common ones.',
].join('\n')

export async function laneEnv($: EngineInterface, cwd: string): Promise<string> {
  const git = async (...args: string[]) => {
    const r = await $.process.run(['git', ...args], { cwd, timeoutMs: 10_000 })
    return r.exitCode === 0 ? r.stdout.trim() : undefined
  }
  const [top, exclude] = ((await git('rev-parse', '--path-format=absolute', '--show-toplevel', '--git-path', 'info/exclude')) ?? '').split(/\r?\n/)
  if (!top || !exclude) return 'This folder is not in a git repo.'
  const branch = (await git('symbolic-ref', '--short', '-q', 'HEAD')) || (await git('rev-parse', '--short', 'HEAD')) || 'lane'
  const path = `${top}/${FILE}`
  if ((await git('ls-files', '--', `:(top)${FILE}`)) !== '') return `${FILE} is tracked by git here, so I left it alone.`
  const now = await $.fs.read(path).catch(() => undefined)
  if (typeof now === 'string' && !now.startsWith(MARK)) return `There is already a ${FILE} here that lanes did not write, so I left it alone.`
  if (typeof now === 'string' && now.startsWith(`${MARK} for branch ${branch}.`)) return `${path} is already there for this branch:\n\n${now.trim()}\n\n${HOW}`

  const trees = ((await git('worktree', 'list', '--porcelain')) ?? '').split(/\r?\n/).flatMap(l => (l.startsWith('worktree ') ? [l.slice(9)] : []))
  const taken: number[] = []
  for (const t of trees) {
    if (normPath(t) === normPath(top)) continue
    const text = await $.fs.read(`${t}/${FILE}`).catch(() => undefined)
    const port = typeof text === 'string' ? /^PORT=(\d+)/m.exec(text)?.[1] : undefined
    if (port) taken.push(Number(port))
  }
  // Ignored first, so it can't be committed in between. This list is the repo's own, on this machine only.
  const ignored = ((await $.fs.read(exclude).catch(() => '')) as string) ?? ''
  if (!ignored.split(/\r?\n/).includes(`/${FILE}`)) await $.fs.write(exclude, `${ignored}${ignored === '' || ignored.endsWith('\n') ? '' : '\n'}/${FILE}\n`)
  const text = envText(baseName(trees[0] ?? top), branch, portBase(branch, taken))
  await $.fs.write(path, text)
  return `Wrote ${path} (ignored by git through info/exclude):\n\n${text.trim()}\n\n${HOW}`
}
