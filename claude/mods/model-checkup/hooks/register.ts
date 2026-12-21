import type { EngineInterface, Register } from 'claude-code'

import { AUDIT, isAudit, isNew, modelKey, oldPins, remember } from './checkup'

// Models reminded about (or audited), kept across sessions: each model is mentioned once, ever.
const SEEN = 'seen'
// Headless (claude -p, an SDK host): nobody sees a suggestion there, so it must not use up the one reminder.
let interactive = true

async function seen($: EngineInterface): Promise<string[]> {
  const v = await $.store.get(SEEN)
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

/** The current model is new: suggest the audit once, then remember the model. */
async function check($: EngineInterface): Promise<void> {
  const model = await $.session.model()
  const list = await seen($)
  if (!isNew(model, list)) return
  await $.store.set(SEEN, remember(model, list))
  const pins = oldPins(model, {
    ANTHROPIC_DEFAULT_OPUS_MODEL: await $.env.get('ANTHROPIC_DEFAULT_OPUS_MODEL'),
    ANTHROPIC_DEFAULT_SONNET_MODEL: await $.env.get('ANTHROPIC_DEFAULT_SONNET_MODEL'),
    CLAUDE_CODE_SUBAGENT_MODEL: await $.env.get('CLAUDE_CODE_SUBAGENT_MODEL'),
  })
  if (pins.length > 0) $.ui.toast(`Subagents have not moved to ${modelKey(model)}: ${pins.join(', ')} still names an older model. /ystack-setup can move it.`, { timeoutMs: 20_000 })
  $.ui.toast(`First time on ${modelKey(model)}: ${AUDIT} checks your CLAUDE.md, skills and agents for wording that works against it. Tab to take it.`, { timeoutMs: 12_000 })
  void $.prompt.suggest({ text: AUDIT })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    interactive = e.isInteractive
    if (interactive) void check($)
    return started
  })

  // A /model switch has no event of its own: look again when a turn ends, the moment a suggestion is shown.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (interactive && e.agentId === undefined) await check($)
    return done
  })

  // Running the audit counts: no reminder later for this model.
  on('prompt.submit', async ($, e, next) => {
    if (isAudit(e.text)) {
      const model = await $.session.model()
      await $.store.set(SEEN, remember(model, await seen($)))
    }
    return next(e)
  })
}
