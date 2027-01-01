import { expect, test } from 'bun:test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { SLOW, pick } from '../ops/quick.mjs'

const dir = import.meta.dir
const all = readdirSync(dir).filter(f => f.endsWith('.test.ts')).sort()
const slow = (...changed: string[]) => pick(changed, all, t => readFileSync(join(dir, t), 'utf8')).filter(t => SLOW.includes(t.replace('.test.ts', '')))

test('the quick tests always run, and a slow one only for what it is about', () => {
  for (const s of SLOW) expect(existsSync(join(dir, `${s}.test.ts`))).toBe(true)
  expect(pick(['README.md'], all, () => '')).toHaveLength(all.length - SLOW.length)
  expect(slow('README.md', 'skills/tdd/SKILL.md')).toEqual([])
  expect(slow('skills/perf-loop/SKILL.md')).toEqual(['compare.test.ts'])
  expect(slow('skills/land/scripts/land.mjs')).toContain('land.test.ts')
  expect(slow('ops/cross-audit/audit.mjs')).toContain('cross-audit.test.ts')
  expect(slow('skills/ystack-improve/SKILL.md')).toContain('improve.test.ts')
  expect(slow('tests/undo.test.ts')).toEqual(['undo.test.ts'])
  expect(slow('tests/improve/make-logs.mjs', 'tests/launch-security/dns-server.mjs')).toEqual(['improve.test.ts', 'launch-security.test.ts'])
})
