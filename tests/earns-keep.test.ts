import { expect, test } from 'bun:test'
import { readCase, rows, table, verdict } from '../skills/unhobble/scripts/earns-keep.mjs'

const run = (score: number, costUsd = 1, error: string | null = null) => ({ score, costUsd, error })
const kase = (name: string, w: number[], o: number[], cost = [1, 1]) => ({
  name,
  arms: { with: w.map(s => run(s, cost[0])), without: o.map(s => run(s, cost[1])) },
})
const file = (cases: unknown[], model = 'model-b', version = '1.0.0') => ({
  suite: { ablation: 'with-without', modelOverride: model, plugins: [{ name: 'guard', version }] },
  cases,
})

test('a difference needs every run on one side to beat every run on the other', () => {
  expect(readCase(kase('a', [1, 1, 1], [0.5, 0, 0.5])).result).toBe('better')
  expect(readCase(kase('a', [1, 1, 0.5], [0.5, 0, 0.5])).result).toBe('unclear')
  expect(readCase(kase('a', [0, 0, 0], [1, 1, 1])).result).toBe('worse')
  expect(readCase(kase('a', [1, 1, 1], [1, 1, 1])).result).toBe('same')
  expect(readCase(kase('a', [1, 1], [0, 0])).result).toBe('few')
})

test('runs that crashed are not scores of zero', () => {
  const c = kase('a', [1, 1, 1], [1, 1, 1])
  c.arms.without.push(run(0, 0, 'exit 1: sandbox unavailable'))
  expect(readCase(c)).toMatchObject({ result: 'same', runs: [3, 3], without: 1 })
})

test('the verdict takes the worst news first', () => {
  const v = (...results: string[]) => verdict(results.map(result => ({ result })))
  expect(v('same', 'better')).toBe('earns its place')
  expect(v('better', 'worse')).toStartWith('mixed')
  expect(v('same', 'worse')).toStartWith('hurts')
  expect(v('same', 'few')).toBe('too few clean runs')
  expect(v('same', 'same')).toStartWith('no difference')
})

test('one row per item, version and model; the same case from two files is pooled', () => {
  const list = rows([
    file([kase('a', [1, 1], [0, 0], [2, 1])]),
    file([kase('a', [1], [0], [2, 1])]),
    file([kase('a', [1, 1, 1], [1, 1, 1])], 'model-c'),
    { suite: { ablation: 'none', plugins: [{ name: 'other' }] }, cases: [] },
  ])
  expect(list.map(r => [r.model, r.verdict, r.costChange])).toEqual([
    ['model-b', 'earns its place', 1],
    ['model-c', 'no difference: try a harder case, or drop it', 0],
  ])
  expect(table(list)).toContain('+100%')
})
