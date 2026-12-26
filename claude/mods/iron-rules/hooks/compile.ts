// /iron-rules compile: the person's own "never ..." rules, turned into blocks that are checked before a call runs.
// Everything here only proposes. A block is active once the person approved it and it stands in ~/.claude/iron-rules.json.

export type Block = { kind: 'command' | 'path'; match: string }
/** `root`: the folder it applies in; absent for rules from the person's own ~/.claude/CLAUDE.md, which apply everywhere. */
export type Approved = Block & { rule: string; source: string; root?: string }
export type Proposal = { rule: string; source: string; root?: string; blocks: Block[] }
export type Unchecked = { rule: string; source: string; why: string }

const NEVER = /\b(?:never|do not|don['’]?t|must not|mustn['’]?t|no)\b/i
const EXCEPTION = /\b(?:unless|without|until|except|before|only|if|when|while|on fridays?)\b/i
/** Where the forbidden part ends and the "do this instead" starts. */
const INSTEAD = /[;.]\s|[;.]$|, (?:use|but|always|prefer|run|and use)\b|\b(?:instead|rather)\b| (?:—|–|-) |: |\(|\b(?:use|prefer) (?=`)/i
const RUNS = /\b(?:use|run|call|execute|type|invoke|do|using|running)\b/i
const WRITES = /\b(?:touch|edit|change|modify|write|alter|overwrite|rewrite|delete|format|add to)\b/i
const COMMITS = /\b(?:commit|stage|git add|check in)\b/i
const TOOLS = 'npm|npx|yarn|pnpm|bun|pip|pip3|poetry|sudo|curl|wget|docker|podman|make|brew|apt|apt-get|choco|terraform|kubectl'

/** Rules people write without naming the command. */
const KNOWN: readonly (readonly [RegExp, readonly string[]])[] = [
  [/\bforce[- ]?push/i, ['git push --force', 'git push -f']],
  [/\b(?:skip|bypass|disable)\b[^.]*\b(?:hooks?|pre-commit)\b/i, ['git commit --no-verify', 'git commit -n', 'git push --no-verify']],
  [/\bpush\b[^.]*\b(?:to|on) `?(main|master)`?/i, ['git push * $1', 'git push * *:$1']],
  [/\bamend\b/i, ['git commit --amend']],
]

const isPath = (s: string): boolean => !/\s/.test(s) && !/^(?:https?:|--?\w)/.test(s) && (/[\\/]/.test(s) || /^\.\w/.test(s) || /^[\w*-]+\.[a-z][a-z0-9]{0,5}$/i.test(s) || /^\*\./.test(s))
const isCommand = (s: string): boolean => /^[a-z][\w.-]*(?:\s+[\w./:@*=-]+)*$/.test(s) && !/\s=+(?:\s|$)/.test(s) && !isPath(s)

/** The blocks one rule gives, or why it gives none. */
export function blocksFor(rule: string): Block[] | string {
  const no = NEVER.exec(rule)
  if (!no) return 'not a "never" rule'
  const after = rule.slice(no.index + no[0].length)
  if (EXCEPTION.test(after)) return 'it has a condition, and a block would also stop the allowed cases'
  // "never use `npm`": the verb `use` belongs to the ban, the one after it starts the advice.
  const start = /^\s*(?:ever |directly )?(?:use|prefer)\s/i.exec(after)?.[0].length ?? 0
  const end = INSTEAD.exec(after.slice(start))
  const banned = end ? after.slice(0, start + end.index) : after
  const spans = [...banned.matchAll(/`([^`]+)`/g)].map(m => (m[1] ?? '').trim())
  const bare = banned.replace(/`[^`]*`/g, ' ')
  // "never \`git add\` this file": the command itself is fine, only that use of it is not.
  if (/`[a-z][^`]*`\s+(?:this|the|any\w*|on|in|for|with|to|from|into|your|a|an)\b/i.test(banned) && !spans.every(isPath)) return 'it bans one use of a command, not the command'
  const out: Block[] = []
  for (const s of spans) {
    if (isPath(s)) {
      if (COMMITS.test(bare)) out.push({ kind: 'command', match: `git add ${s}` })
      else if (WRITES.test(bare)) out.push({ kind: 'path', match: s })
    } else if (isCommand(s) && (RUNS.test(bare) || /\s/.test(s) || new RegExp(`^(?:${TOOLS})$`).test(s))) out.push({ kind: 'command', match: s.replace(/\s+/g, ' ') })
  }
  if (out.length === 0) {
    for (const [re, commands] of KNOWN) {
      const m = re.exec(banned)
      if (m) out.push(...commands.map((c): Block => ({ kind: 'command', match: c.replace('$1', m[1] ?? '') })))
    }
    const tools = new RegExp(`^\\s*(?:ever )?(?:use |run |call )?((?:${TOOLS})(?:(?:,? (?:or|and|nor) |, ?| ?/ ?)(?:${TOOLS}))*)(?![\\w-])`, 'i').exec(bare)?.[1]
    if (tools && out.length === 0) out.push(...(tools.toLowerCase().match(new RegExp(`\\b(?:${TOOLS})\\b`, 'g')) ?? []).map((t): Block => ({ kind: 'command', match: t })))
    if (out.length === 0 && WRITES.test(bare)) {
      const p = /(?:^|\s)((?:[\w.-]+\/)+[\w.*-]*|\.env\b|[\w-]+\.(?:lock|sql|json|ya?ml|toml))/.exec(bare)?.[1]
      if (p) out.push({ kind: 'path', match: p })
    }
    if (out.length === 0 && COMMITS.test(bare) && /\.env\b/.test(bare)) out.push({ kind: 'command', match: 'git add .env' })
  }
  return out.length > 0 ? out : 'nothing in it names a command or a file'
}

/** The "never" rules of one instruction file. */
export function compile(text: string, file: string, root?: string): { proposals: Proposal[]; unchecked: Unchecked[] } {
  const proposals: Proposal[] = []
  const unchecked: Unchecked[] = []
  let isCode = false
  text.split(/\r?\n/).forEach((raw, i) => {
    if (/^\s*(```|~~~)/.test(raw)) isCode = !isCode
    if (isCode || /^\s*(?:#|\|)/.test(raw)) return
    for (const s of raw.replace(/\*\*/g, '').split(/(?<=[.!?])\s+(?=[A-Z`])/)) {
      const rule = s.replace(/^[\s>*+-]+|^\s*\d+[.)]\s+|\s+$/g, '')
      if (!/\b(?:never|do not|don['’]?t|must not|mustn['’]?t)\b/i.test(rule) || rule.length < 8) continue
      const source = `${file}:${i + 1}`
      const got = blocksFor(rule)
      if (typeof got === 'string') unchecked.push({ rule, source, why: got })
      else proposals.push({ rule, source, blocks: got, ...(root === undefined ? {} : { root }) })
    }
  })
  return { proposals, unchecked }
}

export function readApproved(text: unknown): Approved[] {
  if (typeof text !== 'string') return []
  try {
    const v = JSON.parse(text) as { rules?: unknown }
    return Array.isArray(v?.rules)
      ? v.rules.filter((r): r is Approved => (r?.kind === 'command' || r?.kind === 'path') && typeof r?.match === 'string' && r.match.trim() !== '' && typeof r?.rule === 'string' && typeof r?.source === 'string' && (r.root === undefined || typeof r.root === 'string'))
      : []
  } catch {
    return [] // a damaged file blocks nothing
  }
}
export const writeApproved = (rules: readonly Approved[]): string => `${JSON.stringify({ version: 1, rules }, null, 2)}\n`

const clip = (s: string): string => (s.length > 140 ? `${s.slice(0, 139)}…` : s)
const isOn = (b: Block, p: Proposal, on: readonly Approved[]): boolean => on.some(a => a.kind === b.kind && a.match === b.match && a.root === p.root)

export function compileText(files: number, proposals: readonly Proposal[], unchecked: readonly Unchecked[], on: readonly Approved[]): string {
  if (proposals.length + unchecked.length === 0) return `Read ${files} instruction ${files === 1 ? 'file' : 'files'}: no "never" or "do not" rules in them.`
  const out: string[] = []
  if (proposals.length > 0) {
    out.push('These rules can be checked before a call runs. Proposed, not active:', '')
    proposals.forEach((p, i) => {
      out.push(`${i + 1}. ${p.source}  ${clip(p.rule)}`)
      for (const b of p.blocks) out.push(`   ${isOn(b, p, on) ? '  on already:' : '+ block'} ${b.kind === 'command' ? 'command' : 'edits to'}  ${b.match}`)
    })
    out.push('', 'Read each one, then turn it on by number: /iron-rules approve 1. The rest stay off.')
  }
  if (unchecked.length > 0) out.push(...(out.length > 0 ? [''] : []), "These can't be checked on a command or a path; Claude still reads them:", ...unchecked.slice(0, 30).map(u => `- ${u.source}  ${clip(u.rule)}  [${u.why}]`), ...(unchecked.length > 30 ? [`- and ${unchecked.length - 30} more`] : []))
  return out.join('\n')
}

export const listText = (on: readonly Approved[]): string =>
  on.length === 0
    ? 'No compiled rules yet. /iron-rules compile reads the "never" rules in your CLAUDE.md and AGENTS.md and proposes blocks.'
    : [...on.map((a, i) => `${i + 1}. ${a.kind === 'command' ? 'command' : 'edits to'}  ${a.match}  (${a.source}${a.root === undefined ? ', everywhere' : ''})`), 'Take one back with /iron-rules remove <n>.'].join('\n')
