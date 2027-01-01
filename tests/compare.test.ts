import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { judge } from '../skills/perf-loop/scripts/compare.mjs'

const verdict = (before: number[], after: number[], more = {}) => judge({ before, after, ...more }).text.split('\n')[2]!

test('faster counts only past the spread and the least that is worth a change', () => {
  expect(verdict([1000, 1100, 1050], [300, 310, 290], { caught: [[true, true]] })).toBe('Yes: it saves 71%, 750 ms a run. It catches the planted mistake.')
  expect(verdict([1000, 1100, 1050], [300, 310, 290])).toContain('is not tested: use --plant')
  expect(verdict([1000, 1400, 1200], [700, 1100, 900])).toBe('No: 25% is inside the spread of the runs.')
  expect(verdict([1000, 1010, 1020], [900, 910, 920])).toBe('No: it saves 10%, less than the 20% that would be worth a change.')
  expect(verdict([1000, 1010, 1020], [1100, 1110, 1120])).toBe('No: it is not faster here.')
})
test('a fast tool that catches less is a no, and a mistake nobody catches proves nothing', () => {
  const caught = [[true, false], [true, true]]
  expect(verdict([1000, 1100, 1050], [10, 11, 12], { caught })).toBe('No: it misses 1 of 2 planted mistakes that the old way catches.')
  expect(verdict([1000, 1100, 1050], [10, 11, 12], { caught: [[false, false]] })).toContain("Can't tell")
})
test('on a real project: the planted mistake is tried on both and taken back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'compare-'))
  try {
    const node = Bun.which('node') ?? 'node'
    const run = (...cmd: string[]) => {
      const r = Bun.spawnSync(cmd, { cwd: dir })
      return { code: r.exitCode, text: r.stdout.toString() + r.stderr.toString() }
    }
    const tool = (after: string, ...more: string[]) => run(node, join(import.meta.dir, '../skills/perf-loop/scripts/compare.mjs'), '--before', 'node slow.js', '--after', after, '--runs', '3', ...more)
    const look = "if (require('fs').readFileSync('a.js', 'utf8').includes('debugger')) process.exit(1)\n"
    writeFileSync(join(dir, 'a.js'), 'one\ntwo\n')
    writeFileSync(join(dir, 'slow.js'), `${look}setTimeout(() => {}, 900)\n`)
    writeFileSync(join(dir, 'fast.js'), look)
    writeFileSync(join(dir, 'blind.js'), '\n')
    writeFileSync(join(dir, 'bug.patch'), '--- a/a.js\n+++ b/a.js\n@@ -1,2 +1,3 @@\n one\n+debugger\n two\n')
    run('git', 'init', '-q')
    run('git', 'config', 'core.autocrlf', 'false')
    run('git', 'add', '-A')
    run('git', '-c', 'user.name=a', '-c', 'user.email=a@b.c', 'commit', '-qm', 'x')
    const good = tool('node fast.js', '--plant', 'bug.patch')
    expect(good.text).toContain('It catches the planted mistake')
    expect(good.code).toBe(0)
    expect(tool('node blind.js', '--plant', 'bug.patch').text).toContain('No: it misses 1 of 1')
    expect(readFileSync(join(dir, 'a.js'), 'utf8')).toBe('one\ntwo\n')
    expect(tool('node nothing.js').text).toContain('the after command fails on the code as it is')
    if (process.platform !== 'win32') {
      // Stopped while the mistake is in: it is taken out first.
      writeFileSync(join(dir, 'stop.js'), `${look.replace('process.exit(1)', "{ process.kill(process.ppid, 'SIGTERM'); process.exit(1) }")}`)
      tool('exec node stop.js', '--plant', 'bug.patch')
      expect(readFileSync(join(dir, 'a.js'), 'utf8')).toBe('one\ntwo\n')
    }
    writeFileSync(join(dir, 'a.js'), 'mine\n')
    expect(tool('node fast.js', '--plant', 'bug.patch').code).toBe(2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
