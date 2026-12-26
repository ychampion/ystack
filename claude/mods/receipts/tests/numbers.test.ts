import { expect, test } from 'claude-code/testing'

import { Seen, claims, unsourced } from '../hooks/numbers.ts'

const seen = (...outputs: [text: string, command?: string][]): Seen => {
  const s = new Seen()
  for (const [text, command] of outputs) s.add(text, command)
  return s
}
const raws = (message: string, s = new Seen()): string[] => unsourced(message, s).map(c => c.raw)

test('what counts as a measured number', async () => {
  const cases: [string, string[]][] = [
    ['Startup went from 420 ms to 40 ms.', ['420 ms', '40 ms']],
    ['The parser is 3x faster now and coverage is 83%.', ['3x', '83%']],
    ['Averaged over 20 runs.', ['20 runs']],
    ['The timeout is set to 30 s.', []],
    ['It should take about 40 ms.', []],
    ['Upgraded to 5.6.1 on 2026-12-04, see #412 and line 88.', []],
    ['It costs $40 a month.', []],
    ['Ran `bench --time 40ms`.', []],
    ['```\n40 ms\n```', []],
    ['Added 12 tests in 3 files.', []],
    ['An estimate: 40 ms.', []],
  ]
  for (const [text, want] of cases) expect([text, claims(text).map(c => c.raw)]).toEqual([text, want])
})

test('a made-up number is found', async () => {
  const s = seen(['added 14 packages in 2s'], ['3 pass\n0 fail\nRan 3 tests across 1 file. [51.00ms]'])
  expect(raws('Lookups now take 0.8 ms, down from 41 ms: 50x faster over 200 runs.', s)).toEqual(['0.8 ms', '41 ms', '50x', '200 runs'])
})

test('rounding, units and arithmetic are fine', async () => {
  const s = seen(['before: mean 412.7 ms\nafter: mean 38.6 ms'], ['17 passed, 3 failed'], ['{"p95":0.0931,"bytes":48213004}'], ['/dev/sda1  97G  78G  19G  81% /'])
  for (const m of ['It took 413 ms and now takes 39 ms.', 'From 0.41 s to 0.04 s, 10.7x faster (412.7 ms to 38.6 ms).', 'That is 91% less: 412.7 ms down to 38.6 ms.', '85% of them pass.', 'The file is 48.2 MB.', 'There are 19 GB free.', 'Saved 374 ms (412.7 ms to 38.6 ms).'])
    expect([m, raws(m, s)]).toEqual([m, []])
})

test('a bare number elsewhere is no source', async () => {
  const s = new Seen()
  s.add('  40→const port = 8040\n  41→const retries = 41', '', true)
  expect(raws('Lookups take 41 ms.', s)).toEqual(['41 ms'])
})

test('what stood beside a bare number lasts one turn, a unit lasts', async () => {
  const s = seen(['latency 41\nsize 12.5 MB'])
  expect(raws('Lookups take 41 ms and use 12.5 MB.', s)).toEqual([])
  s.newTurn()
  expect(raws('Lookups take 41 ms and use 12.5 MB.', s)).toEqual(['41 ms'])
})
