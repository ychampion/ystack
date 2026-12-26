// Moving a memory note to memory/.archive/ and back. Nothing is deleted, and what left MEMORY.md is kept, with where it stood.
// The same file is in memory-recall and weekly-digest (mods can't import from each other); tests/shared-memory-drift.test.ts keeps them equal.

import type { EngineInterface } from 'claude-code'

/** What left the index: the note's part of its line, the parts beside it, and the lines around it, nearest first. */
export type Place = { prefix: string; part: string; eol: string; left: string[]; right: string[]; above: string[]; below: string[]; isOnly?: boolean }
export type Archive = { notes: Archived[]; keep: string[] } // keep: notes the person said to leave where they are
export type Archived = { file: string; stored: string; at: number; place?: Place }

const SEP = ' · '
const AROUND = 40
const links = (s: string) => [...s.matchAll(/\]\((?:\.\/)?([^)\s]+\.md)\)/gi)].map(m => m[1]!.toLowerCase())
const bare = (line: string) => line.replace(/\r$/, '')
const isBlank = (line: string | undefined) => line !== undefined && line.trim() === ''
/** The line that was there: word for word, or else one that still names one of its notes. */
function findLine(lines: readonly string[], line: string): number {
  const exact = lines.findIndex(l => bare(l) === bare(line))
  const own = links(line)
  return exact >= 0 || own.length === 0 ? exact : lines.findIndex(l => links(l).some(x => own.includes(x)))
}

/** "- Topic: [A](a.md) · [B](b.md)" as its prefix and one part per note, or undefined when a part isn't exactly one note. */
function partsOf(line: string): { prefix: string; parts: string[] } | undefined {
  const text = bare(line)
  if (links(text).length === 1) return { prefix: '', parts: [text] }
  const prefix = text.match(/^\s*[-*+]\s+(?:[^[\]]*?:\s+)?(?=\[)/)?.[0] ?? ''
  const parts = text.slice(prefix.length).split(SEP)
  return parts.every(p => links(p).length === 1) ? { prefix, parts } : undefined
}

/** Where a note stands in the index. 'absent': not listed. 'tangled': listed twice, or its line can't be split by note. */
export function placeOf(index: string, file: string): Place | 'absent' | 'tangled' {
  const lines = index.split('\n')
  const f = file.toLowerCase()
  const at = lines.flatMap((l, i) => links(l).filter(x => x === f).map(() => i))
  if (at.length === 0) return 'absent'
  const i = at[0]!
  const split = partsOf(lines[i]!)
  if (at.length > 1 || !split) return 'tangled'
  const n = split.parts.findIndex(p => links(p).includes(f))
  return {
    prefix: split.prefix,
    part: split.parts[n]!,
    eol: lines[i]!.endsWith('\r') ? '\r' : '',
    left: split.parts.slice(0, n).reverse(),
    right: split.parts.slice(n + 1),
    above: lines.slice(Math.max(0, i - AROUND), i).reverse(),
    below: lines.slice(i + 1, i + 1 + AROUND),
    ...(lines.length === 1 ? { isOnly: true } : {}),
  }
}

/** The index without this note: its whole line, or its part of a line it shares. */
export function takeOut(index: string, file: string): string {
  const f = file.toLowerCase()
  const lines = index.split('\n')
  const i = lines.findIndex(l => links(l).includes(f))
  const split = i < 0 ? undefined : partsOf(lines[i]!)
  if (!split) return index
  const rest = split.parts.filter(p => !links(p).includes(f))
  if (rest.length === 0) lines.splice(i, 1)
  else lines[i] = split.prefix + rest.join(SEP) + (lines[i]!.endsWith('\r') ? '\r' : '')
  return lines.join('\n')
}

/** The index with the note back where it stood: beside its old neighbours, whichever of them are still there. */
export function putBack(index: string, place: Place): string {
  const own = links(place.part)[0]!
  const lines = index.split('\n')
  if (lines.some(l => links(l).includes(own))) return index
  for (const [near, step] of [[place.left, 1], [place.right, 0]] as const) {
    for (const n of near) {
      const exact = lines.findIndex(l => partsOf(l)?.parts.includes(n))
      const i = exact >= 0 ? exact : lines.findIndex(l => links(l).includes(links(n)[0]!))
      const split = i < 0 ? undefined : partsOf(lines[i]!)
      if (!split) continue
      // A lone note's line has its prefix inside the part, so take it off before adding a neighbour.
      const isBarePart = split.prefix === '' && place.prefix !== '' && split.parts[0]!.startsWith(place.prefix)
      const prefix = isBarePart ? place.prefix : split.prefix
      const parts = isBarePart ? [split.parts[0]!.slice(prefix.length), ...split.parts.slice(1)] : split.parts
      parts.splice(parts.findIndex(p => links(p).includes(links(n)[0]!)) + step, 0, place.part)
      lines[i] = prefix + parts.join(SEP) + (lines[i]!.endsWith('\r') ? '\r' : '')
      return lines.join('\n')
    }
  }
  const line = place.prefix + place.part + place.eol
  if (index === '') return place.isOnly ? line : `${line}\n`
  for (let k = 0; k < place.above.length; k++) {
    if (isBlank(place.above[k])) continue
    const i = findLine(lines, place.above[k]!)
    if (i < 0) continue
    let gap = 0
    while (gap < k && isBlank(place.above[k - 1 - gap]) && isBlank(lines[i + 1 + gap])) gap++
    lines.splice(i + 1 + gap, 0, line)
    return lines.join('\n')
  }
  for (const b of place.below) {
    const i = isBlank(b) ? -1 : findLine(lines, b)
    if (i < 0) continue
    lines.splice(i, 0, line)
    return lines.join('\n')
  }
  lines.splice(lines.at(-1) === '' ? lines.length - 1 : lines.length, 0, line)
  return lines.join('\n')
}

/** A plain .md file name: archive.json is a file anyone can edit, and a name in it must not lead out of the folder. */
export const isNoteName = (name: unknown): name is string => typeof name === 'string' && /^[^\\/:\u0000-\u001f\u007f]+\.md$/i.test(name) && name.toLowerCase() !== 'memory.md'

const listPath = (dir: string) => `${dir}/.archive/archive.json`

export async function readArchive($: EngineInterface, dir: string): Promise<Archive> {
  const text = await $.fs.read(listPath(dir)).catch(() => undefined)
  if (typeof text !== 'string') return { notes: [], keep: [] }
  const v = JSON.parse(text) as Partial<Archive> // a broken list throws: better to stop than to write over it
  return { notes: (v.notes ?? []).filter(a => isNoteName(a?.file) && isNoteName(a.stored)), keep: (v.keep ?? []).filter(k => typeof k === 'string') }
}
async function saveArchive($: EngineInterface, dir: string, archive: Archive): Promise<void> {
  await $.fs.write(listPath(dir), `${JSON.stringify(archive, null, 1)}\n`)
}

export async function keepNote($: EngineInterface, dir: string, file: string): Promise<void> {
  const list = await readArchive($, dir)
  if (!list.keep.includes(file)) await saveArchive($, dir, { ...list, keep: [...list.keep, file] })
}

/** Changes MEMORY.md only if nobody else wrote it since it was read; three tries. */
async function editIndex($: EngineInterface, dir: string, change: (index: string) => string): Promise<boolean> {
  const path = `${dir}/MEMORY.md`
  for (let k = 0; k < 3; k++) {
    const stat = await $.fs.stat(path).catch(() => undefined)
    if (stat?.version === undefined) return true // no index, nothing to change
    const before = await $.fs.read(path)
    const after = change(before)
    if (after === before) return true
    if ((await $.fs.write(path, after, { ifVersion: stat.version })).isSet) return true
  }
  return false
}

/** Moves notes to memory/.archive/. Answers the ones that moved; one whose index line can't be split stays where it is. */
export async function archiveNotes($: EngineInterface, dir: string, files: readonly string[], now: number): Promise<string[]> {
  const moved: string[] = []
  for (const file of files) {
    if (!isNoteName(file)) continue
    const list = await readArchive($, dir)
    const index = await $.fs.read(`${dir}/MEMORY.md`).catch(() => '')
    // Neighbours are taken from the index as it was with every archived line in it, so any order of coming back is right.
    const place = placeOf(list.notes.reduceRight((text, a) => (a.place ? putBack(text, a.place) : text), index), file)
    if (place === 'tangled') continue
    const taken = new Set((await $.fs.list(`${dir}/.archive`).catch(() => [])).map(f => f.name.toLowerCase()))
    let stored = file
    for (let k = 2; taken.has(stored.toLowerCase()); k++) stored = file.replace(/\.md$/i, `-${k}.md`)
    // The list first: if anything stops halfway, it still says where the note went and what its line was.
    await saveArchive($, dir, { ...list, notes: [...list.notes, { file, stored, at: now, ...(place === 'absent' ? {} : { place }) }] })
    const isMoved = await $.fs.rename(`${dir}/${file}`, `${dir}/.archive/${stored}`).then(() => true, () => false)
    if (!isMoved) {
      await saveArchive($, dir, list)
      continue
    }
    await editIndex($, dir, text => takeOut(text, file))
    moved.push(file)
  }
  return moved
}

/** Finds an archived note by its file name, with or without .md, or by its name with other punctuation. */
export function findArchived(list: readonly Archived[], name: string): Archived | undefined {
  const flat = (s: string) => s.toLowerCase().replace(/\.md$/, '').replace(/[^\p{L}\p{N}]+/gu, '')
  return list.findLast(a => a.stored.toLowerCase() === name.trim().toLowerCase()) ?? list.findLast(a => flat(a.file) === flat(name) || flat(a.stored) === flat(name))
}

/** Puts a note and its index line back. Answers what stopped it, or undefined when it is back. */
export async function restoreNote($: EngineInterface, dir: string, a: Archived): Promise<string | undefined> {
  if (!isNoteName(a.file) || !isNoteName(a.stored)) return 'That entry in archive.json does not name a note, so nothing was moved.'
  if (await $.fs.exists(`${dir}/${a.file}`)) return `${dir}/${a.file} exists again, so the archived one stays at ${dir}/.archive/${a.stored}. Merge them by hand.`
  await $.fs.rename(`${dir}/.archive/${a.stored}`, `${dir}/${a.file}`)
  const place = a.place
  const isIndexed = !place || (await editIndex($, dir, text => putBack(text, place)))
  const list = await readArchive($, dir)
  await saveArchive($, dir, { ...list, notes: list.notes.filter(x => x.stored !== a.stored) })
  return isIndexed ? undefined : `The note is back, but MEMORY.md kept changing, so add its line yourself: ${place!.prefix}${place!.part}`
}
