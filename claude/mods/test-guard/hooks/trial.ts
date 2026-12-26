import type { EngineInterface } from 'claude-code'

import { TEST_FILE } from './tamper.ts'
import { type Survivor, apply, changedLines, mutants, spread, survivorsNote } from './mutate.ts'

// Runs the turn's new tests against small changes to the turn's own code, in a copy of the project. The person's
// files are only read. Everything is bounded: 20 mutants, 60 seconds.

const MAX_MUTANTS = 20
const BUDGET_MS = 60_000
const MAX_FILES = 6000
const MUTABLE = /\.(?:[cm]?[jt]sx?|py)$/i

export type Touched = Map<string, string | undefined> // absolute path -> its text before the turn; undefined: new

const slash = (p: string): string => p.replace(/\\/g, '/')

/** The command for these test files alone, or undefined when the runner can't be told. */
export function runner(pkg: string | undefined, tests: readonly string[], python: string): string[] | undefined {
  if (tests.every(t => t.endsWith('.py'))) return [python, '-m', 'pytest', '-q', '-x', '--no-header', '-p', 'no:cacheprovider', ...tests]
  if (pkg === undefined || tests.some(t => t.endsWith('.py'))) return undefined
  if (/"vitest"\s*:/.test(pkg)) return ['bun', 'x', 'vitest', 'run', '--bail=1', '--reporter=dot', ...tests]
  if (/"jest"\s*:/.test(pkg)) return ['bun', 'x', 'jest', '--bail', '--silent', ...tests]
  if (/"@playwright\/test"\s*:/.test(pkg) && tests.some(t => /\.spec\./.test(t))) return undefined
  if (/node\s+--test/.test(pkg)) return ['node', '--test', ...tests]
  return ['bun', 'test', '--bail', ...tests.map(t => `./${t}`)]
}

async function git($: EngineInterface, cwd: string, args: readonly string[]): Promise<string | undefined> {
  const none = /^[A-Za-z]:/.test(cwd) ? 'NUL' : '/dev/null'
  const r = await $.process.run(['git', '--no-optional-locks', '-c', 'core.fsmonitor=', '-c', `core.hooksPath=${none}`, '-c', 'core.quotepath=off', ...args], { cwd, timeoutMs: 20_000 }).catch(() => undefined)
  return r?.exitCode === 0 ? r.stdout : undefined
}

/** The survivors as a note, or undefined: nothing to try, no way to run it, or every change was caught. */
export async function trial($: EngineInterface, touched: Touched, temp: string): Promise<string | undefined> {
  const first = [...touched.keys()][0]
  if (first === undefined) return undefined
  const top = await git($, first.replace(/\/[^/]*$/, ''), ['rev-parse', '--show-toplevel'])
  if (top === undefined) return undefined
  const root = slash(top.trim())
  const inside = [...touched].filter(([f]) => f.toLowerCase().startsWith(`${root.toLowerCase()}/`)).map(([f, before]) => ({ rel: f.slice(root.length + 1), before }))
  const tests: string[] = []
  const sources: { rel: string; text: string; lines: Set<number> }[] = []
  for (const { rel, before } of inside) {
    if (!MUTABLE.test(rel)) continue
    const text = await $.fs.read(`${root}/${rel}`).catch(() => undefined)
    if (typeof text !== 'string') continue
    const lines = changedLines(before ?? '', text)
    if (!TEST_FILE.test(rel)) sources.push({ rel, text, lines })
    else if ([...lines].some(n => /\b(?:it|test)(?:\.\w+)*\s*\(|^\s*(?:async\s+)?def\s+test_/.test(text.split('\n')[n - 1] ?? ''))) tests.push(rel)
  }
  const all = spread(sources.flatMap(s => mutants(s.text, s.lines).map(m => ({ ...m, file: s.rel, text: s.text }))), MAX_MUTANTS)
  if (tests.length === 0 || all.length === 0) return undefined

  // The package the first new test belongs to: its folder holds the dependencies and is where the runner starts.
  const listed = await git($, root, ['ls-files', '-co', '--exclude-standard'])
  const files = (listed ?? '').split('\n').filter(Boolean)
  if (files.length === 0 || files.length > MAX_FILES) return undefined
  let home = tests[0]!.includes('/') ? tests[0]!.replace(/\/[^/]*$/, '') : ''
  const isPython = tests[0]!.endsWith('.py')
  while (home !== '' && !files.includes(`${home}/${isPython ? 'pyproject.toml' : 'package.json'}`)) home = home.includes('/') ? home.replace(/\/[^/]*$/, '') : ''
  const at = (dir: string): string => (home === '' ? dir : `${dir}/${home}`)
  const mine = tests.filter(t => home === '' || t.startsWith(`${home}/`)).map(t => (home === '' ? t : t.slice(home.length + 1)))
  const pkg = await $.fs.read(`${at(root)}/package.json`).catch(() => undefined)
  const windows = /^[A-Za-z]:/.test(root)
  let python = windows ? 'python' : 'python3'
  for (const p of [`${root}/.venv/Scripts/python.exe`, `${root}/.venv/bin/python`]) if (await $.fs.exists(p).catch(() => false)) python = p
  const argv = runner(typeof pkg === 'string' ? pkg : undefined, mine, python)
  if (!argv) return undefined

  const copy = `${slash(temp).replace(/\/+$/, '')}/test-guard-${await $.clock.now()}`
  const links: string[] = []
  try {
    // What git has staged or committed, then whatever differs from it on disk.
    if ((await git($, root, ['checkout-index', '-a', '-f', `--prefix=${copy}/`])) === undefined) return undefined
    const differing = new Set([...(await git($, root, ['ls-files', '-mo', '--exclude-standard']) ?? '').split('\n').filter(Boolean), ...inside.map(i => i.rel)])
    if (differing.size > 500) return undefined
    for (const f of differing) await $.fs.copy(`${root}/${f}`, `${copy}/${f}`).catch(() => undefined)
    for (const dir of new Set(['', home])) {
      const [from, to] = dir === '' ? [`${root}/node_modules`, `${copy}/node_modules`] : [`${root}/${dir}/node_modules`, `${copy}/${dir}/node_modules`]
      if (!(await $.fs.exists(from).catch(() => false))) continue
      const link = windows ? ['cmd', '/d', '/c', 'mklink', '/J', to.replace(/\//g, '\\'), from.replace(/\//g, '\\')] : ['ln', '-s', from, to]
      if ((await $.process.run(link, { timeoutMs: 5000 })).exitCode === 0) links.push(to)
    }
    const started = await $.clock.now()
    const run = async (ms: number): Promise<boolean | undefined> => {
      const r = await $.process.run(argv, { cwd: at(copy), timeoutMs: ms, env: { CI: '1', PYTHONDONTWRITEBYTECODE: '1' } }).catch(() => undefined)
      return r === undefined ? undefined : r.exitCode === 0
    }
    if ((await run(20_000)) !== true) return undefined // they must pass on the real code first
    const once = (await $.clock.now()) - started
    const alive: Survivor[] = []
    let ran = 0
    for (const m of all) {
      const left = BUDGET_MS - ((await $.clock.now()) - started)
      if (left < once * 1.5) break
      await $.fs.write(`${copy}/${m.file}`, apply(m.text, m))
      const passed = await run(Math.min(left, once * 4 + 2000)) // a hang counts as caught
      await $.fs.write(`${copy}/${m.file}`, m.text)
      ran += 1
      if (passed === true) alive.push(m)
    }
    return alive.length > 0 ? survivorsNote(alive, ran, mine) : undefined
  } finally {
    await clear($, copy, links, windows)
  }
}

/** Takes the links out first, so nothing behind them can be deleted; if one won't go, the copy stays. */
async function clear($: EngineInterface, copy: string, links: readonly string[], windows: boolean): Promise<void> {
  for (const l of links) if (!(await $.fs.remove(l).then(() => true, () => false))) return
  if (!/\/test-guard-\d+$/.test(copy)) return
  const argv = windows ? ['cmd', '/d', '/c', 'rmdir', '/s', '/q', copy.replace(/\//g, '\\')] : ['rm', '-rf', '--', copy]
  await $.process.run(argv, { timeoutMs: 30_000 }).catch(() => undefined)
}
