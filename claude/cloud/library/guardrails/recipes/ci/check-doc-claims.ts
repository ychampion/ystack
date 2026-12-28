#!/usr/bin/env bun
// CI check for the "docs claim something the code doesn't do" bug class. Every line in the docs that makes a
// measurable promise (a time limit, a speed-up, a percentage, a guarantee) must point at the test or the
// measurement behind it, or carry an explicit waiver:
//
//   Sessions are revoked within 15 s. <!-- tested: tests/revoke.test.ts#revokes within 15 s -->
//   Builds are 3x faster than v1.      <!-- measured: bench/results.json -->
//   We never store your key.           <!-- claim-ok: covered by the secret-scan CI job -->
//
// The marker can sit on the claim's line or the line just above it. tested:/measured: paths are relative to
// the repo root and must exist; "#name" must appear in that file. Stale markers fail too.
// It is a forcing function, not a proof: it makes whoever writes a promise name the check behind it.
//
//   bun check-doc-claims.ts [file-or-dir ...]      default: README.md and docs/
//   exit 0 clean, 1 findings, 2 usage

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

export const CLAIM_PATTERNS: RegExp[] = [
  // a bound with a number and a unit: "within 15 s", "under 200 ms", "at most 3 retries"
  /\b(within|under|in under|in less than|less than|at most|no more than|up to|below)\s+~?\d+(\.\d+)?\s?(ns|µs|us|ms|s|secs?|seconds?|minutes?|mins?|hours?|h|retries|requests|attempts|mb|gb|kb|%)(?![\w])/i,
  // a speed-up or saving: "3x faster", "40% fewer", "2.5× smaller"
  /\b\d+(\.\d+)?\s?(x|×|%)\s+(faster|slower|smaller|larger|cheaper|fewer|less|more|lower|higher|quicker)\b/i,
  // guarantee words
  /\bguarantee[sd]?\b/i,
  /\b(100|99(\.9+)?)\s?%\s+(of|uptime|accurate|accuracy|coverage|safe)\b/i,
]

const MARKER = /<!--\s*(tested|measured|claim-ok)\s*:\s*(.*?)\s*-->/gi

export type Finding = { file: string; line: number; kind: 'untested-claim' | 'stale-marker'; text: string }

export function scan(file: string, text: string, root: string, exists = existsSync, read = (p: string) => readFileSync(p, 'utf8')): Finding[] {
  const out: Finding[] = []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let fence: string | null = null
  const markers = (l: string) => [...l.matchAll(MARKER)]
  lines.forEach((raw, i) => {
    const fm = /^\s*(```|~~~)/.exec(raw)
    if (fm) { fence = fence === null ? fm[1] : fence === fm[1] ? null : fence; return }
    if (fence !== null) return
    for (const m of markers(raw)) {
      const kind = m[1].toLowerCase()
      if (kind === 'claim-ok') {
        if (!m[2].trim()) out.push({ file, line: i + 1, kind: 'stale-marker', text: 'claim-ok needs a reason' })
        continue
      }
      const [path, name] = m[2].split('#', 2).map(s => s.trim())
      if (!path || !exists(join(root, path))) { out.push({ file, line: i + 1, kind: 'stale-marker', text: `${kind}: ${path || '(empty)'} does not exist` }); continue }
      if (name && !read(join(root, path)).includes(name)) out.push({ file, line: i + 1, kind: 'stale-marker', text: `${kind}: "${name}" not found in ${path}` })
    }
    const prose = raw.replace(MARKER, '').replace(/`[^`]*`/g, '')
    if (!CLAIM_PATTERNS.some(p => p.test(prose))) return
    const covered = markers(raw).length > 0 || (i > 0 && markers(lines[i - 1]).length > 0 && !lines[i - 1].replace(MARKER, '').trim())
    if (!covered) out.push({ file, line: i + 1, kind: 'untested-claim', text: raw.trim().slice(0, 160) })
  })
  return out
}

function collect(p: string, acc: string[]) {
  if (!existsSync(p)) return
  if (statSync(p).isDirectory()) {
    for (const e of readdirSync(p)) if (!['node_modules', '.git', 'vendor'].includes(e)) collect(join(p, e), acc)
  } else if (/\.(md|mdx)$/i.test(p)) acc.push(p)
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.includes('-h') || args.includes('--help')) { console.error('usage: bun check-doc-claims.ts [file-or-dir ...]'); process.exit(2) }
  const root = process.cwd()
  const bad = args.filter(a => a.startsWith('-') || !existsSync(a))
  if (bad.length) { console.error(`not a file or folder: ${bad.join(', ')}\nusage: bun check-doc-claims.ts [file-or-dir ...]`); process.exit(2) }
  const files: string[] = []
  for (const a of args.length ? args : ['README.md', 'docs'].filter(d => existsSync(d))) collect(a, files)
  const findings = files.flatMap(f => scan(relative(root, f) || f, readFileSync(f, 'utf8'), root))
  for (const f of findings) console.log(`${f.file}:${f.line}: ${f.kind}: ${f.text}`)
  console.log(findings.length ? `${findings.length} finding(s) in ${files.length} file(s)` : `no untested claims in ${files.length} file(s)`)
  process.exit(findings.length ? 1 : 0)
}
