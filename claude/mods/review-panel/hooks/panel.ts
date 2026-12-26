// Picks the specialist reviewers for a set of changed files.

export function pickPanel(files: readonly string[]): string[] {
  const any = (re: RegExp) => files.some(f => re.test(f))
  const panel = ['pr-review-toolkit:code-reviewer', 'pr-review-toolkit:silent-failure-hunter']
  if (any(/(\.|_)(test|spec)\.|(^|\/)tests?\//i)) panel.push('pr-review-toolkit:pr-test-analyzer')
  if (any(/\.(c|m)?tsx?$/i)) panel.push('compound-engineering:review:kieran-typescript-reviewer')
  if (any(/\.(tsx|jsx)$/i) || any(/src-tauri\//i)) panel.push('compound-engineering:review:julik-frontend-races-reviewer')
  if (any(/\.py$/i)) panel.push('compound-engineering:review:kieran-python-reviewer')
  if (any(/auth|token|secret|crypt|permission|sandbox|session|oauth|password|payment|billing/i))
    panel.push('compound-engineering:review:security-sentinel')
  if (any(/migrat|schema|\.sql$|prisma|drizzle/i)) panel.push('compound-engineering:review:data-integrity-guardian')
  return panel
}

/** --disprove: a finding counts once a fresh agent has made it happen. */
const DISPROVE = [
  'Then merge duplicates and give each remaining finding to a fresh subagent of its own (general-purpose, model "opus"), as many at once as this session allows. Give it the claim, the file:line and the diff scope, not the reviewer\'s reasoning, and this task: "Try to prove this claim wrong. Reproduce it by running code: a failing test, a script or a command, in a scratch folder or a temporary worktree, never in the working tree. Answer PROVED with the exact command and the output that shows it, or NOT PROVED with what you ran and what you saw instead."',
  'Show me only the findings that came back PROVED, ranked by severity: file:line, what goes wrong, the command that proves it with its key output line, and the fix. Rerun that command yourself when the output looks off. End with one line: how many findings were dropped and their titles, so I can ask about one. A claim no command can settle (naming, structure) is dropped too. Do not edit code unless I ask.',
]

/** --writing: which claims in a document nothing backs up. */
export function writingPrompt(paths: readonly string[]): string {
  return [
    `Check the claims in ${paths.join(', ')}. Do not edit ${paths.length === 1 ? 'it' : 'them'} unless I ask.`,
    'Give the document to one fresh subagent (general-purpose, model "opus"), without any opinion of yours, with this task: "List every statement a reader could challenge: numbers, comparisons, \'always\', \'the first\', \'users want\', cause and effect, what a product or a law does. For each one look for support in the document itself, in the files and data it points to, in this repository, and at the links it cites (open them: a link that does not say what the text says is no support). Mark it SUPPORTED with where, CONTRADICTED with what the source says, or UNSUPPORTED."',
    'Then show me only the contradicted and unsupported ones, worst first: the sentence quoted, its line, what is missing or wrong, and either the source that would settle it or a wording that is true as things stand. Opinions marked as opinions and plans marked as plans are fine. End with how many claims were checked.',
  ].join('\n')
}

export type PanelArgs = { target: string; isDisproving: boolean; isWriting: boolean }

/** The two flags can stand anywhere; the rest is the ref, the PR or the documents. */
export function parseArgs(args: string): PanelArgs {
  const words = args.trim().split(/\s+/).filter(Boolean)
  const flags = new Set(['--disprove', '--writing'])
  return { target: words.filter(w => !flags.has(w)).join(' '), isDisproving: words.includes('--disprove'), isWriting: words.includes('--writing') }
}

export function panelPrompt(scope: string, files: readonly string[], panel: readonly string[], isDisproving = false): string {
  const shown = files.slice(0, 40).join(', ') + (files.length > 40 ? `, … (${files.length} files)` : '')
  return [
    `Run the review panel on ${scope}${files.length ? ` (${shown})` : ''}.`,
    `Dispatch these reviewers in parallel in ONE message, each with model "opus" and the diff scope named: ${panel.join(', ')}.`,
    'Each writes its full findings to a file and returns the path plus its top findings.',
    ...(isDisproving ? DISPROVE : ['Then verify every finding against the code yourself (drop false positives), and report the confirmed ones ranked by severity, with file:line and the fix. Do not edit code unless I ask.']),
  ].join('\n')
}
