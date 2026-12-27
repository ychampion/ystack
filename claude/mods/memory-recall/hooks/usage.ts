// When memory notes were last used, from this project's transcripts, and how many days Claude has run since.
// The same file is in memory-recall and weekly-digest (mods can't import from each other); tests/shared-memory-drift.test.ts keeps them equal.

import type { EngineInterface } from 'claude-code'

export const DAY = 86_400_000
export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** One use of notes: 'open' reads it, 'edit' writes it, 'recall' is memory-recall pointing at it. */
export type Use = { at: number; files: string[]; how: 'open' | 'edit' | 'recall' }
export type Usage = { uses: Use[]; days: string[] }

const NAMED = /([\w.-]+)[\\/]+memory[\\/]+([\w.-]+\.md)\b/g
/** A call that names more notes than this is housekeeping (an audit, a new index), not a use of each. */
const MOST = 5

/** The notes of this project's memory folder that a text names by path. */
export function notesNamed(text: string, project: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(NAMED)) if (m[1]!.toLowerCase() === project.toLowerCase() && m[2] !== 'MEMORY.md') out.add(m[2]!)
  return out.size > MOST ? [] : [...out]
}

/** A transcript row to the notes it used, or nothing. */
export function useIn(row: string, project: string): Use[] {
  let j: { timestamp?: string; type?: string; attachment?: { type?: string }; message?: { content?: unknown } }
  try {
    j = JSON.parse(row)
  } catch {
    return []
  }
  const at = Date.parse(j.timestamp ?? '')
  if (!Number.isFinite(at)) return []
  if (j.attachment?.type === 'hook_additional_context') {
    const text = JSON.stringify(j.attachment)
    const files = text.includes('memory-recall:') ? notesNamed(text, project) : []
    return files.length > 0 ? [{ at, files, how: 'recall' }] : []
  }
  if (j.type !== 'assistant' || !Array.isArray(j.message?.content)) return []
  const out: Use[] = []
  for (const b of j.message.content as { type?: string; name?: string; input?: Record<string, unknown> }[]) {
    if (b.type !== 'tool_use' || !b.input) continue
    const path = b.input.file_path
    const files = notesNamed(typeof path === 'string' ? path : JSON.stringify(b.input), project)
    if (files.length > 0) out.push({ at, files, how: b.name === 'Edit' || b.name === 'Write' ? 'edit' : 'open' })
  }
  return out
}

// One process for every transcript, paths on its stdin. It prints the rows that may hold a use, then each day seen as
// "#day". No double quotes in the Windows script: it travels as one argument on the command line.
const PS =
  "$ErrorActionPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $q=[char]34; $u=$q+'type'+$q+':'+$q+'tool_use'+$q; $s=$q+'timestamp'+$q+':'+$q; " +
  "$days=New-Object 'Collections.Generic.HashSet[string]'; $o=[StringComparison]::Ordinal; $in=New-Object IO.StreamReader([Console]::OpenStandardInput(),[Text.Encoding]::UTF8); " +
  "while ($null -ne ($p=$in.ReadLine())) { $f=$null; $f=[IO.File]::Open($p,'Open','Read','ReadWrite, Delete'); if ($null -eq $f) { continue }; $r=New-Object IO.StreamReader($f,[Text.Encoding]::UTF8); " +
  "while ($null -ne ($l=$r.ReadLine())) { $i=$l.LastIndexOf($s,$o); if ($i -ge 0 -and $l.Length -ge $i+$s.Length+10) { [void]$days.Add($l.Substring($i+$s.Length,10)) }; " +
  "if ($l.Contains('memory') -and ($l.Contains($u) -or $l.Contains('memory-recall:'))) { [Console]::Out.WriteLine($l) } }; $r.Close() }; foreach ($d in $days) { [Console]::Out.WriteLine('#day '+$d) }"
const SH =
  'while IFS= read -r p; do LC_ALL=C grep -aF memory -- "$p" | LC_ALL=C grep -aE \'"type":"tool_use"|memory-recall:\'; LC_ALL=C grep -aoE \'"timestamp":"[0-9]{4}-[0-9]{2}-[0-9]{2}\' -- "$p" | sort -u | sed \'s/.*"/#day /\'; done; true'

/** Reads the project's transcripts written since `since` (its subagents' too). Undefined when they could not be read. */
export async function scanUsage($: EngineInterface, projectFolder: string, since: number): Promise<Usage | undefined> {
  const project = projectFolder.replace(/^.*\//, '')
  const paths: string[] = []
  for (const f of await $.fs.list(projectFolder).catch(() => [])) {
    if (f.kind === 'file' && f.name.endsWith('.jsonl') && f.mtimeMs >= since) paths.push(`${projectFolder}/${f.name}`)
    if (f.kind !== 'dir' || f.name === 'memory') continue
    for (const s of await $.fs.list(`${projectFolder}/${f.name}/subagents`).catch(() => [])) {
      if (s.kind === 'file' && s.name.endsWith('.jsonl') && s.mtimeMs >= since) paths.push(`${projectFolder}/${f.name}/subagents/${s.name}`)
    }
  }
  const uses: Use[] = []
  const days = new Set<string>()
  if (paths.length === 0) return { uses, days: [] }
  const take = (row: string) => {
    if (row.startsWith('#day ')) days.add(row.slice(5).trim())
    else for (const u of useIn(row, project)) if (u.at >= since) uses.push(u)
  }
  const isWindows = /^[A-Za-z]:|^\/\//.test(projectFolder)
  // By full path, and not from the project's folder: a bare name could start a program lying there, and this runs unasked.
  const systemRoot = isWindows ? (await $.env.get('SystemRoot')) || 'C:\\Windows' : ''
  const argv = isWindows ? [`${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, '-NoProfile', '-NonInteractive', '-Command', PS] : ['/bin/sh', '-c', SH]
  let carry = ''
  try {
    const s = $.process.spawn({ argv, cwd: $.plugin.root, input: `${paths.join('\n')}\n` })
    for await (const c of s) {
      if (c.stream !== 'stdout') continue
      const rows = (carry + c.text).split('\n')
      carry = rows.pop()!
      rows.forEach(take)
    }
    take(carry)
    if ((await s.result).code !== 0) return undefined
  } catch {
    return undefined
  }
  const from = dayOf(since)
  return { uses, days: [...days].filter(d => /^\d{4}-\d\d-\d\d$/.test(d) && d >= from).sort() }
}

/** What you said (user, feedback) and facts that are rarely opened but dear to lose: accounts, deploys, safety. */
const DEAR = /\b(?:accounts?|credentials?|passwords?|secrets?|api keys?|tokens?|vault|billing|payments?|deploy(?:s|ed|ing|ment)?|production|prod|domains?|dns|ssh|backups?|restore|licen[cs]e|legal|security|never|must not)\b/i
export const isDear = (type: string, name: string, description: string) => type === 'user' || type === 'feedback' || DEAR.test(`${name.replace(/[-_]/g, ' ')} ${description}`)
export const DEAR_TIMES = 3

export type Note = { file: string; name: string; type: string; description: string; said?: string; links: string[]; isPinned: boolean; mtimeMs: number }

export function readNote(file: string, text: string, mtimeMs: number): Note {
  const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? ''
  const field = (k: string) => front.match(new RegExp(`^\\s*${k}:\\s*["']?(.*?)["']?\\s*$`, 'm'))?.[1] ?? ''
  const prefix = file.match(/^(user|feedback|project|reference)_/)?.[1] ?? ''
  return {
    file,
    name: field('name') || file.replace(/\.md$/i, ''),
    type: field('type') || prefix,
    description: field('description'),
    links: [...text.matchAll(/\[\[([^\]|#\n]+)(?:[|#][^\]\n]*)?\]\]/g)].map(m => m[1]!.trim()),
    isPinned: /^(?:true|yes)$/i.test(field('pinned')),
    mtimeMs,
  }
}

export async function readNotes($: EngineInterface, dir: string): Promise<Note[]> {
  const out: Note[] = []
  // What the index says of a note counts as its description: a "never" often stands only there.
  const index = (await $.fs.read(`${dir}/MEMORY.md`).catch(() => '')).split('\n')
  for (const f of await $.fs.list(dir).catch(() => [])) {
    if (f.kind !== 'file' || !f.name.endsWith('.md') || f.name === 'MEMORY.md') continue
    const text = await $.fs.read(`${dir}/${f.name}`).catch(() => undefined)
    if (typeof text === 'string') out.push({ ...readNote(f.name, text, f.mtimeMs), said: index.filter(l => l.includes(`(${f.name})`)).join(' ') })
  }
  return out
}

const flat = (s: string) => s.toLowerCase().replace(/\.md$/, '').replace(/[^a-z0-9]+/g, '')

/** Each note's last use: its own, its last change, or the last use of a note that links to it. */
export function lastUses(notes: readonly Note[], used: ReadonlyMap<string, number>): Map<string, number> {
  const byName = new Map<string, string>()
  for (const n of notes) byName.set(flat(n.file), n.file).set(flat(n.name), n.file)
  const last = new Map(notes.map(n => [n.file, Math.max(n.mtimeMs, used.get(n.file) ?? 0)]))
  for (const n of notes) {
    const own = used.get(n.file)
    if (own === undefined) continue
    for (const l of n.links) {
      const to = byName.get(flat(l))
      if (to !== undefined) last.set(to, Math.max(last.get(to)!, own))
    }
  }
  return last
}

export type Idle = { file: string; name: string; idle: number; limit: number }

/** Notes idle for `limit` days or more on which Claude ran here, longest first. Today, still going, doesn't count. */
export function idleNotes(notes: readonly Note[], last: ReadonlyMap<string, number>, days: readonly string[], now: number, limit: number): Idle[] {
  const today = dayOf(now)
  const out: Idle[] = []
  for (const n of notes) {
    if (n.isPinned) continue
    const since = dayOf(last.get(n.file) ?? now)
    const idle = new Set(days.filter(d => d > since && d < today)).size
    const own = isDear(n.type, n.name, `${n.description} ${n.said ?? ''}`) ? limit * DEAR_TIMES : limit
    if (idle >= own) out.push({ file: n.file, name: n.name, idle, limit: own })
  }
  return out.sort((a, b) => b.idle - a.idle || a.file.localeCompare(b.file))
}
