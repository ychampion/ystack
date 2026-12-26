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
export function runner(pkg: string | undefined, tests: readonly string[], python: string, isNodeTest = false): string[] | undefined {
  if (tests.every(t => t.endsWith('.py'))) return [python, '-m', 'pytest', '-q', '-x', '--no-header', '-p', 'no:cacheprovider', ...tests]
  if (isNodeTest && tests.every(t => !t.endsWith('.py'))) return ['node', '--test', ...tests]
  if (pkg === undefined || tests.some(t => t.endsWith('.py'))) return undefined
  if (/"vitest"\s*:/.test(pkg)) return ['bun', 'x', 'vitest', 'run', '--bail=1', '--reporter=dot', ...tests]
  if (/"jest"\s*:/.test(pkg)) return ['bun', 'x', 'jest', '--bail', '--silent', ...tests]
  if (/"@playwright\/test"\s*:/.test(pkg) && tests.some(t => /\.spec\./.test(t))) return undefined
  if (/node\s+--test/.test(pkg)) return ['node', '--test', ...tests]
  return ['bun', 'test', '--bail', ...tests.map(t => `./${t}`)]
}

/** Whether a test's text names this file, by its name without the ending (or its folder's, for an index file). */
export function isNamed(rel: string, testText: string): boolean {
  const parts = rel.replace(/\.\w+$/, '').split('/')
  const last = parts.pop() ?? ''
  const name = /^(?:index|__init__|mod)$/.test(last) ? (parts.pop() ?? last) : last
  return new RegExp(`(?<![\\w-])${name.replace(/[^\w-]/g, '\\$&')}(?![\\w-])`).test(testText)
}

/** A path with every link followed, or undefined when it leads nowhere. */
async function real($: EngineInterface, path: string): Promise<string | undefined> {
  const p = (await $.fs.stat(path, { resolve: true }).catch(() => undefined))?.realPath
  return p === undefined ? undefined : slash(p)
}
const isIn = (path: string, dir: string): boolean => slash(path).toLowerCase().startsWith(`${slash(dir).replace(/\/+$/, '').toLowerCase()}/`)

/** One line of JavaScript with its paths as arguments, so no shell ever reads them. */
async function js($: EngineInterface, code: string, args: readonly string[]): Promise<boolean> {
  for (const bin of ['node', 'bun']) {
    const r = await $.process.run([bin, '-e', code, '--', ...args], { timeoutMs: 30_000 }).catch(() => undefined)
    if (r?.exitCode === 0) return true
  }
  return false
}
const LINK = "const [from, to] = process.argv.slice(-2); require('fs').symlinkSync(from, to, 'junction')"
const REMOVE = "require('fs').rmSync(process.argv.at(-1), { recursive: true, force: true })"

async function git($: EngineInterface, cwd: string, args: readonly string[]): Promise<string | undefined> {
  const none = /^[A-Za-z]:/.test(cwd) ? 'NUL' : '/dev/null'
  const r = await $.process.run(['git', '--no-optional-locks', '-c', 'core.fsmonitor=', '-c', `core.hooksPath=${none}`, '-c', 'core.quotepath=off', '-c', 'core.symlinks=false', ...args], { cwd, timeoutMs: 20_000 }).catch(() => undefined)
  return r?.exitCode === 0 ? r.stdout : undefined
}

/** The survivors as a note, or undefined: nothing to try, no way to run it, or every change was caught. */
export async function trial($: EngineInterface, touched: Touched, temp: string): Promise<string | undefined> {
  // Only the repository the session was opened in: running another one's tests is not this mod's call.
  const top = await git($, await $.session.root(), ['rev-parse', '--show-toplevel'])
  const root = top === undefined ? undefined : await real($, top.trim())
  if (root === undefined) return undefined
  const inside: { rel: string; before: string | undefined }[] = []
  for (const [f, before] of touched) {
    const path = await real($, f)
    if (path !== undefined && isIn(path, root)) inside.push({ rel: path.slice(root.length + 1), before })
  }
  const tests: string[] = []
  let testText = ''
  let isNodeTest = true // the files say so themselves: such a project often has no package.json at all
  const sources: { rel: string; text: string; lines: Set<number> }[] = []
  for (const { rel, before } of inside) {
    if (!MUTABLE.test(rel)) continue
    const text = await $.fs.read(`${root}/${rel}`).catch(() => undefined)
    if (typeof text !== 'string') continue
    const lines = changedLines(before ?? '', text)
    if (!TEST_FILE.test(rel)) sources.push({ rel, text, lines })
    else if ([...lines].some(n => /\b(?:it|test)(?:\.\w+)*\s*\(|^\s*(?:async\s+)?def\s+test_/.test(text.split('\n')[n - 1] ?? ''))) {
      tests.push(rel)
      testText += text
      isNodeTest &&= /['"]node:test['"]/.test(text)
    }
  }
  if (tests.length === 0 || sources.length === 0) return undefined
  // Only code the new tests name: the rest has its own tests, which are not run here, so every change to it would look missed.
  const aimed = sources.filter(s => isNamed(s.rel, testText))

  // The package the first new test belongs to: its folder holds the dependencies and is where the runner starts.
  const listed = await git($, root, ['ls-files', '-co', '--exclude-standard'])
  const files = (listed ?? '').split('\n').filter(Boolean)
  if (files.length === 0 || files.length > MAX_FILES) return undefined
  let home = tests[0]!.includes('/') ? tests[0]!.replace(/\/[^/]*$/, '') : ''
  const isPython = tests[0]!.endsWith('.py')
  while (home !== '' && !files.includes(`${home}/${isPython ? 'pyproject.toml' : 'package.json'}`)) home = home.includes('/') ? home.replace(/\/[^/]*$/, '') : ''
  // Another workspace package is imported through node_modules, which leads to the real one: a change to its copy would never be seen.
  const near = aimed.filter(s => home === '' || s.rel.startsWith(`${home}/`))
  const all = spread(near.flatMap(s => mutants(s.text, s.lines).map(m => ({ ...m, file: s.rel, text: s.text }))), MAX_MUTANTS)
  if (all.length === 0) return undefined
  const at = (dir: string): string => (home === '' ? dir : `${dir}/${home}`)
  const mine = tests.filter(t => home === '' || t.startsWith(`${home}/`)).map(t => (home === '' ? t : t.slice(home.length + 1)))
  const pkg = await $.fs.read(`${at(root)}/package.json`).catch(() => undefined)
  const windows = /^[A-Za-z]:/.test(root)
  let python = windows ? 'python' : 'python3'
  for (const p of [`${root}/.venv/Scripts/python.exe`, `${root}/.venv/bin/python`]) if (await $.fs.exists(p).catch(() => false)) python = p
  const argv = runner(typeof pkg === 'string' ? pkg : undefined, mine, python, isNodeTest)
  if (!argv) return undefined

  const copy = `${slash(temp).replace(/\/+$/, '')}/test-guard-${await $.clock.now()}`
  const links: string[] = []
  try {
    // What git has staged or committed, then whatever differs from it on disk.
    if ((await git($, root, ['checkout-index', '-a', '-f', `--prefix=${copy}/`])) === undefined) return undefined
    const differing = new Set([...(await git($, root, ['ls-files', '-mo', '--exclude-standard']) ?? '').split('\n').filter(Boolean), ...inside.map(i => i.rel)])
    if (differing.size > 500) return undefined
    for (const f of differing) await $.fs.copy(`${root}/${f}`, `${copy}/${f}`).catch(() => undefined)
    // A change must land in the copy and nowhere else, whatever links the project holds.
    const realCopy = await real($, copy)
    if (realCopy === undefined || isIn(realCopy, root)) return undefined
    const safe: typeof all = []
    for (const m of all) {
      const target = await real($, `${copy}/${m.file}`)
      if (target !== undefined && isIn(target, realCopy)) safe.push(m)
    }
    if (safe.length === 0) return undefined
    for (const dir of new Set(['', home])) {
      const [from, to] = dir === '' ? [`${root}/node_modules`, `${copy}/node_modules`] : [`${root}/${dir}/node_modules`, `${copy}/${dir}/node_modules`]
      if (!(await $.fs.exists(from).catch(() => false))) continue
      if (await js($, LINK, [from, to])) links.push(to)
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
    for (const m of safe) {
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
    await clear($, copy, links)
  }
}

/** Takes the links out first, so nothing behind them can be deleted; if one won't go, the copy stays. */
async function clear($: EngineInterface, copy: string, links: readonly string[]): Promise<void> {
  for (const l of links) if (!(await $.fs.remove(l).then(() => true, () => false))) return
  if (!/\/test-guard-\d+$/.test(copy)) return
  await js($, REMOVE, [copy])
}
