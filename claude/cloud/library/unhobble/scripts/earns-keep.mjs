#!/usr/bin/env node
// Which skills, plugins and hooks still earn their place on this model? Reads the aggregate-result.json
// files that `claude plugin eval <dir> --ablation with-without --runs 3` writes, and says so per item.
//
//   node earns-keep.mjs <folder or aggregate-result.json>... [--json]
//
// A case counts as a difference only when every run on one side beats every run on the other. With three
// runs a side that happens by luck about 1 time in 20, and with fewer it proves nothing.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const MIN_RUNS = 3

const mean = xs => (xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

/** One case's two arms, failed runs left out. */
export function readCase(c) {
  const clean = arm => (c.arms?.[arm] ?? []).filter(r => !r.error)
  const w = clean('with')
  const o = clean('without')
  const s = w.map(r => r.score)
  const t = o.map(r => r.score)
  const isEnough = s.length >= MIN_RUNS && t.length >= MIN_RUNS
  const gap = mean(s) - mean(t)
  const result = !isEnough ? 'few' : Math.min(...s) > Math.max(...t) ? 'better' : Math.max(...s) < Math.min(...t) ? 'worse' : Math.abs(gap) >= 0.05 ? 'unclear' : 'same'
  const costs = [mean(w.map(r => r.costUsd)), mean(o.map(r => r.costUsd))]
  return { name: c.name, result, with: mean(s), without: mean(t), runs: [s.length, t.length], cost: costs }
}

/** What the cases of one item on one model add up to. */
export function verdict(cases) {
  const has = r => cases.some(c => c.result === r)
  if (has('worse')) return has('better') ? 'mixed: read the cases' : 'hurts: fix or drop it'
  if (has('better')) return 'earns its place'
  if (has('unclear')) return 'unclear: more runs'
  if (has('few')) return 'too few clean runs'
  return 'no difference: try a harder case, or drop it'
}

/** Rows, one per item, version and model, from parsed result files. The same case seen twice is pooled. */
export function rows(results) {
  const items = new Map()
  for (const r of results) {
    if (r.suite?.ablation !== 'with-without') continue
    const p = r.suite.plugins?.[0] ?? {}
    const model = r.suite.modelOverride ?? 'default model'
    const key = [p.name, p.version, model].join(' ')
    const item = items.get(key) ?? { name: p.name ?? '?', version: p.version ?? '', model, cases: new Map() }
    for (const c of r.cases ?? []) {
      const seen = item.cases.get(c.name) ?? { name: c.name, arms: { with: [], without: [] } }
      for (const arm of ['with', 'without']) seen.arms[arm].push(...(c.arms?.[arm] ?? []))
      item.cases.set(c.name, seen)
    }
    items.set(key, item)
  }
  return [...items.values()]
    .map(i => {
      const cases = [...i.cases.values()].map(readCase)
      const sum = k => cases.reduce((a, c) => a + c.cost[k], 0)
      return { ...i, cases, with: mean(cases.map(c => c.with)), without: mean(cases.map(c => c.without)), costChange: sum(1) > 0 ? sum(0) / sum(1) - 1 : undefined, verdict: verdict(cases) }
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.model.localeCompare(b.model) || a.version.localeCompare(b.version))
}

function find(path) {
  if (statSync(path).isFile()) return [path]
  return readdirSync(path, { withFileTypes: true }).flatMap(d =>
    d.isDirectory() && d.name !== 'node_modules' ? find(join(path, d.name)) : d.name === 'aggregate-result.json' ? [join(path, d.name)] : [],
  )
}

const pct = x => (x === undefined ? 'n/a' : `${x >= 0 ? '+' : ''}${Math.round(x * 100)}%`)

export function table(list) {
  const head = ['item', 'model', 'with', 'without', 'cost', 'verdict']
  const body = list.map(r => [`${r.name} ${r.version}`, r.model, r.with.toFixed(2), r.without.toFixed(2), pct(r.costChange), r.verdict])
  const wide = head.map((h, i) => Math.max(h.length, ...body.map(b => b[i].length)))
  const line = cells => cells.map((c, i) => c.padEnd(wide[i])).join('  ').trimEnd()
  const odd = list.flatMap(r => r.cases.filter(c => c.result !== 'same').map(c => `  ${r.name} / ${c.name}: ${c.result}, ${c.with.toFixed(2)} with (${c.runs[0]} runs), ${c.without.toFixed(2)} without (${c.runs[1]})`))
  return [line(head), line(wide.map(n => '-'.repeat(n))), ...body.map(line), ...(odd.length > 0 ? ['', 'Cases that differ or need more runs:', ...odd] : [])].join('\n')
}

if (import.meta.main ?? process.argv[1]?.endsWith('earns-keep.mjs')) {
  const args = process.argv.slice(2)
  const paths = args.filter(a => a !== '--json')
  if (paths.length === 0) {
    console.error('usage: node earns-keep.mjs <folder or aggregate-result.json>... [--json]')
    process.exit(2)
  }
  const list = rows(paths.flatMap(find).map(f => JSON.parse(readFileSync(f, 'utf8'))))
  if (list.length === 0) console.error('no with-without results found there')
  else console.log(args.includes('--json') ? JSON.stringify(list, null, 2) : table(list))
}
