import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { check, read, testsFor } from '../skills/repo-map/scripts/feature-map.mjs'

const MAP = `# Features

Covers: \`src/**\`
Except: \`src/types.ts\`

| Feature | Code | Tests |
| --- | --- | --- |
| Sign in | \`src/auth\`, \`src/session.ts\` | \`tests/auth.test.ts\` |
| Export | \`src/export/*.ts\` | none: a person looks at the file |
`
const FILES = ['src/auth/a.ts', 'src/session.ts', 'src/export/csv.ts', 'src/types.ts', 'tests/auth.test.ts', 'README.md']

test('a map that fits passes', () => {
  expect(read(MAP).rows.map(r => r.name)).toEqual(['Sign in', 'Export'])
  expect(check(read(MAP), FILES)).toEqual([])
})
test('each way to go stale is caught, and names the row or the file', () => {
  const without = (f: string) => FILES.filter(x => x !== f)
  expect(check(read(MAP), [...FILES, 'src/pay.ts'])).toEqual(['src/pay.ts belongs to no feature. Add it to the row it serves, or give it one.'])
  expect(check(read(MAP), without('src/session.ts'))[0]).toContain('line 8, Sign in: `src/session.ts` is gone')
  expect(check(read(MAP), without('tests/auth.test.ts'))[0]).toContain('`tests/auth.test.ts` is gone')
  expect(check(read(MAP.replace('none: a person looks at the file', '')), FILES)[0]).toContain('Export: names no test')
  expect(check(read('# Features\n'), FILES)).toHaveLength(2)
  expect(check(read(MAP.replace('`src/**`', '`src/**/*.{ts,tsx}`')), FILES)[0]).toContain('matches no file')
  expect(check(read(MAP.replace('a person looks at the file', '手で確認する')), FILES)).toEqual([])
})
test('the tests for a change are those of its features, once each', () => {
  expect(testsFor(read(MAP), ['src/auth/a.ts', 'src/session.ts'])).toEqual(['tests/auth.test.ts'])
  expect(testsFor(read(MAP), ['src/export/csv.ts', 'README.md'])).toEqual([])
})
test('in a real repository: a new file counts before it is committed, a moved one is reported', () => {
  const dir = mkdtempSync(join(tmpdir(), 'feature-map-'))
  try {
    const run = (...cmd: string[]) => {
      const r = Bun.spawnSync(cmd, { cwd: dir })
      return { code: r.exitCode, text: r.stdout.toString() + r.stderr.toString() }
    }
    const tool = (...args: string[]) => run(Bun.which('node') ?? 'node', join(import.meta.dir, '../skills/repo-map/scripts/feature-map.mjs'), ...args)
    for (const d of ['docs', 'src/auth', 'src/export', 'tests']) mkdirSync(join(dir, d), { recursive: true })
    for (const f of FILES) writeFileSync(join(dir, f), '')
    run('git', 'init', '-q')
    run('git', 'add', '-A')
    expect(tool('check').code).toBe(2)
    writeFileSync(join(dir, 'docs/features.md'), MAP)
    expect(tool('check')).toEqual({ code: 0, text: 'docs/features.md fits the code: 2 features.\n' })
    renameSync(join(dir, 'src/session.ts'), join(dir, 'src/sessions.ts'))
    const r = tool('check')
    expect(r.code).toBe(1)
    expect(r.text).toContain('`src/session.ts` is gone')
    expect(r.text).toContain('src/sessions.ts belongs to no feature')
    expect(r.text).toContain('correct the map in the same commit')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
