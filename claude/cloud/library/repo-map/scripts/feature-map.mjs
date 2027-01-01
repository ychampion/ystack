#!/usr/bin/env node
// Keeps docs/features.md true: which files make up each feature, and which tests cover it.
//
//   feature-map.mjs check [map]            fails when the map no longer fits the code, and says which row to change
//   feature-map.mjs tests [map] < paths    the tests of the features that these changed files belong to, one a line
//
// The map is a page people read, with one table (| Feature | Code | Tests |) and a line "Covers: `src/**`". Paths stand in
// backticks. Needs git and node; nothing to install.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ticks = s => [...s.matchAll(/`([^`]+)`/g)].map(m => m[1])

/** `src/**`, `*.sql`, `src/auth`: a folder's name covers what is in it. */
export function matches(glob, path) {
  const re = glob.replace(/^\.?\//, '').replace(/\/$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?|\*|\?/g, m => (m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : m === '*' ? '[^/]*' : '[^/]'))
  return new RegExp(`^${glob.includes('/') ? '' : '(?:.*/)?'}${re}(?:/.*)?$`).test(path)
}

export function read(text) {
  const lines = text.split(/\r?\n/)
  const line = name => ticks(lines.find(l => l.startsWith(`${name}:`)) ?? '')
  const rows = lines
    .map((l, i) => ({ at: i + 1, cells: l.trim().startsWith('|') ? l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()) : [] }))
    .filter(r => r.cells.length >= 3 && !/^:?-+:?$/.test(r.cells[0]) && r.cells[0].toLowerCase() !== 'feature')
    .map(({ at, cells }) => ({ at, name: cells[0], code: ticks(cells[1]), tests: ticks(cells[2]), none: /^none\b[\s:,.-]*(.+)/i.exec(cells[2])?.[1] }))
  return { covers: line('Covers'), except: line('Except'), rows }
}

/** What no longer fits, each with what to do about it. */
export function check(map, files) {
  const has = globs => files.some(f => globs.some(g => matches(g, f)))
  const out = []
  if (map.covers.length === 0) out.push('No line "Covers: `src/**`": say which files have to belong to a feature.')
  for (const g of map.covers) if (!has([g])) out.push(`Covers: \`${g}\` matches no file, so nothing is checked for it. Write one pattern for each kind of file; { } isn't read.`)
  if (map.rows.length === 0) out.push('No row | Feature | Code | Tests | found.')
  for (const r of map.rows) {
    const where = `line ${r.at}, ${r.name}`
    if (r.code.length === 0) out.push(`${where}: names no code.`)
    for (const g of [...r.code, ...r.tests]) if (!has([g])) out.push(`${where}: \`${g}\` is gone. Put its new path, or take it out.`)
    if (r.tests.length === 0 && !r.none) out.push(`${where}: names no test. Add one, or write "none: <why>".`)
  }
  const all = map.rows.flatMap(r => [...r.code, ...r.tests])
  const lost = files.filter(f => map.covers.some(g => matches(g, f)) && ![...map.except, ...all].some(g => matches(g, f)))
  for (const f of lost.slice(0, 20)) out.push(`${f} belongs to no feature. Add it to the row it serves, or give it one.`)
  if (lost.length > 20) out.push(`... and ${lost.length - 20} more files.`)
  return out
}

export const testsFor = (map, changed) => [...new Set(map.rows.filter(r => changed.some(f => [...r.code, ...r.tests].some(g => matches(g, f)))).flatMap(r => r.tests))]

function main([what, file = 'docs/features.md']) {
  if (!['check', 'tests'].includes(what)) return [2, 'feature-map.mjs check [map] | feature-map.mjs tests [map] < changed-paths']
  if (!existsSync(file)) return [2, `There is no ${file}. The repo-map skill writes one.`]
  const map = read(readFileSync(file, 'utf8'))
  if (what === 'tests') return [0, testsFor(map, readFileSync(0, 'utf8').split(/\r?\n/).filter(Boolean)).join('\n')]
  // New files count before they are committed, deleted ones no longer.
  const list = (...args) => execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files', '-z', ...args], { maxBuffer: 1e9 }).toString().split('\0').filter(Boolean)
  const gone = new Set(list('--deleted'))
  const bad = check(map, [...new Set(list('--cached', '--others', '--exclude-standard'))].filter(f => !gone.has(f)))
  return bad.length === 0 ? [0, `${file} fits the code: ${map.rows.length} features.`] : [1, `${file} no longer fits the code:\n${bad.map(b => `- ${b}`).join('\n')}\nThis is about the map, not your change: correct the map in the same commit and go on.`]
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [code, text] = main(process.argv.slice(2))
  if (text) (code === 0 ? console.log : console.error)(text)
  process.exitCode = code
}
