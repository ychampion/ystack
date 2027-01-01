#!/usr/bin/env node
// The quick check for a small change to ystack: the tests that are done in a moment, and the slow ones that name a folder
// or file the change touches. `land` gives the changed paths, one a line, in the file LAND_FILES.
//
//   LAND_FILES=changed.txt node ops/quick.mjs     (or: node ops/quick.mjs path [path ...])
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
/** Tests that take seconds or more. A new one that isn't listed runs every time, which is slow but never wrong. */
export const SLOW = ['compare', 'cross-audit', 'improve', 'land', 'launch-security', 'test-guard', 'undo', 'usage-report']

/** `read` gives the text of a test. Paths in tests are written whole or as parts: 'skills/land', 'skills', 'land'. */
export function pick(changed, tests, read) {
  const names = [...new Set(changed.flatMap(p => {
    const parts = p.split('/')
    return parts[0] === 'skills' || parts[0] === 'ops' ? [parts.slice(0, 2)] : parts[0] === 'claude' ? [parts.slice(0, 3)] : []
  }).map(parts => parts.join('/')))]
  return tests.filter(t => {
    const name = t.replace(/\.test\.ts$/, '')
    if (!SLOW.includes(name) || changed.some(p => p === `tests/${t}` || p.startsWith(`tests/${name}/`))) return true // its helpers are in tests/<name>/
    const text = read(t)
    return names.some(n => text.includes(n) || text.includes(n.split('/').map(s => `'${s}'`).join(', ')))
  })
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const changed = process.env.LAND_FILES ? readFileSync(process.env.LAND_FILES, 'utf8').split(/\r?\n/).filter(Boolean) : process.argv.slice(2)
  const all = readdirSync(join(ROOT, 'tests')).filter(f => f.endsWith('.test.ts')).sort()
  const files = pick(changed, all, t => readFileSync(join(ROOT, 'tests', t), 'utf8')).map(t => `./tests/${t}`)
  const r = spawnSync('bun', ['test', ...files], { cwd: ROOT, stdio: 'inherit' })
  if (r.error) console.error(`bun did not start: ${r.error.message}`)
  process.exitCode = r.status ?? 1
}
