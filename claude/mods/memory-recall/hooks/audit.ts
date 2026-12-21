// /memory-audit: what is wrong with a memory folder, as a report. Nothing here writes.

import { tokenize } from './index.ts'

export type NoteFile = { file: string; text: string }

export type Audit = {
  brokenLinks: { file: string; link: string }[]
  indexMissing: { line: number; target: string }[]
  notIndexed: string[]
  duplicates: { a: string; b: string; why: string }[]
  stalePaths: { file: string; path: string }[]
}

const front = (text: string) => text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? ''
const field = (text: string, key: string) => {
  const fm = front(text)
  const block = fm.match(new RegExp(`^${key}:\\s*[|>][-+]?\\s*\\r?\\n((?:[ \\t]+.*(?:\\r?\\n|$))+)`, 'm'))?.[1]
  if (block) return block.replace(/\s*\r?\n\s*/g, ' ').trim()
  return fm.match(new RegExp(`^${key}:\\s*"?(.+?)"?\\s*$`, 'm'))?.[1]?.trim() ?? ''
}
const stem = (file: string) => file.replace(/^.*[\\/]/, '').replace(/\.md$/i, '')
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

/** Absolute paths a note names: drive paths, ~/ paths and common Unix roots. Placeholders and URLs are skipped. */
export function namedPaths(text: string): string[] {
  const found = new Set<string>()
  const re = /(?<![\w./:-])(?:[A-Za-z]:[\\/]|~[\\/]|\/(?:home|Users|root|opt|srv|etc|var|usr|mnt)\/)[^\s`'"()[\]<>{},;|*?$]+/g
  for (const m of text.matchAll(re)) {
    if (/[<{*$?]/.test(text[m.index + m[0].length] ?? '')) continue // a placeholder such as C:/Users/<name>/
    const p = m[0].replace(/[.:]+$/, '')
    if (p.length > 4) found.add(p)
  }
  return [...found]
}

/** Every `[[link]]` that names no note (by its name field or its file name). */
function brokenLinks(notes: NoteFile[]) {
  const known = new Set<string>()
  for (const n of notes) {
    known.add(norm(stem(n.file)))
    const name = field(n.text, 'name')
    if (name) known.add(norm(name))
  }
  const out: Audit['brokenLinks'] = []
  for (const n of notes) {
    const seen = new Set<string>()
    for (const m of n.text.matchAll(/\[\[([^\]|#\n]+)(?:[|#][^\]\n]*)?\]\]/g)) {
      const link = m[1]!.trim()
      if (!seen.has(link) && !known.has(norm(link))) out.push({ file: n.file, link })
      seen.add(link)
    }
  }
  return out
}

/** The index's link targets: `[title](file.md)` on each line. */
function indexTargets(index: string) {
  const out: { line: number; target: string }[] = []
  index.split(/\r?\n/).forEach((l, i) => {
    for (const m of l.matchAll(/\]\(([^)\s]+\.md)\)/gi)) {
      const target = m[1]!
      if (!/^[a-z]+:\/\//i.test(target)) out.push({ line: i + 1, target })
    }
  })
  return out
}

function similarity(a: string, b: string) {
  const x = new Set(tokenize(a).words)
  const y = new Set(tokenize(b).words)
  if (x.size < 4 || y.size < 4) return 0
  let both = 0
  for (const w of x) if (y.has(w)) both += 1
  return both / (x.size + y.size - both)
}

/**
 * Audits one memory folder. `notes` are its .md files other than MEMORY.md, `index` is MEMORY.md (undefined when
 * there is none), `missing` the paths named in notes that do not exist (the caller checks the disk).
 */
export function auditMemory(notes: NoteFile[], index: string | undefined, missing: ReadonlySet<string>): Audit {
  const files = new Set(notes.map(n => n.file.toLowerCase()))
  const targets = index === undefined ? [] : indexTargets(index)
  const linked = new Set(targets.map(t => t.target.replace(/^\.\//, '').toLowerCase()))

  const duplicates: Audit['duplicates'] = []
  for (let i = 0; i < notes.length; i++) {
    for (let j = i + 1; j < notes.length; j++) {
      const a = notes[i]!
      const b = notes[j]!
      const na = field(a.text, 'name') || stem(a.file)
      const nb = field(b.text, 'name') || stem(b.file)
      if (norm(na) === norm(nb)) {
        duplicates.push({ a: a.file, b: b.file, why: `same name "${na}"` })
        continue
      }
      const s = similarity(field(a.text, 'description'), field(b.text, 'description'))
      if (s >= 0.6) duplicates.push({ a: a.file, b: b.file, why: `descriptions ${Math.round(s * 100)}% alike` })
    }
  }

  const stalePaths: Audit['stalePaths'] = []
  for (const n of notes) for (const p of namedPaths(n.text)) if (missing.has(p)) stalePaths.push({ file: n.file, path: p })

  return {
    brokenLinks: brokenLinks(notes),
    indexMissing: targets.filter(t => !files.has(t.target.replace(/^\.\//, '').toLowerCase())),
    notIndexed: index === undefined ? [] : notes.map(n => n.file).filter(f => !linked.has(f.toLowerCase())),
    duplicates,
    stalePaths,
  }
}

export function formatAudit(dir: string, a: Audit, count: number, hasIndex: boolean, unused?: { days: number; files: string[] }): string {
  const out: string[] = [`Memory audit of ${dir}: ${count} notes. Report only; nothing was changed.`]
  const section = (title: string, rows: string[]) => {
    if (rows.length === 0) return
    out.push('', `${title} (${rows.length}):`, ...rows.slice(0, 40).map(r => `- ${r}`))
    if (rows.length > 40) out.push(`- ... and ${rows.length - 40} more`)
  }
  if (!hasIndex && count > 0) out.push('', 'No MEMORY.md index in this folder.')
  section('Links to notes that do not exist', a.brokenLinks.map(b => `${b.file}: [[${b.link}]]`))
  section('Index lines pointing at missing files', a.indexMissing.map(m => `MEMORY.md line ${m.line}: ${m.target}`))
  section('Notes missing from the index', a.notIndexed)
  section('Likely duplicates', a.duplicates.map(d => `${d.a} and ${d.b}: ${d.why}`))
  section('Paths named in notes that no longer exist', a.stalePaths.map(s => `${s.file}: ${s.path}`))
  // Not a problem by itself: a rare fix can be worth keeping. The list is where to look first when the folder is too big.
  if (unused) section(`Not recalled or opened once in ${unused.days} days; candidates to merge or archive`, unused.files)
  const total = a.brokenLinks.length + a.indexMissing.length + a.notIndexed.length + a.duplicates.length + a.stalePaths.length
  if (total === 0) out.push('', 'No problems found.')
  return out.join('\n')
}
