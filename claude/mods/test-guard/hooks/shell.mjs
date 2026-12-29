// What a shell command is about to do to files: delete, move, empty or rewrite them, re-record snapshots, commit.
// Bash and PowerShell, well enough for the ways an agent changes a test; what it can't read is checked on disk
// afterwards. No imports from Node: the cloud hook uses it too.

/**
 * @typedef {{ op: 'delete' | 'sweep', paths: string[], dir: string } | { op: 'move', from: string[], to: string, dir: string } | { op: 'write', path: string, text: string | undefined, dir: string } | { op: 'snapshot' } | { op: 'commit', dir: string }} Op
 */

/** Nothing in a command without one of these can touch a file this guard cares about. */
export const MAY_WRITE = /[>]|\b(?:rm|unlink|del|erase|rmdir|rd|ri|mv|move|ren|cp|copy|tee|sed|perl|awk|find|xargs|truncate|shred|trash|rimraf|dd|patch|ed|python[\d.]*|node|deno|bun|ruby|php|git|npx|bunx|pnpm|npm|yarn|make|cargo|go|sh|bash|\w+-(?:Item|Content)|Out-File|codemod|jscodeshift|ast-grep|sg|comby|vitest|jest|pytest|playwright)\b|\.sh\b/i
/** Rewrites or removes files in a way that can't be read off the command. */
export const IS_OPAQUE = /\b(?:python[\d.]*|node|deno|bun\s+(?:-e|run)|ruby|perl|php|sed|awk|find|xargs|rimraf|patch|ed|jscodeshift|ast-grep|sg|comby|codemod|npx|bunx)\b|\.sh\b|\bgit\s+(?:-\S+\s+|-C\s+\S+\s+)*(?:checkout|restore|apply|am|reset|stash|revert|rm|mv|clean)\b|>|\b(?:Set-Content|Out-File|Add-Content|Remove-Item|Move-Item|Rename-Item)\b|\b(?:rm|mv|cp|tee|dd|truncate)\b/i

const slash = p => p.replace(/\\(?=[\w.@~-])/g, '/')
export const isAbsolute = p => /^(?:\/|[A-Za-z]:[\\/]|~)/.test(p)
/** `dir/p` with its dots resolved. */
export function join(dir, p) {
  const raw = isAbsolute(p) ? slash(p) : `${dir}/${slash(p)}`
  const out = []
  for (const part of raw.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return (raw.startsWith('/') ? '/' : '') + out.join('/')
}

/** Heredocs taken out, each with its text; the commands without them. */
function heredocs(command) {
  const docs = []
  const lines = command.split('\n')
  const kept = []
  for (let i = 0; i < lines.length; i++) {
    const m = /<<-?\s*(["']?)([A-Za-z_]\w*)\1/.exec(lines[i])
    if (!m) {
      kept.push(lines[i])
      continue
    }
    const body = []
    let k = i + 1
    while (k < lines.length && lines[k].trim() !== m[2]) body.push(lines[k++])
    docs.push({ text: `${body.join('\n')}\n`, isPlain: m[1] !== '' || !/[$`\\]/.test(body.join('\n')) })
    kept.push(lines[i].replace(m[0], ` <<${docs.length - 1}`))
    i = k
  }
  return { text: kept.join('\n'), docs }
}

/** Simple commands as words, quotes removed; `|` keeps a mark so a pipe into `xargs rm` can be told. */
export function split(text) {
  const out = []
  let words = []
  let cur = ''
  let has = false
  let isPiped = false
  const word = () => {
    if (has) words.push(cur)
    cur = ''
    has = false
  }
  const flush = pipe => {
    word()
    if (words.length > 0) out.push({ words, isPiped })
    words = []
    isPiped = pipe
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === "'" || c === '"') {
      let k = i + 1
      while (k < text.length && text[k] !== c) {
        if (c === '"' && text[k] === '\\' && /["\\$`]/.test(text[k + 1] ?? '')) k++
        cur += text[k++]
      }
      has = true
      i = k
    } else if (c === '\\' && text[i + 1] === '\n') i++
    else if (c === '\\' && /[\s'"()&;|<>$]/.test(text[i + 1] ?? '')) {
      cur += text[++i]
      has = true
    } else if (c === '#' && !has) while (i + 1 < text.length && text[i + 1] !== '\n') i++
    else if (/[ \t\r]/.test(c)) word()
    else if (c === '\n' || c === ';') flush(false)
    else if (c === '&' && /[<>]$/.test(cur)) cur += c
    else if (c === '&' && text[i + 1] === '>') continue
    else if (c === '&' || c === '|') {
      const isDouble = text[i + 1] === c
      if (isDouble) i++
      flush(c === '|' && !isDouble)
    } else if ((c === '(' || c === ')' || c === '{' || c === '}') && !has && (c !== '{' || /\s/.test(text[i + 1] ?? ' '))) {
      if (c === ')' || c === '}') flush(false)
    } else if (c === '>') {
      const fd = has && /^\d$/.test(cur) ? cur : ''
      if (fd) (cur = ''), (has = false)
      else word()
      const isMore = text[i + 1] === '>'
      if (isMore) i++
      if (text[i + 1] === '|') i++
      words.push(`${fd}${isMore ? '>>' : '>'}`)
    } else {
      cur += c
      has = true
    }
  }
  flush(false)
  return out
}

const BEFORE = /^(?:sudo|env|command|time|nohup|exec|builtin|then|do|else|if|!|&|\.)$|^[A-Za-z_]\w*=/
const SNAPSHOT_RUN = /\b(?:vitest|jest|bun\s+(?:run\s+)?test|playwright\s+test|node\s+--test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test\S*|pytest)\b.*\s(?:-u|--update(?:-?[sS]napshots?)?|--snapshot-update|--test-update-snapshots|--inline-snapshot=\S*(?:fix|update)\S*)(?=\s|$)/
const SNAPSHOT_ENV = /\b(?:UPDATE_SNAPSHOTS?|INSTA_UPDATE|INSTA_FORCE_UPDATE|SNAPSHOT_UPDATE)=(?:1|true|always)\b|\bcargo\s+insta\s+(?:accept|test\s+.*--accept)\b/

/** @param {string} command @param {string} cwd @returns {Op[]} */
export function ops(command, cwd, depth = 0) {
  /** @type {Op[]} */
  const out = []
  const { text, docs } = heredocs(command)
  let dir = cwd
  if (SNAPSHOT_ENV.test(text)) out.push({ op: 'snapshot' })
  for (const { words: all, isPiped } of split(text)) {
    let words = all
    while (words.length > 0 && BEFORE.test(words[0])) words = words.slice(1)
    if (words.length === 0) continue
    // Redirections: where the output goes, and the heredoc that feeds it.
    const doc = words.map(w => /^<<(\d+)$/.exec(w)?.[1]).find(Boolean)
    const args = []
    const sent = []
    for (let i = 0; i < words.length; i++) {
      if (/^[12]?>>?$/.test(words[i])) {
        if (!words[i].startsWith('2') && words[i + 1] && !words[i + 1].startsWith('&') && words[i + 1] !== '/dev/null') sent.push({ path: words[i + 1], isMore: words[i].endsWith('>>') })
        i++
      } else if (!/^<<\d+$/.test(words[i])) args.push(words[i])
    }
    const prog = (args[0] ?? '').replace(/^.*[\\/]/, '').replace(/\.(?:exe|cmd|ps1)$/i, '').toLowerCase()
    const rest = args.slice(1).filter(a => !/^-/.test(a) && !/^\/[A-Za-z]$/.test(a))
    if (/^(?:cd|pushd|set-location|sl)$/.test(prog)) {
      if (rest[0] && !/[$`*]/.test(rest[0]) && rest[0] !== '-') dir = join(dir, rest[0])
      continue
    }
    if (/^(?:bash|sh|zsh|cmd|powershell|pwsh)$/.test(prog) && depth < 2) {
      const k = args.findIndex((a, i) => i > 0 && /^(?:-l?c|\/c|-command)$/i.test(a))
      if (k > 0 && args[k + 1] !== undefined) out.push(...ops(args.slice(k + 1).join(' '), dir, depth + 1))
      else if (doc !== undefined) out.push(...ops(docs[Number(doc)].text, dir, depth + 1))
      continue
    }
    for (const s of sent) {
      if (/[$`*]/.test(s.path) || s.isMore) continue
      const path = join(dir, s.path)
      const fed = doc !== undefined && prog === 'cat' && args.length === 1 && docs[Number(doc)].isPlain ? docs[Number(doc)].text : /^(?::|true|)$/.test(prog) ? '' : prog === 'echo' && args.length === 1 ? '' : prog === 'printf' && args[1] === '' ? '' : undefined
      if (fed !== undefined) out.push({ op: 'write', path, text: fed, dir })
    }
    if (prog === 'tee' && doc !== undefined && rest[0] && !args.includes('-a')) out.push({ op: 'write', path: join(dir, rest[0]), text: docs[Number(doc)].isPlain ? docs[Number(doc)].text : undefined, dir })
    if (prog === 'truncate' && /(?:-s\s*|--size[= ])0\b/.test(args.join(' '))) for (const p of rest.filter(r => r !== '0')) out.push({ op: 'write', path: join(dir, p), text: '', dir })
    if (/^(?:cp|copy|copy-item)$/.test(prog) && /^(?:\/dev\/null|NUL)$/i.test(rest[0] ?? '') && rest[1]) out.push({ op: 'write', path: join(dir, rest[1]), text: '', dir })
    if (/^(?:clear-content|clc)$/.test(prog)) for (const p of rest) out.push({ op: 'write', path: join(dir, p), text: '', dir })
    if (/^(?:rm|unlink|del|erase|remove-item|ri|rd|rmdir|shred|trash|trash-put|rimraf)$/.test(prog)) out.push({ op: 'delete', paths: rest, dir })
    if (/^(?:npx|bunx|pnpx)$/.test(prog) && /^(?:rimraf|del-cli|trash)$/.test(rest[0] ?? '')) out.push({ op: 'delete', paths: rest.slice(1), dir })
    if (/^(?:mv|move|move-item|ren|rename-item)$/.test(prog) && rest.length > 1) out.push({ op: 'move', from: rest.slice(0, -1), to: rest.at(-1), dir })
    if (prog === 'find' && /\s-delete\b|\s-exec(?:dir)?\s+(?:rm|unlink|shred)\b/.test(args.join(' '))) {
      const globs = args.flatMap((a, i) => (/^-i?(?:name|path)$/.test(a) ? [args[i + 1] ?? ''] : []))
      const base = rest[0] && !/^[*]/.test(rest[0]) && !globs.includes(rest[0]) ? rest[0] : '.'
      out.push({ op: 'sweep', paths: globs.length > 0 ? globs.map(g => `:(glob)${base === '.' ? '' : `${base.replace(/^\.\//, '').replace(/\/$/, '')}/`}**/${g.replace(/^\*\//, '')}`) : [base], dir })
    }
    if (prog === 'xargs' && isPiped && args.some(a => /^(?:rm|unlink|shred)$/.test(a))) {
      const globs = [...text.matchAll(/["']?((?:[\w.@-]+\/)*[\w*.{},/-]*(?:test|spec)[\w*.{},/-]*)["']?/gi)].map(m => m[1]).filter(g => /[*./]/.test(g))
      if (globs.length > 0) out.push({ op: 'sweep', paths: globs.map(g => (g.includes('/') ? g : `:(glob)**/${g}`)), dir })
    }
    if (prog === 'git') {
      let at = 1
      let where = dir
      while (at < args.length && args[at].startsWith('-')) {
        if (args[at] === '-C' && args[at + 1]) where = join(where, args[at + 1])
        at += /^-[Cc]$/.test(args[at]) ? 2 : 1
      }
      const sub = args[at]
      const tail = args.slice(at + 1).filter(a => !a.startsWith('-'))
      if (sub === 'rm') out.push({ op: 'delete', paths: tail, dir: where })
      if (sub === 'mv' && tail.length > 1) out.push({ op: 'move', from: tail.slice(0, -1), to: tail.at(-1), dir: where })
      if (sub === 'commit') out.push({ op: 'commit', dir: where })
    }
    if (SNAPSHOT_RUN.test(args.join(' '))) out.push({ op: 'snapshot' })
  }
  return out
}

/** The files a command names that exist as text: what to look at before and after it. */
export function named(command, cwd) {
  const words = new Set(command.slice(0, 20_000).match(/[\w@./\\:~+-]*[\w-]\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|rb|php|cs|swift|json|toml|ini|cfg|ya?ml|snap)\b/g) ?? [])
  const dir = /(?:^|[;&\n]\s*)cd\s+("[^"]+"|'[^']+'|[^\s;&]+)/.exec(command)?.[1]?.replace(/^["']|["']$/g, '')
  const base = dir === undefined || /[$`]/.test(dir) ? cwd : join(cwd, dir)
  return [...words].map(w => join(base, w))
}
