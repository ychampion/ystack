#!/usr/bin/env node
// Lists packs, checks them, and brings a pack's pictures and clips. No dependencies.
//   node packs.mjs                 one line per pack: ystack's, yours (~/.ystack/packs) and this repo's (.ystack/packs)
//   node packs.mjs <name>          the PACK.md files with that name
//   node packs.mjs media <name>    where its stills and clips are; fetches them once if this copy came without
//   node packs.mjs check [folder]  what is missing or out of place in a pack, yours or ours
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { indexLine, parse } from './lib.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const SHIPPED = path.resolve(HERE, '..', 'packs')
const RAW = 'https://raw.githubusercontent.com/ychampion/ystack/main/'
const DAY = 86_400_000

/** The nearest folder from `cwd` up that holds `.ystack/packs`, stopping at the repo's root and short of the home folder. */
function repoPacks(cwd, home) {
  for (let d = path.resolve(cwd); d !== path.resolve(home); d = path.dirname(d)) {
    const at = path.join(d, '.ystack', 'packs')
    if (fs.existsSync(at)) return at
    if (fs.existsSync(path.join(d, '.git')) || path.dirname(d) === d) return undefined
  }
  return undefined
}

/** Every pack within reach, ystack's first. */
export function find({ shipped = SHIPPED, home = os.homedir(), cwd = process.cwd() } = {}) {
  const places = [[shipped, ''], [path.join(home, '.ystack', 'packs'), 'yours'], [repoPacks(cwd, home), 'from this repo']]
  return places.flatMap(([dir, where]) => {
    if (!dir || !fs.existsSync(dir)) return []
    return fs.readdirSync(dir).sort().flatMap(n => {
      const file = path.join(dir, n, 'PACK.md')
      try {
        const p = parse(fs.readFileSync(file, 'utf8'), file, where)
        return p ? [p] : []
      } catch {
        return []
      }
    })
  })
}

const files = (dir, base = dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')]))

/** What keeps a folder from being a good pack. Errors would mislead an agent; warnings are worth a look. */
export function check(dir, now = Date.now()) {
  const errors = []
  const warnings = []
  const front = path.join(dir, 'PACK.md')
  if (!fs.existsSync(front)) return { errors: ['no PACK.md'], warnings }
  const text = fs.readFileSync(front, 'utf8')
  const p = parse(text, front)
  if (!p) return { errors: ['PACK.md needs front matter with name (small letters, digits, hyphens), problem and use'], warnings }
  if (p.name !== path.basename(path.resolve(dir))) errors.push(`the folder is ${path.basename(path.resolve(dir))} but the name is ${p.name}`)
  if (!p.not) errors.push('no `not:` line: say when to leave this pack closed')
  if (!/^\d{4}-\d\d-\d\d$/.test(p.checked) || Number.isNaN(Date.parse(p.checked))) errors.push('no `checked:` date (YYYY-MM-DD)')
  else if (now - Date.parse(p.checked) > 180 * DAY) warnings.push(`last checked ${p.checked}: open the links and try the code again`)
  if (text.length > 6000) warnings.push(`PACK.md is ${text.length} characters, and every opening pays for it: move detail into a file it points to`)
  const have = files(dir)
  for (const f of have.filter(f => f.endsWith('.md'))) {
    const body = fs.readFileSync(path.join(dir, f), 'utf8').replace(/```[\s\S]*?```/g, '')
    for (const [, to] of body.matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)[^)]*\)/g)) {
      if (!fs.existsSync(path.join(dir, path.dirname(f), to))) errors.push(`${f} points to ${to}, which isn't there`)
    }
  }
  // Each thing in a pack has a source and a licence somebody can look up.
  const sources = have.includes('SOURCES.md') ? fs.readFileSync(path.join(dir, 'SOURCES.md'), 'utf8') : ''
  if (!sources) errors.push('no SOURCES.md: say where each item comes from and its licence')
  else for (const f of have) if (!['PACK.md', 'SOURCES.md'].includes(f) && !sources.includes(`\`${f}\``) && !covered(sources, f)) errors.push(`SOURCES.md says nothing about ${f}`)
  const big = have.filter(f => fs.statSync(path.join(dir, f)).size > 200_000)
  if (big.length > 0) warnings.push(`over 200 KB, and every install carries it: ${big.join(', ')}`)
  return { errors, warnings }
}
// `examples/` in SOURCES.md stands for everything in that folder.
const covered = (sources, f) => f.split('/').slice(0, -1).some((_, i, all) => sources.includes(`\`${all.slice(0, i + 1).join('/')}/\``))

const sha = body => createHash('sha256').update(body).digest('hex')

/** Paths of a pack's pictures and clips: from this checkout, or fetched once into ~/.ystack/packs-media, or the reason. */
export async function media(pack, { home = os.homedir(), get = fetch, root = path.resolve(fs.realpathSync(HERE), '..', '..', '..') } = {}) {
  const dir = path.dirname(pack.file)
  const list = path.join(dir, 'media.json')
  if (!fs.existsSync(list)) return []
  const { from, files: want } = JSON.parse(fs.readFileSync(list, 'utf8'))
  return Promise.all(Object.entries(want).map(async ([name, { sha256, shows }]) => {
    if (!/^[\w-]+\.(?:webp|png|jpg|mp4|gif)$/.test(name)) return { name, shows, error: 'not a picture or clip name' }
    const ours = path.join(root, from, name)
    if (fs.existsSync(ours)) return { name, shows, file: ours }
    const kept = path.join(home, '.ystack', 'packs-media', pack.name, `${sha256.slice(0, 12)}-${name}`)
    if (fs.existsSync(kept) && sha(fs.readFileSync(kept)) === sha256) return { name, shows, file: kept }
    try {
      const r = await get(`${RAW}${from}/${name}`, { signal: AbortSignal.timeout(30_000) })
      if (!r.ok) return { name, shows, error: `GitHub answered ${r.status}` }
      const body = Buffer.from(await r.arrayBuffer())
      if (sha(body) !== sha256) return { name, shows, error: "the file on GitHub isn't the one this pack names; update ystack" }
      fs.mkdirSync(path.dirname(kept), { recursive: true })
      fs.writeFileSync(kept, body)
      return { name, shows, file: kept }
    } catch (e) {
      return { name, shows, error: e?.cause?.code ?? e?.message ?? String(e) }
    }
  }))
}

async function main([what, arg]) {
  const all = find()
  if (what === undefined) return console.log(all.map(indexLine).join('\n'))
  if (what === 'check') {
    const dirs = arg ? [arg] : all.map(p => path.dirname(p.file))
    let bad = 0
    for (const d of dirs) {
      const { errors, warnings } = check(d)
      bad += errors.length
      console.log([`${d}: ${errors.length === 0 ? 'ok' : `${errors.length} to fix`}`, ...errors.map(e => `  fix: ${e}`), ...warnings.map(w => `  look: ${w}`)].join('\n'))
    }
    process.exitCode = bad > 0 ? 1 : 0
    return undefined
  }
  const name = what === 'media' ? arg : what
  const mine = all.filter(p => p.name === name || p.also.includes(name))
  if (mine.length === 0) {
    console.error(`No pack called ${name ?? '(none named)'}. There are:\n${all.map(indexLine).join('\n')}`)
    process.exitCode = 1
    return undefined
  }
  if (what !== 'media') return console.log(mine.map(indexLine).join('\n'))
  // Only ystack's own packs name files on ystack's GitHub.
  for (const m of await media(mine.find(p => p.where === '') ?? mine[0])) console.log(`${m.file ?? `not here (${m.error})`}  ${m.shows}`)
  return undefined
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) await main(process.argv.slice(2))
