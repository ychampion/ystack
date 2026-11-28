#!/usr/bin/env bun
// Builds a PR's "Proof" section from a proof folder and refuses proof that doesn't count: made on a different
// commit than the PR head, from a dirty tree, with a claim that has no evidence or failed, or with a key or
// token in a text file.
//
//   bun proof-section.ts [--dir proof] [--head <sha>] [--base-url <url>] [--out section.md] [--allow-dirty]
//
// proof/manifest.json:
//   {
//     "sha": "<full commit the run used>",
//     "ran": "2026-11-28T10:00:00Z",
//     "environment": "Chromium 141, local build, seeded test data",
//     "commands": ["bun run dev", "bunx playwright test e2e/checkout.spec.ts"],
//     "claims": [
//       { "claim": "Checkout shows the saved card", "result": "pass", "evidence": ["checkout-after.png", "trace.zip"] }
//     ],
//     "timings": "timings.json",          optional: { "metrics": { "<name>": { "unit": "ms", "before": [..], "after": [..] } } }
//     "notShown": ["mobile layout"]       optional: what this proof does not cover
//   }
//
// Exit 0: section written. Exit 1: the proof doesn't count (reasons printed). Exit 2: usage.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Claim = { claim: string; result: string; evidence: string[] }
export type Manifest = { sha: string; ran?: string; environment?: string; commands?: string[]; claims: Claim[]; timings?: string; notShown?: string[]; unscannedChecked?: boolean; archivesChecked?: boolean }
type Series = { unit?: string; before?: number[]; after?: number[] }

const SECRET_PATTERNS: [string, RegExp][] = [
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS access key ID', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})/],
  ['API key (sk-...)', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['bearer token', /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/],
  ['password field', /"?(password|passwd|secret|api[_-]?key|token)"?\s*[:=]\s*"[^"\s]{6,}"/i],
]
const TEXT = /\.(json|txt|log|har|md|csv|ya?ml|html|xml)$/i
const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i
// Fail closed: anything that is not a picture/video (seen by the reviewer) or a scanned text file can't be checked
// here (traces, archives, binaries can carry request headers and cookies), so it needs an explicit confirmation.
const VIDEO = /\.(webm|mp4|mov)$/i
const scannable = (e: string) => IMAGE.test(e) || VIDEO.test(e) || TEXT.test(e)

export function secretsIn(text: string): string[] {
  return SECRET_PATTERNS.filter(([, re]) => re.test(text)).map(([k]) => k)
}

const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] : NaN
}
const fmt = (n: number) => Number.isFinite(n) ? (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(1)) : '-'

export function validate(m: Manifest, o: { dir: string; head: string; dirty: boolean; exists?: (p: string) => boolean; read?: (p: string) => string }): string[] {
  const exists = o.exists ?? existsSync
  const read = o.read ?? ((p: string) => readFileSync(p, 'utf8'))
  const errs: string[] = []
  if (!m.sha || !/^[0-9a-f]{7,40}$/i.test(m.sha)) errs.push('manifest.sha is missing or not a commit id')
  else if (!o.head.toLowerCase().startsWith(m.sha.toLowerCase()) && !m.sha.toLowerCase().startsWith(o.head.toLowerCase()))
    errs.push(`proof was made on ${m.sha.slice(0, 12)}, but the PR head is ${o.head.slice(0, 12)}: run it again on the head`)
  if (o.dirty) errs.push('the working tree has uncommitted changes, so the proof may not match any commit (commit first, or --allow-dirty for a draft)')
  if (!Array.isArray(m.claims) || m.claims.length === 0) errs.push('no claims: say what the change does that a reviewer should see')
  for (const [i, c] of (m.claims ?? []).entries()) {
    const name = c.claim?.trim() || `claim ${i + 1}`
    if (!c.claim?.trim()) errs.push(`claim ${i + 1} has no text`)
    if (c.result !== 'pass') errs.push(`"${name}" result is ${JSON.stringify(c.result)}, not "pass"`)
    if (!c.evidence?.length) errs.push(`"${name}" has no evidence`)
    for (const e of c.evidence ?? []) {
      if (e.includes('..') || e.startsWith('/') || /^[a-z]:/i.test(e)) { errs.push(`"${name}": evidence path ${e} must be inside the proof folder`); continue }
      if (!exists(join(o.dir, e))) errs.push(`"${name}": evidence ${e} not found in ${o.dir}`)
    }
  }
  const manifestKinds = secretsIn(JSON.stringify(m))
  if (manifestKinds.length) errs.push(`the manifest itself (commands, environment, claims or notShown) contains what looks like a ${manifestKinds.join(', ')}: it is published in the PR body, so redact it`)
  const unscanned = [...new Set((m.claims ?? []).flatMap(c => c.evidence ?? []).filter(e => !scannable(e)))]
  if (unscanned.length && m.unscannedChecked !== true && m.archivesChecked !== true) errs.push(`${unscanned.join(', ')} can't be scanned for secrets (traces and archives can hold request headers and cookies): open it, confirm no token or cookie is inside, then set "unscannedChecked": true`)
  const textFiles = new Set([...(m.claims ?? []).flatMap(c => c.evidence ?? []), ...(m.timings ? [m.timings] : [])].filter(e => TEXT.test(e)))
  for (const e of textFiles) {
    const p = join(o.dir, e)
    if (!exists(p)) continue
    const kinds = secretsIn(read(p))
    if (kinds.length) errs.push(`${e} contains what looks like a ${kinds.join(', ')}: redact it before attaching`)
  }
  if (m.timings && !exists(join(o.dir, m.timings))) errs.push(`timings file ${m.timings} not found`)
  return errs
}

export function section(m: Manifest, o: { dir: string; baseUrl?: string; read?: (p: string) => string }): string {
  const read = o.read ?? ((p: string) => readFileSync(p, 'utf8'))
  const url = (f: string) => o.baseUrl ? `${o.baseUrl.replace(/\/$/, '')}/${f.split('/').map(encodeURIComponent).join('/')}` : `${o.dir}/${f}`
  const out = ['## Proof', '']
  const when = m.ran ? ` · ${m.ran.replace('T', ' ').replace(/\.\d+Z$|Z$/, ' UTC')}` : ''
  out.push(`Ran on \`${m.sha.slice(0, 12)}\` (the PR head)${when}${m.environment ? ` · ${m.environment}` : ''}`, '')
  out.push('| Claim | Result | Evidence |', '| --- | --- | --- |')
  for (const c of m.claims) out.push(`| ${c.claim.replace(/\|/g, '\\|')} | ${c.result} | ${c.evidence.map(e => `[${e}](${url(e)})`).join(' · ')} |`)
  const images = [...new Set(m.claims.flatMap(c => c.evidence).filter(e => IMAGE.test(e)))]
  if (images.length) out.push('', ...images.map(e => `![${e}](${url(e)})`))
  if (m.timings) {
    const t = JSON.parse(read(join(o.dir, m.timings))) as { metrics?: Record<string, Series> }
    const rows = Object.entries(t.metrics ?? {})
    if (rows.length) {
      out.push('', '**Timings** (median / p95)', '', '| Metric | Before | After | Change (median) |', '| --- | --- | --- | --- |')
      for (const [name, s] of rows) {
        const u = s.unit ? ` ${s.unit}` : ''
        const b = s.before?.length ? [quantile(s.before, 0.5), quantile(s.before, 0.95)] : null
        const a = s.after?.length ? [quantile(s.after, 0.5), quantile(s.after, 0.95)] : null
        const change = a && b && b[0] ? `${a[0] <= b[0] ? '' : '+'}${fmt((a[0] - b[0]) / b[0] * 100)}%` : '-'
        const cell = (x: number[] | null, n?: number) => x ? `${fmt(x[0])} / ${fmt(x[1])}${u} (n=${n})` : '-'
        out.push(`| ${name} | ${cell(b, s.before?.length)} | ${cell(a, s.after?.length)} | ${change} |`)
      }
    }
  }
  if (m.commands?.length) out.push('', '**Reproduce**', '', '```bash', ...m.commands, '```')
  if (m.notShown?.length) out.push('', `**Not shown:** ${m.notShown.join('; ')}`)
  return out.join('\n') + '\n'
}

function git(args: string[]): string {
  const r = Bun.spawnSync(['git', ...args], { stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.toString().trim()}`)
  return r.stdout.toString().trim()
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined }
  const dir = (opt('dir') ?? 'proof').replace(/\/$/, '')
  const mp = join(dir, 'manifest.json')
  if (!existsSync(mp)) { console.error(`no ${mp}: see the pr-proof skill for the format`); process.exit(2) }
  let m: Manifest
  try { m = JSON.parse(readFileSync(mp, 'utf8')) } catch (e) { console.error(`${mp} is not valid JSON: ${(e as Error).message}`); process.exit(2) }
  const head = opt('head') ?? git(['rev-parse', 'HEAD'])
  const dirty = args.includes('--allow-dirty') ? false
    : git(['status', '--porcelain', '--', '.', `:(exclude)${dir}`]).length > 0
  const errs = validate(m, { dir, head, dirty })
  if (errs.length) { console.error(`proof does not count yet:\n${errs.map(e => `- ${e}`).join('\n')}`); process.exit(1) }
  const md = section(m, { dir, baseUrl: opt('base-url') })
  const out = opt('out')
  if (out) await Bun.write(out, md)
  else process.stdout.write(md)
}
