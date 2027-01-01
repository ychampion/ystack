// ystack-guards for OpenClaw: push-guard and package-bouncer, run before each shell command an agent starts, in
// OpenClaw's own tools and in the Codex and Claude runtimes that report theirs as `exec`. What a guard would ask
// about becomes one of OpenClaw's own approvals. No dependencies.
import path from 'node:path'

// OpenClaw refuses an approval whose text is longer, and the command with it.
const MAX_TEXT = 512
// Both guards at their own limit, and some. When this runs out OpenClaw blocks the command.
const TIMEOUT_MS = 45_000
const short = text => (text.length <= MAX_TEXT ? text : `${text.slice(0, MAX_TEXT - 1).replace(/\s+\S*$/, '')}…`)

const SHELL_TOOLS = new Set(['exec', 'bash', 'shell'])

// Loaded on first use: OpenClaw loads a plugin with require(), which refuses modules that await at their top level,
// as the guard scripts do when they are started on their own.
const check = async (...args) => (await import('./scripts/ask.mjs')).check(...args)

/** The folder a command without a `workdir` runs in: the session's own, else the agent's workspace. */
export async function folderOf(api, ctx) {
  const agent = api?.runtime?.agent
  const agentId = ctx?.agentId ?? 'main'
  try {
    const session = ctx?.sessionKey ? await agent?.session?.getSessionEntryAsync?.({ agentId, sessionKey: ctx.sessionKey }) : undefined
    const own = session?.execCwd ?? session?.spawnedCwd ?? session?.spawnedWorkspaceDir
    return own ?? agent?.resolveAgentWorkspaceDir?.(api.runtime.config.current(), agentId)
  } catch {
    return undefined
  }
}

export async function beforeToolCall(event, ctx, { ask = check, folder = async () => undefined } = {}) {
  // Code Mode's `exec` runs JavaScript; the shell commands it starts come through here on their own.
  if (!SHELL_TOOLS.has(event?.toolName) || event.toolKind === 'code_mode_exec') return undefined
  const params = event.params ?? {}
  const base = await folder(ctx)
  const cwd = typeof params.workdir === 'string' && params.workdir ? path.resolve(base ?? '.', params.workdir) : base
  const answer = await ask(params.command, cwd)
  if (answer?.decision === 'deny') return { block: true, blockReason: answer.reason }
  if (answer?.decision === 'ask') {
    return {
      requireApproval: {
        title: 'Check before this install',
        description: short(answer.reason),
        severity: 'warning',
        allowedDecisions: ['allow-once', 'deny'],
      },
    }
  }
  return undefined
}

export default {
  id: 'ystack-guards',
  name: 'ystack guards',
  description: 'Checks each shell command before it runs.',
  register(api) {
    api.on('before_tool_call', (event, ctx) => beforeToolCall(event, ctx, { folder: c => folderOf(api, c) }), { timeoutMs: TIMEOUT_MS })
  },
}
