// skills/land against real git repositories: a bare one as origin, and clones and worktrees as the computers and
// agents that land in it. GitHub is a small stand-in for `gh`; the reviewers are commands that answer as told.
import { afterAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

import { laneOf, readLanes, report } from '../skills/land/scripts/lanes.mjs'

const ROOT = join(import.meta.dir, '..')
const SKILL = join(ROOT, 'skills', 'land', 'scripts')
const LAND = join(SKILL, 'land.mjs')
const temp = mkdtempSync(join(tmpdir(), 'land-test-'))
afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }))

setDefaultTimeout(60_000) // git and node start slowly on Windows
const NODE = Bun.which('node') ?? 'node'
let at = 0
let dir = ''
let origin = ''
let repo = ''
let home = ''

const env = (more = {}) => ({ ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: join(home, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', ...more })
function sh(cwd: string, cmd: string[], more = {}) {
  const r = Bun.spawnSync(cmd, { cwd, env: env(more) })
  return { code: r.exitCode, text: (r.stdout.toString() + r.stderr.toString()).trim() }
}
function git(cwd: string, ...args: string[]) {
  const r = sh(cwd, ['git', ...args])
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.text}`)
  return r.text
}
/** Windows calls it Path, and two spellings side by side would leave the choice to chance. */
const PATH = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH'
const withPath = (bin: string) => ({ [PATH]: `${bin}${delimiter}${process.env[PATH]}` })
const land = (cwd: string, args: string[], more = {}) => sh(cwd, [NODE, LAND, ...args], more)
function put(cwd: string, files: Record<string, string>, message?: string) {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, f)), { recursive: true })
    writeFileSync(join(cwd, f), text)
  }
  if (message === undefined) return
  git(cwd, 'add', '-A')
  git(cwd, 'commit', '-q', '-m', message)
}
const main = (path?: string) => (path === undefined ? git(origin, 'rev-parse', 'main') : git(origin, 'show', `main:${path}`))
const message = () => git(origin, 'log', '-1', '--format=%B', 'main')

const SUM = 'exports.sum = (a, b) => a + b\n'
const TESTS = "const { sum } = require('./sum')\nconst assert = require('assert')\nconst { test } = require('node:test')\n\ntest('adds', () => {\n  assert.equal(sum(1, 2), 3)\n  assert.equal(sum(2, 2), 4)\n})\n"
/** Runs the test file and writes a line each time, so a test can count the runs. */
const RUNS = "require('fs').appendFileSync(process.env.RUN_LOG || 'runs.log', 'run\\n')\nrequire('./sum.test.js')\n"
const RULES = { checks: { unit: 'node check.js' }, always: ['guard/**'] }

function setup(rules: unknown = RULES) {
  dir = join(temp, String(at++))
  ;[origin, repo, home] = [join(dir, 'origin.git'), join(dir, 'repo'), join(dir, 'home')]
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'gitconfig'), '[user]\n\tname = Ada\n\temail = ada@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n')
  git(dir, 'init', '-q', '--bare', origin)
  git(dir, 'clone', '-q', origin, repo)
  put(repo, { 'sum.js': SUM, 'sum.test.js': TESTS, 'check.js': RUNS, '.gitignore': 'runs.log\n', 'README.md': '# Sum\n\nAdds two numbres.\n', 'guard/rule.js': 'exports.isAllowed = () => false\n', '.land.json': JSON.stringify(rules) }, 'Start')
  git(repo, 'push', '-q', 'origin', 'HEAD:main')
  git(repo, 'fetch', '-q')
}
beforeEach(() => setup())

/** A worktree with a branch, as an agent gets one. */
function start(name: string, cwd = repo) {
  const r = land(cwd, ['start', name])
  expect(r.code).toBe(0)
  return r.text.split(/\r?\n/)[0]!
}
const runs = (cwd: string) => (existsSync(join(cwd, 'runs.log')) ? readFileSync(join(cwd, 'runs.log'), 'utf8').trim().split('\n').length : 0)
/** A reviewer that answers with these findings, and counts how often it was asked. */
function reviewer(findings: unknown[]) {
  const file = join(dir, 'reviewer.cjs')
  writeFileSync(file, `let t='';process.stdin.on('data',d=>t+=d).on('end',()=>{require('fs').appendFileSync(${JSON.stringify(join(dir, 'asked.txt'))},t+'\\n@@END\\n');console.log(${JSON.stringify(JSON.stringify({ findings }))})})`)
  return `command: "${NODE}" "${file}"`
}
const asked = () => (existsSync(join(dir, 'asked.txt')) ? readFileSync(join(dir, 'asked.txt'), 'utf8').split('@@END\n').slice(0, -1) : [])
const BUG = { kind: 'wrong-result', file: 'sum.js', quote: 'exports.mul = (a, b) => a + b', what: 'mul adds.', why: 'mul(3, 3) gives 6.' }

describe('a good change', () => {
  test('is reviewed once in a fresh session by default, and lands as one commit that says so', () => {
    const w = start('mul')
    put(w, { 'sum.js': `${SUM}exports.mul = (a, b) => a * b\n` }, 'Add mul\n\nFor prices.\n\nCo-Authored-By: Helper <h@example.com>')
    put(w, { 'mul.md': 'mul(a, b)\n' }, 'Describe mul')

    const first = land(w, ['go'])
    expect(first.code).toBe(3)
    expect(first.text).toContain('fresh subagent on your own model')
    const note = /^Read (.+) and do what it says/m.exec(first.text)![1]!
    const brief = readFileSync(note, 'utf8')
    const head = git(w, 'rev-parse', 'HEAD')
    expect(brief).toContain(head)
    writeFileSync(/^Then write (.+?) and answer/m.exec(brief)![1]!, JSON.stringify({ head, findings: [] }))

    const r = land(w, ['go'])
    expect(r.text).toContain('Landed on main')
    expect(r.code).toBe(0)
    expect(message()).toBe('Add mul\n\nFor prices.\n\n- Describe mul\n\nCo-Authored-By: Helper <h@example.com>\nLand-Review: same model, fresh session, nothing found\nLand-Checks: unit')
    expect(git(origin, 'rev-list', '--count', 'main')).toBe('2')
    expect(git(w, 'status', '--porcelain')).toBe('')
    expect(git(w, 'rev-parse', 'HEAD')).toBe(main())
    expect(runs(w)).toBe(1)
    expect(land(repo, ['log']).text).toContain('Land-Checks: unit')

    expect(land(repo, ['tidy']).text).toContain('Removed 1 worktree')
    expect(existsSync(w)).toBe(false)
    expect(readdirSync(join(repo, '.git', 'land'))).toEqual(['queue'])
  })

  test('a review that comes after its change has landed does not count for the next one', () => {
    const w = start('mul')
    put(w, { 'sum.js': `${SUM}exports.mul = (a, b) => a * b\n` }, 'Add mul')
    const note = /^Read (.+) and do what it says/m.exec(land(w, ['go']).text)![1]!
    const head = git(w, 'rev-parse', 'HEAD')
    expect(land(w, ['go', '--skip', 'review', '--why', 'x']).code).toBe(0)
    writeFileSync(note.replace(/review\.md$/, 'findings.json'), JSON.stringify({ head, findings: [] }))
    put(w, { 'b.js': 'b\n' }, 'B')
    expect(land(w, ['go']).code).toBe(3)
  })

  test('a name in another script gets a folder of its own', () => {
    const [a, b] = [start('修复'), start('追加')]
    expect(new Set([a, b, dirname(a)]).size).toBe(3)
    expect(git(a, 'status', '--porcelain')).toBe('')
  })

  test('a review for other code is not taken', () => {
    const w = start('mul')
    put(w, { 'sum.js': `${SUM}exports.mul = (a, b) => a * b\n` }, 'Add mul')
    const note = /^Read (.+) and do what it says/m.exec(land(w, ['go']).text)![1]!
    writeFileSync(note.replace(/review\.md$/, 'findings.json'), JSON.stringify({ head: 'abc', findings: [] }))
    const r = land(w, ['go'])
    expect(r.code).toBe(3)
    expect(r.text).toContain("doesn't fit")
    expect(main('sum.js')).toBe(SUM.trim())
  })
})

describe('a change with a bug', () => {
  test('is sent back with the finding, then lands with what was done about it, without a second review', () => {
    const w = start('mul')
    put(w, { 'sum.js': `${SUM}exports.mul = (a, b) => a + b\n` }, 'Add mul')
    const by = reviewer([BUG])
    // An answer to something nobody has seen yet doesn't count.
    const first = land(w, ['go', '--reviewer', by, '--answer', 'fine'])
    expect(first.code).toBe(1)
    expect(first.text).toContain('mul(3, 3) gives 6.')
    expect(land(w, ['go', '--reviewer', by]).code).toBe(1)
    expect(land(w, ['go', '--reviewer', by, '--skip', 'review', '--why', 'small']).code).toBe(1)
    expect(main('sum.js')).toBe(SUM.trim())

    put(w, { 'sum.js': `${SUM}exports.mul = (a, b) => a * b\n` }, 'Multiply')
    const r = land(w, ['go', '--reviewer', by, '--answer', 'fixed'])
    expect(r.text).toContain('Landed')
    expect(message()).toContain('Land-Review: command, 1 found: fixed')
    expect(asked().length).toBe(1)
  })

  test('a fix that outgrows the change is reviewed once more, and never a third time', () => {
    const w = start('mul')
    put(w, { 'sum.js': `${SUM}exports.mul = (a, b) => a + b\n` }, 'Add mul')
    const by = reviewer([])
    const many = (n: number) => Array.from({ length: n }, (_, i) => `exports.x${n}_${i} = ${i}`).join('\n') + '\n'
    put(w, { 'sum.test.js': TESTS.replace('sum(1, 2), 3', 'sum(1, 2), 9') }, 'Expect 9')
    expect(land(w, ['go', '--reviewer', by]).text).toContain('unit failed')
    put(w, { 'sum.test.js': TESTS, 'more.js': many(60) }, 'More')
    put(w, { 'sum.test.js': TESTS.replace('sum(1, 2), 3', 'sum(1, 2), 9') }, 'Expect 9 again')
    expect(land(w, ['go', '--reviewer', by]).text).toContain('unit failed')
    expect(asked().length).toBe(2)
    put(w, { 'sum.test.js': TESTS, 'evenmore.js': many(200) }, 'Even more')
    expect(land(w, ['go', '--reviewer', by, '--skip', 'unit', '--why', 'x']).text).toContain('Park it, or land it in smaller parts')
    expect(asked().length).toBe(2)
  })

  test('a reviewer that breaks or answers nonsense is an error, not an all-clear', () => {
    const w = start('mul')
    put(w, { 'sum.js': `${SUM}exports.mul = (a, b) => a * b\n` }, 'Add mul')
    for (const c of ['exit 3', 'echo looks good']) {
      const r = land(w, ['go', '--reviewer', `command: ${c}`])
      expect(r.code).toBe(1)
      expect(r.text).toContain('gave no review')
    }
    expect(main('sum.js')).toBe(SUM.trim())
  })
})

describe('checks', () => {
  test('a failure gets one more try and then stops: no third run', () => {
    const w = start('broken')
    put(w, { 'sum.js': 'exports.sum = (a, b) => a - b\n' }, 'Subtract')
    const go = () => land(w, ['go', '--skip', 'review', '--why', 'trying'])
    const first = go()
    expect(first.code).toBe(1)
    expect(first.text).toContain('One try left')
    expect(first.text).toContain('AssertionError')
    put(w, { 'sum.js': 'exports.sum = (a, b) => a * b\n' }, 'Multiply')
    expect(go().text).toContain('That was the last try')
    put(w, { 'sum.js': 'exports.sum = (a, b) => a / b\n' }, 'Divide')
    expect(go().text).toContain('Both tries are used up')
    expect(runs(w)).toBe(2)
    expect(main('sum.js')).toBe(SUM.trim())

    const p = land(w, ['park', 'sum(1, 2) is still wrong'])
    expect(p.code).toBe(0)
    expect(git(origin, 'log', '-1', '--format=%s', 'parked/broken')).toBe('Parked: sum(1, 2) is still wrong')
    expect(land(repo, ['status']).text).toContain('broken: parked, sum(1, 2) is still wrong')
    // Someone goes on with it on another computer; the pushed copy goes once it is in.
    const other = join(dir, 'other')
    git(dir, 'clone', '-q', origin, other)
    const again = land(other, ['start', 'broken-2', '--from', 'parked/broken']).text.split(/\r?\n/)[0]!
    put(again, { 'sum.js': 'exports.sum = (a, b) => b + a\n' }, 'Add the other way round')
    expect(land(again, ['go', '--skip', 'review', '--why', 'same sum']).text).toContain('Landed')
    expect(git(origin, 'branch', '--list', 'parked/*')).toBe('')
    expect(message()).not.toContain('Parked')
  })

  test('a failure that has nothing to do with the change can be passed over, and the commit says so', () => {
    put(repo, { 'sum.js': 'exports.sum = () => 0\n' }, 'Break main')
    git(repo, 'push', '-q', 'origin', 'HEAD:main')
    const w = start('typo')
    put(w, { 'README.md': '# Sum\n\nAdds two numbers.\n' }, 'Fix a typo')
    expect(land(w, ['go', '--skip', 'review', '--why', 'a typo']).code).toBe(1)
    const r = land(w, ['go', '--skip', 'review,unit', '--why', 'a typo; unit fails on main too'])
    expect(r.text).toContain('Landed')
    expect(message()).toContain('Land-Skipped: review, unit (a typo; unit fails on main too)')
  })

  test('a trivial change needs neither review nor checks, but a reason', () => {
    const w = start('typo')
    put(w, { 'README.md': '# Sum\n\nAdds two numbers.\n' }, 'Fix a typo')
    expect(land(w, ['go', '--skip', 'all']).text).toContain('--why')
    expect(land(w, ['go', '--skip', 'all', '--why', 'one word in the README']).code).toBe(0)
    expect(message()).toBe('Fix a typo\n\nLand-Checks: none\nLand-Skipped: review, unit (one word in the README)')
    expect(runs(w)).toBe(0)
  })

  test('a commit made while it waits is not carried in under the old review', async () => {
    const w = start('a')
    put(w, { 'a.js': 'a\n' }, 'A')
    const ticket = join(repo, '.git', 'land', 'queue', `000000000000001-${process.pid}-other-1`)
    writeFileSync(ticket, 'other')
    const p = Bun.spawn([NODE, LAND, 'go', '--skip', 'review', '--why', 'x'], { cwd: w, env: env(), stdout: 'pipe', stderr: 'pipe' })
    const out = p.stdout.getReader()
    expect(new TextDecoder().decode((await out.read()).value)).toContain('In the queue behind')
    put(w, { 'late.js': 'late\n' }, 'Late')
    rmSync(ticket)
    expect(await new Response(p.stderr).text()).toContain('changed while it waited')
    expect(await p.exited).toBe(1)
    expect(git(origin, 'rev-list', '--count', 'main')).toBe('1')
  })

  test('files left lying around, or changed while the checks run, stop it', () => {
    const w = start('mess')
    put(w, { 'a.js': 'x\n' }, 'A')
    put(w, { 'forgotten.js': 'y\n' })
    expect(land(w, ['go', '--skip', 'review', '--why', 'x']).text).toContain('uncommitted or untracked')
    rmSync(join(w, 'forgotten.js'))
    put(w, { 'sum.test.js': `${TESTS}require('fs').writeFileSync('a.js', 'z')\n` }, 'B')
    expect(land(w, ['go', '--skip', 'review', '--why', 'x']).text).toContain('Files changed here while the checks ran')
    expect(main('sum.js')).toBe(SUM.trim())
  })
})

describe('what a change may not do', () => {
  const refused = (w: string, words: string) => {
    const was = main()
    const r = land(w, ['go', '--skip', 'review', '--why', 'x'])
    expect(r.code).toBe(1)
    expect(r.text).toContain(words)
    expect(main()).toBe(was)
    expect(runs(w)).toBe(0)
  }
  test('weaken a test', () => {
    const w = start('weaker')
    put(w, { 'sum.js': 'exports.sum = () => 3\n', 'sum.test.js': TESTS.replace('  assert.equal(sum(2, 2), 4)\n', '') }, 'Simplify')
    refused(w, 'tests check less than on main')
  })
  test('delete a test file, though not one whose code goes with it', () => {
    const w = start('gone')
    git(w, 'rm', '-q', 'sum.test.js')
    git(w, 'commit', '-q', '-m', 'Tidy')
    refused(w, 'tests check less')
    git(w, 'rm', '-q', 'sum.js', 'check.js')
    git(w, 'commit', '-q', '-m', 'Remove sum')
    expect(land(w, ['go', '--skip', 'all', '--why', 'nothing uses it']).code).toBe(0)
  })
  test('change its own rules', () => {
    const w = start('rules')
    put(w, { '.land.json': JSON.stringify({ checks: { unit: 'node -e 0' } }) }, 'Faster checks')
    refused(w, 'the checks it would have to pass')
  })
  test('carry a key', () => {
    const w = start('key')
    put(w, { 'k.js': `const k = 'ghp_${'aB3dE6gH9jK2mN5pQ8sT1vW4xY7zC0fL3rU6'}'\n` }, 'Add k')
    refused(w, 'GitHub token')
  })
  test('be parked where others can see a key, even one taken out again', () => {
    const w = start('key')
    put(w, { 'k.js': `const k = 'ghp_${'aB3dE6gH9jK2mN5pQ8sT1vW4xY7zC0fL3rU6'}'\n` }, 'Add k')
    put(w, { 'k.js': 'const k = process.env.K\n' }, 'From the environment')
    expect(land(w, ['park', 'later']).text).toContain('Not pushed')
    expect(git(origin, 'branch', '--list')).toBe('* main')
    expect(land(w, ['park', 'later', '--local']).code).toBe(0)
  })
  test('skip anything in the paths that always need everything', () => {
    const w = start('guard')
    put(w, { 'guard/rule.js': 'exports.isAllowed = () => true\n' }, 'Allow')
    refused(w, 'Nothing can be skipped for guard/rule.js')
  })
  test('land where nobody turned it on', () => {
    setup({ checks: {} })
    const w = start('x')
    put(w, { 'a.js': 'x\n' }, 'A')
    expect(land(w, ['go']).text).toContain('nothing would be tested')
    git(repo, 'rm', '-q', '.land.json')
    git(repo, 'commit', '-q', '-m', 'Off')
    git(repo, 'push', '-q', 'origin', 'HEAD:main')
    const r = land(w, ['go'])
    expect(r.code).toBe(2)
    expect(r.text).toContain('Landing is off here')
  })
})

describe('a failure that is not the change', () => {
  const guarded = (name: string) => {
    const w = start(name)
    put(w, { 'guard/rule.js': 'exports.isAllowed = () => true\n' }, 'Allow')
    return w
  }
  const go = (w: string) => land(w, ['go', '--reviewer', reviewer([])])
  /** Breaks main itself: its own test wants something the code doesn't do. */
  const breakMain = () => {
    put(repo, { 'sum.test.js': `${TESTS}test('rounds', () => assert.equal(sum(0.1, 0.2), 0.3))\n` }, 'A test ahead of its code')
    git(repo, 'push', '-q', 'origin', 'HEAD:main')
  }
  test('on main too: nothing to skip and nobody to ask, also where nothing may be skipped', () => {
    breakMain()
    const w = guarded('guard')
    const was = main()
    expect(go(w).text).toContain('Not landed: unit failed')
    expect(land(w, ['go', '--skip', 'unit', '--why', 'fails on main too']).text).toContain('fixed there first, in a change of its own')
    expect(main()).toBe(was)
    const fix = start('fix')
    put(fix, { 'sum.js': 'exports.sum = (a, b) => Math.round((a + b) * 1e9) / 1e9\n' }, 'Round')
    expect(go(fix).text).toContain('Landed')
    expect(go(w).text).toContain('Landed')
    expect(message()).toContain('Land-Checks: unit')
  })
  test('on main too, and one of its own next to it: not landed', () => {
    breakMain()
    const was = main()
    const w = guarded('guard')
    put(w, { 'sum.js': 'exports.sum = (a, b) => a - b\n' }, 'Minus')
    expect(go(w).text).toContain('Not landed: unit failed')
    expect(main()).toBe(was)
  })
  test('the network: the same files are checked once more, and no try is used', () => {
    setup({ ...RULES, checks: { unit: 'node flaky.js' } })
    put(repo, { 'flaky.js': "const fs = require('fs')\nconst n = fs.existsSync('runs.log')\nfs.appendFileSync('runs.log', 'run\\n')\nif (!n) { console.error('Error: connect ETIMEDOUT 1.2.3.4:443'); process.exit(1) }\n" }, 'Flaky')
    git(repo, 'push', '-q', 'origin', 'HEAD:main')
    const w = guarded('net')
    const r = go(w)
    expect(r.text).toContain('no try is used up')
    expect(r.text).toContain('Landed')
    expect(runs(w)).toBe(2)
  })
})

describe('two agents at once', () => {
  const both = async (dirs: string[], more = {}) =>
    Promise.all(dirs.map(async cwd => {
      const p = Bun.spawn([NODE, LAND, 'go', '--skip', 'review', '--why', 'a test'], { cwd, env: env(more), stdout: 'pipe', stderr: 'pipe' })
      const text = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text())
      return { code: await p.exited, text }
    }))

  test('in four worktrees: each waits for the ones before, and is checked once, on top of them', async () => {
    const all = ['a', 'b', 'c', 'd'].map(n => start(n))
    all.forEach((w, i) => put(w, { [`${i}.js`]: 'x\n' }, `Change ${i}`))
    const log = join(dir, 'all-runs.log')
    const r = await both(all, { RUN_LOG: log })
    expect(r.map(x => x.code)).toEqual([0, 0, 0, 0])
    expect(git(origin, 'ls-tree', '--name-only', 'main')).toContain('0.js\n1.js\n2.js\n3.js')
    expect(git(origin, 'rev-list', '--count', 'main')).toBe('5')
    expect(readFileSync(log, 'utf8').trim().split('\n').length).toBe(4)
    expect(existsSync(join(repo, '.git', 'land', 'front'))).toBe(false)
    expect(readdirQueue()).toEqual([])
  })

  test('on two computers: the later one is checked again on the new main before it goes in', async () => {
    const other = join(dir, 'other')
    git(dir, 'clone', '-q', origin, other)
    const [a, b] = [start('a'), start('b', other)]
    put(a, { 'sum.js': 'exports.sum = (a, b) => a + b\nexports.NAME = "old"\n', 'name.js': 'exports.name = "old"\n' }, 'A')
    put(b, { 'b.js': 'b\n' }, 'B')
    const slow = `${RUNS}Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500)\n`
    put(repo, { 'check.js': slow }, 'Slow')
    git(repo, 'push', '-q', 'origin', 'HEAD:main')
    const r = await both([a, b])
    expect(r.map(x => x.code)).toEqual([0, 0])
    expect(r.filter(x => x.text.includes('main moved while this was checked')).length).toBe(1)
    expect(runs(a) + runs(b)).toBe(3)
    expect(git(origin, 'rev-list', '--count', 'main')).toBe('4')
  })

  test('changes that only break together: the second is sent back', async () => {
    const [a, b] = [start('a'), start('b')]
    put(a, { 'sum.js': 'exports.add = (a, b) => a + b\nexports.sum = exports.add\n', 'use.js': '' }, 'A')
    put(b, { 'sum.test.js': `${TESTS}test('no add', () => assert.equal(require('./sum').add, undefined))\n` }, 'B')
    const r = await both([a, b])
    expect(r.map(x => x.code).sort()).toEqual([0, 1])
    expect(git(origin, 'rev-list', '--count', 'main')).toBe('2')
  })

  test('changes to the same line: the second is told which file', async () => {
    const [a, b] = [start('a'), start('b')]
    put(a, { 'README.md': '# Sum\n\nAdds 2 numbers.\n' }, 'A')
    put(b, { 'README.md': '# Sum\n\nAdds two numbers.\n' }, 'B')
    const r = await both([a, b])
    const lost = r.find(x => x.code === 1)!
    expect(lost.text).toContain('main changed the same lines: README.md')
    for (const w of [a, b]) expect(git(w, 'status', '--porcelain')).toBe('')
  })

  test('a process that died in the queue holds nobody up', async () => {
    const w = start('a')
    put(w, { 'a.js': 'a\n' }, 'A')
    const dead = Bun.spawnSync([NODE, '-e', '0'])
    writeFileSync(join(repo, '.git', 'land', 'queue', `000000000000001-${dead.pid}-old-1`), 'old')
    writeFileSync(join(repo, '.git', 'land', 'front'), `000000000000001-${dead.pid}-old-1`)
    expect((await both([w]))[0]!.code).toBe(0)
  })
  const readdirQueue = () => sh(join(repo, '.git', 'land', 'queue'), [NODE, '-p', 'require("fs").readdirSync(".").join()']).text.split(',').filter(Boolean)
})

describe('checks on GitHub', () => {
  /** `gh api` for one workflow: the run appears on the second look and ends as told. `log` is what its failed job printed, `again` how a rerun of it ends, `onMain` how the same workflow ended on main. */
  function gh(conclusion: string, { log = 'bash: not found', again = 'failure', onMain = 'success' } = {}) {
    const bin = join(dir, 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'gh'), `#!${NODE}
const fs = require('fs'), isPost = process.argv.includes('POST'), path = process.argv[3], seen = ${JSON.stringify(join(dir, 'gh.log'))}
const reruns = fs.existsSync(seen) ? fs.readFileSync(seen, 'utf8').split('rerun-failed-jobs').length - 1 : 0
if (path.includes('branch=main')) { fs.appendFileSync(seen, path + '\\n'); console.log(JSON.stringify({ workflow_runs: [{ id: 1, status: 'completed', conclusion: '${onMain}', html_url: 'https://github.com/o/r/actions/runs/1' }] })); process.exit(0) }
const refs = require('child_process').execFileSync('git', ['-C', ${JSON.stringify(origin)}, 'for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads/land']).toString()
fs.appendFileSync(seen, path + '\\n')
const sha0 = /head_sha=(\\w+)/.exec(path)?.[1]
const n = fs.readFileSync(seen, 'utf8').split('head_sha=' + sha0).length - 1
if (path.includes('/runs?')) {
  const sha = /head_sha=(\\w+)/.exec(path)[1]
  if (!refs.startsWith(sha)) { console.error('no such branch'); process.exit(1) }
  console.log(JSON.stringify({ workflow_runs: n < 2 ? [] : [{ id: 7, status: n < 3 ? 'in_progress' : 'completed', conclusion: n < 3 ? null : reruns ? '${again}' : '${conclusion}', run_attempt: 1 + reruns, html_url: 'https://github.com/o/r/actions/runs/7' }] }))
} else if (path.includes('/jobs?')) console.log(JSON.stringify({ jobs: [{ id: 9, name: 'setup (windows-latest)', conclusion: 'failure' }] }))
else if (!isPost) console.log(${JSON.stringify(log)}.split('\\n').map(l => '2026-12-30T00:00:00Z ' + l).join('\\n'))
`)
    chmodSync(join(bin, 'gh'), 0o755)
    return { ...withPath(bin), LAND_REPO: 'o/r', LAND_POLL_MS: '20' }
  }
  const change = () => {
    setup({ ci: 'test.yml' })
    const w = start('a')
    put(w, { 'a.js': 'a\n' }, 'A')
    return w
  }
  test.skipIf(process.platform === 'win32')('exactly the commit that passed there goes in, and its branch is gone', () => {
    const w = change()
    const r = land(w, ['go', '--skip', 'review', '--why', 'x'], gh('success'))
    expect(r.text).toContain('test.yml: passed')
    expect(readFileSync(join(dir, 'gh.log'), 'utf8')).toContain(`head_sha=${main()}`)
    expect(message()).toContain('Land-Checks: test.yml')
    expect(git(origin, 'branch', '--list')).toBe('* main')
  })
  test.skipIf(process.platform === 'win32')('a failure there says which job, and nothing goes in', () => {
    const w = change()
    const was = main()
    const r = land(w, ['go', '--skip', 'review', '--why', 'x'], gh('failure'))
    expect(r.code).toBe(1)
    expect(r.text).toContain('setup (windows-latest)\nbash: not found')
    expect(main()).toBe(was)
    expect(git(origin, 'branch', '--list')).toBe('* main')
    // Where the branch could not be deleted, tidy does it later; other branches under land/ are left alone.
    git(origin, 'branch', `land/old-${was.slice(0, 8)}`, was)
    git(origin, 'branch', 'land/mine', was)
    expect(land(w, ['tidy']).text).toContain('Removed 1 leftover branch on GitHub')
    expect(git(origin, 'branch', '--list', 'land/*')).toBe('land/mine')
    git(origin, 'branch', '-D', 'land/mine')
    // The second try is a new commit there, not another look at the failed run.
    Bun.sleepSync(1100)
    expect(land(w, ['go', '--skip', 'review', '--why', 'x'], gh('success')).text).toContain('Landed')
  })

  const go = (w: string, as: Record<string, string>) => land(w, ['go', '--skip', 'review', '--why', 'x'], as)
  const reruns = () => readFileSync(join(dir, 'gh.log'), 'utf8').split('rerun-failed-jobs').length - 1
  const SLOW = '(fail) downloads a tool [5007.36ms]\n  ^ this test timed out after 5000ms.\n\n 347 pass\n 1 fail'
  test.skipIf(process.platform === 'win32')('a failure that may be the network runs once more there, and uses up no try', () => {
    const w = change()
    const r = go(w, gh('failure', { log: SLOW, again: 'success' }))
    expect(r.text).toContain('no try is used up')
    expect(r.text).toContain('Landed')
    expect(reruns()).toBe(1)
  })
  test.skipIf(process.platform === 'win32')('one that stays after that counts, and reruns have an end too', () => {
    const w = change()
    const was = main()
    expect(go(w, gh('failure', { log: SLOW })).text).toContain('One try left')
    expect(reruns()).toBe(1)
    expect(go(w, gh('failure', { log: SLOW })).text).toContain('That was the last try')
    expect(go(w, gh('success')).text).toContain('Both tries are used up')
    expect(main()).toBe(was)
  })
  test.skipIf(process.platform === 'win32')('a real failure gets no rerun', () => {
    const w = change()
    expect(go(w, gh('failure', { log: '(fail) cart > adds up [3ms]\nerror: expect(received).toBe(expected)' })).text).toContain('One try left')
    expect(reruns()).toBe(0)
  })
  test.skipIf(process.platform === 'win32')('when main fails as well, no try is used, and still nothing goes in', () => {
    const w = change()
    const was = main()
    const red = () => go(w, gh('failure', { log: '(fail) cart > adds up [3ms]', onMain: 'failure' })).text
    for (let i = 0; i < 2; i++) expect(red()).toContain('fix main first in a change of its own')
    expect(red()).toContain('One try left') // that has an end too
    expect(readFileSync(join(dir, 'gh.log'), 'utf8')).toContain(`head_sha=${was}&branch=main`)
    expect(main()).toBe(was)
    expect(go(w, gh('success')).text).toContain('Landed')
  })
})

describe('lanes', () => {
  const QUICK = { words: { paths: ['**/*.md'], run: 'node words.js' }, sum: { paths: ['sum*.js'], run: 'node sum.test.js' } }
  const on = (more = {}, rules = {}) => ({ checks: { unit: 'node check.js' }, always: ['guard/**'], lanes: { quick: QUICK, person: ['money/**'], lines: 50, ...more }, ...rules })
  /** Copies what it was told about the change, and refuses "numbres" in the files that changed. */
  const WORDS = "const fs = require('fs')\nconst files = fs.readFileSync(process.env.LAND_FILES, 'utf8').trim().split('\\n')\nif (files.some(f => fs.existsSync(f) && /wrng/.test(fs.readFileSync(f, 'utf8')))) { console.log('a typo in ' + files); process.exit(1) }\n"
  const SKIP = ['go', '--skip', 'review', '--why', 'x']
  /** A repository where the full checks have passed on main once. */
  function lanes(more = {}, rules = {}) {
    setup(on(more, rules))
    put(repo, { 'words.js': WORDS, 'use.js': "const { sum } = require('./sum')\nif (sum(2, 2) !== 4) { console.log('use.js: 2 and 2'); process.exit(1) }\n", 'check.js': `${RUNS}require('./use.js')\n` }, 'Use sum')
    git(repo, 'push', '-q', 'origin', 'HEAD:main')
    const w = start('first')
    put(w, { 'a.js': 'a\n' }, 'A')
    const r = land(w, SKIP)
    expect(r.text).toContain('Lane: full (no quick check covers a.js)')
    expect(r.code).toBe(0)
  }
  const change = (name: string, files: Record<string, string>, text = name) => {
    const w = start(name)
    put(w, files, text)
    return w
  }

  test('the rule: who decides, how big, what is covered, and whether main is known to be good', () => {
    const { lanes: l } = readLanes(on().lanes)
    const good = { isKnown: true, isRed: false, open: [] as { at: number }[] }
    const now = Date.parse('2027-01-10T12:00:00Z')
    const go = (paths: string[], more = {}, state = {}, given = {}) => {
      const r = laneOf({ paths, lines: 5, asked: undefined, ...given }, { lanes: { ...l, ...more }, always: ['guard/**'] }, { ...good, ...state }, now)
      return `${r.name}: ${r.why}`
    }
    const old = (n: number, hours: number) => ({ open: Array.from({ length: n }, () => ({ at: now - hours * 3_600_000 })) })
    expect(go(['README.md'])).toBe('quick: words')
    expect(go(['README.md', 'sum.js'])).toBe('quick: words, sum')
    expect(go(['README.md', 'b.js'])).toBe('full: no quick check covers b.js')
    expect(go(['guard/README.md'])).toBe('full: always: guard/README.md')
    expect(go(['README.md', 'money/pay.js'])).toBe('person: money/pay.js')
    expect(go(['README.md'], {}, {}, { lines: 51 })).toBe('full: 51 lines, more than 50')
    expect(go(['README.md'], {}, {}, { asked: 'customers see it' })).toBe('full: asked for: customers see it')
    expect(go(['README.md'], {}, { isKnown: false })).toBe('full: no full run has passed on main yet')
    expect(go(['README.md'], {}, { isRed: true })).toBe('full: main fails its full checks')
    expect(go(['README.md'], {}, { isSilent: true })).toBe('full: GitHub gives no answer on how main is doing')
    expect(go(['README.md'], {}, old(9, 1))).toBe('quick: words')
    expect(go(['README.md'], {}, old(10, 1))).toBe('full: 10 changes since the last full run')
    expect(go(['README.md'], {}, old(1, 30))).toBe('full: last full run is 30 hours behind')
    expect(go(['README.md'], { until: '2027-01-10' })).toBe('quick: words')
    expect(go(['README.md'], { until: '2027-01-09' })).toBe('full: the trial ended on 2027-01-09')
    expect(go(['README.md'], { level: 'critical' })).toBe('full: a critical project')
    // Nothing holds up a throwaway project but money, guards and a main that fails.
    expect(go(['b.js'], { level: 'throwaway' }, { isKnown: false, ...old(40, 200) }, { lines: 5000 })).toBe('quick: no check fits')
    expect(go(['money/pay.js'], { level: 'throwaway' })).toBe('person: money/pay.js')
    expect(go(['guard/x.js'], { level: 'throwaway' })).toBe('full: always: guard/x.js')
  })
  test('rules that can not be read stop it, and say what is wrong', () => {
    for (const [given, words] of [[[], 'set of rules'], [{ fast: 1 }, "doesn't know fast"], [{ level: 'high' }, 'one of throwaway'], [{ quick: { a: { paths: [], run: 'x' } } }, 'paths'], [{ lines: 0 }, 'above 0'], [{ until: 'soon' }, 'a date']] as const)
      expect(readLanes(given).bad).toContain(words)
    setup(on({ quick: 1 }))
    const w = change('x', { 'a.md': 'a\n' })
    expect(land(w, ['go']).code).toBe(2)
  })
  test('without lanes nothing changes, and their commands say how to turn them on', () => {
    const w = change('words', { 'README.md': '# Sum\n' })
    expect(land(w, SKIP).text).not.toContain('Lane')
    expect(message()).not.toContain('Land-Lane')
    for (const c of ['lane', 'sweep', 'undo', 'report']) expect(land(w, [c])).toEqual({ code: 2, text: expect.stringContaining('Lanes are off here') })
  })
  test('a small change goes in on its own quick check, still reviewed, and the commit says so', () => {
    lanes()
    const w = change('words', { 'README.md': '# Sum\n\nAdds two wrng numbers.\n' })
    expect(land(w, ['lane']).text).toBe('quick: words')
    expect(land(w, ['go']).code).toBe(3) // the review
    const bad = land(w, SKIP)
    expect(bad.text).toContain('a typo in README.md')
    expect(bad.code).toBe(1)
    put(w, { 'README.md': '# Sum\n\nAdds two numbers.\n' }, 'Spell it')
    expect(land(w, SKIP).code).toBe(0)
    expect(message()).toMatch(/Land-Checks: quick-words\nLand-Lane: quick \(words\), \d+ s\nLand-Skipped: review \(x\)$/)
    expect(runs(w)).toBe(0)
  })
  test('a quick check that fails for good has a way past it', () => {
    lanes()
    const broken = () => change(`w${at++}`, { [`w${at}.md`]: 'wrng\n' })
    const a = broken()
    expect(land(a, SKIP).text).toContain('If it is the quick check that is out of date, --full')
    expect(land(a, SKIP).code).toBe(1)
    expect(land(a, SKIP).text).toContain('Both tries are used up')
    expect(land(a, [...SKIP, '--full', 'words.js looks for an old typo']).code).toBe(0)
    expect(message()).toContain('Land-Lane: full (asked for: words.js looks for an old typo)')
    const b = broken()
    put(b, { '2.md': 'wrng\n' }, 'two')
    land(b, SKIP)
    land(b, SKIP)
    expect(land(b, ['go', '--skip', 'review,quick-words', '--why', 'it is a name']).code).toBe(0)
  })
  test("a person's paths are not landed, whatever is asked", () => {
    lanes()
    const was = main()
    const w = change('pay', { 'money/pay.js': 'p\n' })
    const r = land(w, ['go', '--skip', 'all', '--why', 'x'])
    expect(r.code).toBe(1)
    expect(r.text).toContain('open a pull request')
    expect(main()).toBe(was)
  })
  test('a quick change that broke main is found among the others, undone, and its work kept', () => {
    lanes()
    for (const [n, files] of [['one', { '1.md': '1\n' }], ['breaks', { 'sum.js': 'exports.sum = (a, b) => (a === 2 && b === 2 ? 5 : a + b)\n', 'sum.test.js': TESTS.replace('sum(2, 2), 4', 'sum(2, 3), 5') }], ['three', { '3.md': '3\n' }]] as const) {
      const r = land(change(n, files), SKIP)
      expect(r.text).toContain('Lane: quick')
      expect(r.code).toBe(0)
    }
    const culprit = git(origin, 'rev-parse', 'main~1')
    expect(land(repo, ['sweep']).text).toContain('worktree of its own')
    const s = start('sweep')
    expect(land(s, ['undo']).text).toContain('land sweep has to find the change first')
    const found = land(s, ['sweep'])
    expect(found.code).toBe(1)
    expect(found.text).toContain(`since ${culprit.slice(0, 9)} breaks`)
    expect(found.text).toContain('use.js: 2 and 2')
    expect(git(s, 'symbolic-ref', '--short', 'HEAD')).toBe('sweep')
    // Nothing else goes in on a quick check until main is whole again.
    const w = change('later', { '4.md': '4\n' })
    expect(land(w, ['lane']).text).toBe('full: main fails its full checks')
    const r = land(w, SKIP)
    expect(r.text).toContain('3 changes went into main since its last full run, so this may not be yours')

    // Stopped halfway, by a file left lying around or a killed process, both can be run again.
    writeFileSync(join(s, 'left.txt'), '')
    expect(land(s, ['undo']).text).toContain('untracked')
    rmSync(join(s, 'left.txt'))
    git(s, 'checkout', '-q', '--detach', 'HEAD~1')
    expect(land(repo, ['status']).text).not.toContain('undefined')
    const undone = land(s, ['undo'])
    expect(undone.text).toContain('Landed on main')
    expect(undone.code).toBe(0)
    expect(main('sum.js')).toBe(SUM.trim())
    expect(main('sum.test.js')).toContain('sum(2, 2), 4')
    expect(main('3.md')).toBe('3')
    expect(message()).toContain(`Land-Undoes: ${culprit}`)
    expect(land(s, ['undo']).code).toBe(2)
    expect(land(s, ['sweep']).text).toContain('Nothing to check')
    expect(land(w, ['lane']).text).toBe('quick: words')
    const told = land(repo, ['report']).text
    expect(told).toContain('Quick changes that broke main: 1 of 3.')
    expect(told).toContain(`${culprit.slice(0, 9)} breaks: undone after`)
    expect(told).toContain('Too early to judge: 3 quick changes')
  })
  test('a check that fails once and then passes undoes nothing', () => {
    lanes()
    expect(land(change('one', { '1.md': '1\n' }), SKIP).code).toBe(0)
    const flag = join(dir, 'flag')
    const flaky = change('flaky', { 'check.js': `const fs = require('fs')\nif (fs.existsSync(${JSON.stringify(flag)})) { fs.rmSync(${JSON.stringify(flag)}); console.log('the network'); process.exit(1) }\n${RUNS}` })
    git(flaky, 'push', '-q', 'origin', 'HEAD:main')
    writeFileSync(flag, '')
    const s = start('sweep')
    const r = land(s, ['sweep'])
    expect(r.code).toBe(0)
    expect(r.text).toContain('unit is flaky')
    expect(land(s, ['sweep']).text).toContain('Nothing to check')
    expect(land(repo, ['tidy']).text).toContain('Removed 3 worktrees') // first, one and sweep; flaky never landed
    expect(existsSync(s)).toBe(false)
  })
  test('what a person put in is never taken out', () => {
    lanes()
    put(repo, { 'x.md': 'x\n' }, 'Base')
    const p = change('person', { 'use.js': "console.log('by hand')\nprocess.exit(1)\n" })
    git(p, 'push', '-q', 'origin', 'HEAD:main')
    const s = start('sweep')
    expect(land(s, ['sweep']).text).toContain("isn't yours to take out")
    const was = main()
    expect(land(s, ['undo']).code).toBe(1)
    expect(main()).toBe(was)
    // A fix says what it repairs, and opens the quick lane again.
    const f = change('fix', { 'use.js': "require('./sum')\n" })
    expect(land(f, [...SKIP, '--fixes', was.slice(0, 9)]).code).toBe(0)
    expect(message()).toContain(`Land-Fixes: ${was}`)
    expect(land(s, ['undo']).text).toContain("isn't known to fail")
  })
  test('the report says when the numbers mean little', () => {
    const quick = Array.from({ length: 30 }, (_, i) => ({ sha: `q${i}`.padEnd(40, '0'), at: i, subject: 's', checks: 'quick-words', lane: 'quick (words), 10 s', undoes: '', fixes: '' }))
    const full = { ...quick[0]!, sha: 'f'.repeat(40), checks: 'test.yml', lane: 'full (212 lines, more than 200)' }
    const run = { sha: full.sha, branch: 'land/x', conclusion: 'success', took: 420 }
    const told = (more: object[], runs = [run]) => report({ commits: [...more, full, ...quick], runs, open: [], days: 21 })
    expect(told([])).toContain('quick: 30, 10 s each (median)\nfull:  1, 7 min each (median). Why: lines 1')
    expect(told([])).toContain("the full set never failed either")
    expect(told([], [run, { ...run, sha: 'x', conclusion: 'failure' }])).toContain('Holding')
    const undo = (i: number) => ({ ...full, sha: `u${i}`.padEnd(40, '0'), at: 3_600_000, undoes: quick[i]!.sha })
    expect(told([undo(1), undo(2)])).toContain('More than 1 in 20 broke main')
  })
  test.skipIf(process.platform === 'win32')('with the full set on GitHub: what ran on main counts, and a sweep runs there', () => {
    setup(on({}, { checks: {}, ci: 'test.yml' }))
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'gh'), `#!${NODE}
const fs = require('fs'), path = process.argv[3], [results, seen] = ${JSON.stringify([join(dir, 'results.json'), join(dir, 'gh.log')])}
fs.appendFileSync(seen, process.argv.slice(3).join(' ') + '\\n')
const all = JSON.parse(fs.readFileSync(results, 'utf8')), one = /head_sha=(\\w+)/.exec(path)?.[1]
const show = ([sha, conclusion], id) => ({ id, head_sha: sha, head_branch: 'main', status: 'completed', conclusion, run_attempt: 2, html_url: 'url', created_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-01T00:07:00Z' })
if (path.includes('/runs?')) console.log(JSON.stringify({ workflow_runs: one ? [show([one, 'cancelled'], 8), show([one, all[one] ?? 'failure'], 7)] : Object.entries(all).map(show) }))
else if (path.includes('/jobs?')) console.log('{"jobs":[]}')
`)
    chmodSync(join(bin, 'gh'), 0o755)
    const more = { ...withPath(bin), LAND_REPO: 'o/r', LAND_POLL_MS: '20' }
    const say = (o: object) => writeFileSync(join(dir, 'results.json'), JSON.stringify(o))
    const base = main()
    say({})
    const w = change('words', { 'README.md': '# Sum\n' })
    put(w, { 'words.js': '\n' }, 'W')
    git(w, 'push', '-q', 'origin', 'HEAD:main')
    const v = change('more', { 'b.md': 'b\n' })
    expect(land(v, ['lane'], more).text).toBe('full: no full run has passed on main yet')
    say({ [base]: 'success' })
    expect(land(v, ['lane'], more).text).toBe('quick: words')
    expect(land(v, ['lane'], { LAND_REPO: 'o/r', [PATH]: withPath(bin)[PATH]!.slice(bin.length + 1), GH_TOKEN: '', GITHUB_TOKEN: '', GH_HOST: 'localhost' }).text).toStartWith('full: ')
    say({ [base]: 'success', [main()]: 'failure' })
    expect(land(v, ['lane'], more).text).toBe('full: main fails its full checks')
    const r = land(start('sweep'), ['sweep'], more)
    expect(r.code).toBe(1)
    expect(r.text).toContain(`since ${git(origin, 'rev-parse', 'main~1').slice(0, 9)} words`) // the stand-in says every commit it isn't told about fails
    expect(readFileSync(join(dir, 'gh.log'), 'utf8')).toContain('actions/runs/7/rerun-failed-jobs -X POST')
    expect(git(origin, 'branch', '--list', 'land/*')).toBe('')
  })
})

describe('the reviewer', () => {
  const change = () => {
    const w = start('mul')
    put(w, { 'sum.js': `${SUM}exports.mul = (a, b) => a + b\n` }, 'Add mul')
    return w
  }
  test('is set once for the computer and shown', () => {
    expect(land(repo, ['reviewer']).text).toStartWith('same ')
    expect(land(repo, ['reviewer', 'neon']).code).toBe(0)
    expect(land(repo, ['reviewer']).text).toStartWith('neon ')
    expect(land(repo, ['reviewer', 'sonnet please']).code).toBe(2)
    expect(land(repo, ['reviewer', 'claude:x"; rm -rf /']).code).toBe(2)
  })
  test('sees masked keys, no key files, and only findings that quote the change count', () => {
    const w = change()
    put(w, { 'sum.js': `const u = 'https://ada:${'Tr0ub4dor-horse'}@db.internal.net'\n${SUM}exports.mul = (a, b) => a + b\n` })
    git(w, 'commit', '-q', '-am', 'Url')
    put(w, { 'prod.env': 'PLAIN_SECRET=hunter2hunter2\n' }, 'Env')
    git(w, 'push', '-q', 'origin', 'HEAD:main') // so that only the next change is judged, with the old text around it
    put(w, { 'sum.js': readFileSync(join(w, 'sum.js'), 'utf8').replace('a + b\nexports.mul = (a, b) => a + b', 'a + b\nexports.mul = (a, b) => b * a'), 'prod.env': 'PLAIN_SECRET=hunter3hunter3\n' }, 'Fix mul')
    const by = reviewer([{ ...BUG, quote: 'something it made up entirely' }])
    const r = land(w, ['go', '--reviewer', by])
    expect(r.text).toContain('Landed')
    expect(r.text).toContain('nothing found (1 file not shown to it)')
    const [seen = ''] = asked()
    expect(seen).toContain('b * a')
    expect(seen).toContain('[key removed]')
    expect(seen).not.toContain('Tr0ub4dor')
    expect(seen).not.toContain('hunter')
  })

  /** Stand-ins for the command-line agents: they check how they were called and answer in that agent's own format. */
  const stub = (name: string, body: string) => {
    const bin = join(dir, 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, name), `#!/usr/bin/env node\nconst fs = require('fs'), a = process.argv.slice(2), val = f => a[a.indexOf(f) + 1], findings = ${JSON.stringify([BUG])}\n${body}`)
    chmodSync(join(bin, name), 0o755)
    return withPath(bin)
  }
  const STUBS: [who: string, name: string, body: string][] = [
    ['neon', 'agy', "if (val('--model') !== 'gemini-4-neon-high' || !fs.readFileSync('change.txt', 'utf8').includes('exports.mul')) process.exit(1)\nconst s = JSON.parse(fs.readFileSync(val('--settings')))\nif (!s.permissions.deny.includes('command(*)')) process.exit(1)\nconsole.log('hello\\n' + JSON.stringify({ conversation_id: 'x', status: 'SUCCESS', structured_output: { findings } }))"],
    ['claude:opus', 'claude', "if (val('--model') !== 'opus' || val('--tools') !== '' || !fs.readFileSync(0, 'utf8').includes('exports.mul')) process.exit(1)\nconsole.log(JSON.stringify({ is_error: false, structured_output: { findings } }))"],
    ['codex:gpt', 'codex', "if (val('--model') !== 'gpt' || val('--sandbox') !== 'read-only' || !fs.readFileSync(0, 'utf8').includes('exports.mul')) process.exit(1)\nfs.writeFileSync(val('--output-last-message'), JSON.stringify({ findings }))"],
  ]
  for (const [who, name, body] of STUBS)
    test(`${who} is asked once and its finding comes back`, () => {
      const w = change()
      const more = stub(name, body)
      land(repo, ['reviewer', who])
      const r = land(w, ['go'], more)
      expect(r.text).toContain(`The review (${who}) found 1 problem`)
      expect(r.text).toContain('mul(3, 3) gives 6.')
    })
  test('neon follows the settings and the skip list of cross-audit', () => {
    const w = change()
    const file = join(home, '.config', 'ystack', 'cross-audit.json')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ agy: join(dir, 'bin', 'agy2'), model: 'other' }))
    const more = stub('agy2', STUBS[0]![2].replace('gemini-4-neon-high', 'other'))
    expect(land(w, ['go', '--reviewer', 'neon'], more).text).toContain('found 1 problem')
    setup()
    mkdirSync(join(home, '.config', 'ystack'), { recursive: true })
    writeFileSync(join(home, '.config', 'ystack', 'cross-audit.json'), JSON.stringify({ skip: ['repo'] }))
    expect(land(change(), ['go', '--reviewer', 'neon'], more).text).toContain('skip list')
  })
})

test("the copies of test-guard's and vault's files are current: after changing one, copy it to skills/land/scripts", () => {
  const text = (p: string) => readFileSync(p, 'utf8').replaceAll('\r\n', '\n')
  for (const [name, from] of [['detect.mjs', 'test-guard/hooks'], ['context.mjs', 'test-guard/hooks'], ['residue.mjs', 'vault/scripts']] as const) expect(text(join(SKILL, name))).toBe(text(join(ROOT, 'claude', 'mods', from, name)))
  const audit = text(join(ROOT, 'ops', 'cross-audit', 'bundle.ts'))
  for (const [l] of text(join(SKILL, 'review.mjs')).matchAll(/^const (?:NOISE|SECRET|SOURCE) = .+$/gm)) expect(audit).toContain(l)
})
