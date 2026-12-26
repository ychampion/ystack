// The offer to learn how a repo's app is started and tested, once per repo.

/** How a repo is started, when it can be: what a runbook would cover. */
export function startsWith(packageJson: string | undefined, names: ReadonlySet<string>): string | undefined {
  const scripts = packageJson?.match(/"scripts"\s*:\s*\{([^}]*)\}/)?.[1] ?? ''
  const script = /"(dev|start|serve|preview)"\s*:/.exec(scripts)?.[1]
  if (script) return `the ${script} script`
  for (const n of ['docker-compose.yml', 'docker-compose.yaml', 'compose.yaml', 'compose.yml', 'Procfile', 'manage.py']) if (names.has(n)) return n
  return undefined
}
export const runbookPrompt = (app: string): string =>
  `Learn to start this app and test it end to end the way a user would, then write what worked to .claude/skills/verify-${app}/SKILL.md: exact commands, ports, test login, what a healthy run looks like.`
