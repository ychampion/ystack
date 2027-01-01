#!/usr/bin/env node
// Deals test files to machines by how long each took last time, longest first, each to the machine with least to do.
// No dependencies. A file with no time yet counts as the median one.
//   node split.mjs <machine, from 1>/<machines> [--times test-times.json] -- <test files...>    prints this machine's files
//   node split.mjs learn <junit.xml...> [--times test-times.json]                               writes the times
// test-times.json is { "path/to/a.test.ts": seconds }. Refresh it on the main branch, not in pull requests.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

export function deal(files, times, machines) {
  const known = files.map(f => times[f]).filter(Number.isFinite).sort((a, b) => a - b)
  const guess = known.length > 0 ? known[Math.floor(known.length / 2)] : 1
  const jobs = [...new Set(files)].map(f => ({ f, t: Number.isFinite(times[f]) ? times[f] : guess })).sort((a, b) => b.t - a.t || (a.f < b.f ? -1 : 1))
  const bins = Array.from({ length: machines }, () => ({ t: 0, files: [] }))
  for (const { f, t } of jobs) {
    const b = bins.reduce((least, x) => (x.t < least.t ? x : least))
    b.t += t
    b.files.push(f)
  }
  return bins
}

/** Seconds per file, added up over the test cases in JUnit reports. Bun names the file in `file`, Vitest in `classname`. */
export function learn(xml) {
  const times = {}
  for (const [, tag] of xml.matchAll(/<testcase\b([^>]*)>/g)) {
    const file = /\bfile="([^"]+)"/.exec(tag)?.[1] ?? /\bclassname="([^"]+\.[cm]?[jt]sx?)"/.exec(tag)?.[1]
    const t = Number(/\btime="([\d.]+)"/.exec(tag)?.[1])
    if (file && Number.isFinite(t)) times[file] = (times[file] ?? 0) + t
  }
  return times
}

function main(args) {
  const i = args.indexOf('--times')
  const at = i >= 0 ? args.splice(i, 2)[1] : 'test-times.json'
  const old = fs.existsSync(at) ? JSON.parse(fs.readFileSync(at, 'utf8')) : {}
  if (args[0] === 'learn') {
    const seen = args.slice(1).map(f => learn(fs.readFileSync(f, 'utf8')))
    const times = Object.assign({}, old, ...seen)
    if (seen.every(s => Object.keys(s).length === 0)) throw new Error("those reports don't say which file each test is in")
    fs.writeFileSync(at, `${JSON.stringify(Object.fromEntries(Object.entries(times).filter(([f]) => fs.existsSync(f)).sort()), null, 1)}\n`)
    return
  }
  const [n, of] = (args[0] ?? '').split('/').map(Number)
  const files = args.slice(args.indexOf('--') + 1)
  if (!(n >= 1 && n <= of) || !args.includes('--') || files.length === 0) throw new Error('usage: node split.mjs <n>/<machines> [--times file] -- <test files...>   (no files is an error, so an empty list never passes as green)')
  const bins = deal(files, old, of)
  console.error(`machine ${n} of ${of}: ${bins[n - 1].files.length} of ${files.length} files, about ${Math.round(bins[n - 1].t)}s (longest machine ${Math.round(Math.max(...bins.map(b => b.t)))}s)`)
  process.stdout.write(bins[n - 1].files.join('\n') + (bins[n - 1].files.length > 0 ? '\n' : ''))
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main(process.argv.slice(2))
  } catch (e) {
    console.error(e.message)
    process.exit(2)
  }
}
