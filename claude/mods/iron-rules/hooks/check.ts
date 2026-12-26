// Whether a call breaks an approved block. Plain word matching on what the shell will run, never a guess.

import type { Approved } from './compile.ts'

/** The commands in a shell line, each as its words. Quotes hold words together; text inside them is never a command. */
export function commandsIn(line: string): string[][] {
  const out: string[][] = [[]]
  let word: string | undefined
  let quote = ''
  const endWord = () => {
    if (word !== undefined) out.at(-1)?.push(word)
    word = undefined
  }
  for (let i = 0; i < line.length; i++) {
    const c = line[i] ?? ''
    if (quote !== '') {
      if (c === quote) quote = ''
      else word = (word ?? '') + c
    } else if (c === '"' || c === "'") {
      quote = c
      word ??= ''
    } else if (/[;&|\n()]/.test(c)) {
      endWord()
      if (out.at(-1)?.length) out.push([])
    } else if (/\s/.test(c)) endWord()
    else word = (word ?? '') + c
  }
  endWord()
  return out.map(words => {
    let from = 0
    while (from < words.length && (/^\w+=/.test(words[from] ?? '') || /^(?:sudo|time|nohup|env|then|do|else|if|while|!|\{)$/.test(words[from] ?? '')) && words.length > from + 1) from++
    return words.slice(from)
  }).filter(w => w.length > 0)
}

const glob = (pattern: string): RegExp => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '.*')}$`, 'i')
const program = (w: string): string => w.replace(/\\/g, '/').replace(/^.*\//, '').replace(/\.(?:exe|cmd)$/i, '').toLowerCase()
const isFlag = (w: string): boolean => /^-/.test(w) && w !== '-' && w !== '--'

/** What follows the program, without git's own `-C <dir>` and `-c <setting>` in front of the subcommand. */
function argsOf(words: readonly string[]): string[] {
  let from = 1
  if (program(words[0] ?? '') === 'git') while (/^-[cC]$/.test(words[from] ?? '')) from += 2
  return words.slice(from)
}

/** `git push --force` matches that program and subcommand with that flag anywhere; `rm -rf` also matches `rm -r -f`. */
export function breaksCommand(words: readonly string[], match: string): boolean {
  const [name = '', ...want] = match.trim().split(/\s+/)
  if (program(words[0] ?? '') !== program(name)) return false
  const args = argsOf(words)
  const flags = args.filter(isFlag)
  const letters = new Set(flags.filter(f => /^-[a-z]+$/i.test(f)).flatMap(f => [...f.slice(1)]))
  const hasFlag = (f: string): boolean => flags.some(g => g === f || g.startsWith(`${f}=`)) || (/^-[a-z]+$/i.test(f) && [...f.slice(1)].every(l => letters.has(l)))
  if (!want.filter(isFlag).every(hasFlag)) return false

  const places = args.filter(a => !isFlag(a))
  let at = 0
  for (const [i, w] of want.filter(f => !isFlag(f)).entries()) {
    if (w === '*') continue
    const re = glob(w)
    const fits = (p: string): boolean => re.test(p) || (!w.includes('/') && re.test(p.replace(/^.*\//, '')))
    // The first plain word is the subcommand and has to come first: `git stash push` is no `git push`.
    const found = i === 0 && /^[\w-]+$/.test(w) ? (fits(places[0] ?? '') ? 0 : -1) : places.findIndex((p, k) => k >= at && fits(p))
    if (found < 0) return false
    at = found + 1
  }
  return true
}

const slashes = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')

/** `vendor/` covers everything below it, `.env` a file of that name anywhere, `src/gen/*.ts` that pattern. */
export function breaksPath(path: string, match: string, root: string | undefined): boolean {
  const full = slashes(path)
  const base = root === undefined ? undefined : slashes(root).toLowerCase()
  const rel = base !== undefined && full.toLowerCase().startsWith(`${base}/`) ? full.slice(base.length + 1) : full
  const m = match.replace(/\\/g, '/').replace(/^\.\//, '')
  if (/^(?:[A-Za-z]:|~|\/)/.test(m)) return glob(m.endsWith('/') ? `${m}**` : m).test(full)
  if (m.endsWith('/')) return glob(`${m}**`).test(rel) || glob(`**/${m}**`).test(rel)
  return m.includes('/') ? glob(m).test(rel) : glob(m).test(rel.replace(/^.*\//, ''))
}

export type Call = { tool: string; command?: string; path?: string }

/** The approved block a call breaks. A rule from a project counts only in that folder. */
export function broken(call: Call, approved: readonly Approved[], root: string): Approved | undefined {
  const here = slashes(root).toLowerCase()
  const mine = approved.filter(a => a.root === undefined || slashes(a.root).toLowerCase() === here)
  if (call.command !== undefined) {
    const commands = commandsIn(call.command)
    const isSudo = /(?:^|[;&|(\n]\s*)sudo\s/.test(call.command)
    return mine.find(a => a.kind === 'command' && ((a.match === 'sudo' && isSudo) || commands.some(words => breaksCommand(words, a.match))))
  }
  const path = call.path
  return path === undefined ? undefined : mine.find(a => a.kind === 'path' && breaksPath(path, a.match, root))
}

export const blockText = (a: Approved): string =>
  `iron-rules: not run. The person's rule, which they turned into a block: "${a.rule}" (${a.source}; blocked: ${a.match}). Reach the goal another way and go on. If only this will do, say so in your report: they can lift it with /iron-rules remove.`
