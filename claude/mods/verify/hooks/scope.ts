// What the person limited the work to, and whether they asked for a look rather than a change.

const LIMIT = /[^.\n]*\b(?:only\s+(?:edit|change|touch|modify|update)|(?:edit|change|touch|modify|update)\s+only)\b[^\n]{0,160}/i
const FILE = /[\w@./\\-]*[\w-]\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|rb|php|cs|vue|svelte|css|scss|json|ya?ml|toml|sql|sh)\b/g
const TESTY = /(\.|_)(test|spec)\.|(^|\/)test_|(^|\/)(tests?|__tests__|node_modules|dist|build|\.venv|site-packages|lib\/python[\d.]*)\//i

/** The person's own words that name the only files to change, newest first. */
export function limitOf(typed: readonly string[]): string | undefined {
  for (const t of [...typed].reverse()) {
    const m = LIMIT.exec(t)
    if (m) return m[0].trim().slice(0, 240)
  }
  return undefined
}

const base = (p: string): string => p.replace(/\\/g, '/').replace(/^.*\//, '').toLowerCase()

/** A source file a failing check names that the limit doesn't. */
export function outside(limit: string, output: string): string | undefined {
  const allowed = new Set((limit.match(FILE) ?? []).map(base))
  if (allowed.size === 0) return undefined
  // Where the error is, not every file the output lists.
  const blamed = output.split('\n').filter(l => /error|fail|exception|undefined|at |:\d+/i.test(l)).flatMap(l => l.match(FILE) ?? [])
  return [...new Set(blamed)].find(f => !allowed.has(base(f)) && !TESTY.test(f.replace(/\\/g, '/')) && !/^(package|tsconfig|pyproject|bun|Cargo)\b/i.test(base(f)))
}

export const clashNote = (limit: string, file: string): string =>
  `verify: the person set a limit: "${limit}". This failing check points at ${file.replace(/\\/g, '/').split('/').slice(-2).join('/')}, which is outside it. If passing needs a change there, don't make it and don't keep trying: finish what fits the limit, then tell the person once which file needs what change (with decision-inbox's \`ask\` if you have it) and that the check still fails until then.`

const LOOK = /^\W*(?:please\s+|can you\s+|could you\s+)?(?:review|audit|explain|describe|summari[sz]e|compare|look (?:at|into|over)|read|list|show|tell me|what|why|how|where|which|who|when|is|are|does|do|did|has|have|check (?:if|whether))\b|\bread-?only\b|\b(?:don'?t|do not|without) (?:chang|edit|modif|touch|fix)\w* (?:anything|any (?:code|files?))\b/i
const WORK = /\b(?:try|again|fix|make|build|install|deploy|run|start|set ?up|implement|add|continue)\b/i

/** They asked for a look, a review or an answer: changing nothing is the right outcome. */
export const isLookOnly = (asked: string): boolean => LOOK.test(asked) && !WORK.test(asked.slice(0, 300))

const CHANGES = /(?<![0-9&=>-])>{1,2}(?!=)\s*(?!\/dev\/|NUL\b|&)[\w"'$~./\\]|\bsed\s+(?:-\w+\s+)*-i|\bperl\s+-\w*i|\btee\b|\b(?:rm|mv|cp|mkdir|touch|chmod|kill|patch|Set-Content|Out-File|Remove-Item|Move-Item|Copy-Item|New-Item)\s|\bgit\s+(?:-\S+\s+)*(?:commit|push|checkout|restore|reset|merge|rebase|apply|stash|rm|mv|add|tag)\b|\b(?:install|add|deploy|publish|build|migrate|start|up)\b|\b(?:writeFile|appendFile)|\.write(?:_text)?\(|\bcurl\b.*\s-(?:X|d)\b/

/** A command that changes something. Running the tests during a review doesn't. */
export const isChanging = (command: string): boolean => CHANGES.test(command.replace(/=>/g, ' '))
