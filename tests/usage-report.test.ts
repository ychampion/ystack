import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readRate } from '../claude/mods/ystack-stats/hooks/prices'

const script = join(import.meta.dir, '..', 'claude', 'tools', 'usage-report.py')
const python = ['python3', 'python'].find(p => spawnSync(p, ['--version']).status === 0)

/** The total the report prints, in millions, for one call that reads `read` cached tokens. */
function total(model: string, read: number): number {
  const home = mkdtempSync(join(tmpdir(), 'ystack-usage-'))
  try {
    const dir = join(home, '.claude', 'projects', 'p')
    mkdirSync(dir, { recursive: true })
    const row = { timestamp: new Date().toISOString(), message: { id: 'm1', model, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: read } } }
    writeFileSync(join(dir, 'session1.jsonl'), `${JSON.stringify(row)}\n`)
    const r = spawnSync(python!, [script], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } })
    expect(r.stderr).toBe('')
    return Number(/main session +1 calls +([\d.]+)M/.exec(r.stdout)?.[1])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

test.skipIf(!python)('usage-report.py prices cached reads as ystack-stats does', () => {
  for (const model of ['claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-4-8', 'claude-opus-5', 'claude-sonnet-5-6', 'claude-sonnet-5', 'claude-haiku-5-5', 'claude-fable-5-2', 'claude-fable-5', 'something-else'])
    expect([model, total(model, 100_000_000)]).toEqual([model, 100 * readRate(model)])
})
