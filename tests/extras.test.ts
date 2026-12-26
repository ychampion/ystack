import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { DOC, TARGET, doc, rows, source } from '../ops/extras-catalogue'

const root = join(import.meta.dir, '..')

test('the list in ystack-setup matches claude/extras', () => {
  expect(readFileSync(TARGET, 'utf8').replace(/\r\n/g, '\n')).toBe(source())
  expect(readFileSync(DOC, 'utf8').replace(/\r\n/g, '\n')).toBe(doc())
})

test('every extra is a real option that is off by default', () => {
  const ids = rows().map(r => r.id)
  expect(new Set(ids).size).toBe(ids.length)
  for (const r of rows()) {
    const mod = JSON.parse(readFileSync(join(root, 'claude/mods', r.mod, '.claude-plugin/plugin.json'), 'utf8')) as { userConfig?: Record<string, { default?: unknown }> }
    const option = mod.userConfig?.[r.option ?? '']
    expect([r.id, option !== undefined]).toEqual([r.id, true])
    expect([r.id, option?.default === r.value]).toEqual([r.id, false])
    expect([r.id, ['tested', 'experimental'].includes(r.status), r.line.length <= 130]).toEqual([r.id, true, true])
  }
})
