import type { Register } from 'claude-code'

import { PUSH, isVisualRequest } from './visual'

// One note per stretch of context: it stays in the conversation, so later visual requests already have it.
let isGiven = false

export const register: Register = (on, options) => {
  if (options.enabled === false) return

  on('prompt.submit', async ($, e, next) => {
    const isPerson = e.origin.kind === 'composer' || e.origin.kind === 'bridge' || e.origin.kind === 'sdk'
    if (isGiven || !isPerson || e.command !== undefined || !isVisualRequest(e.text)) return next(e)
    isGiven = true
    return next({ ...e, context: [...(e.context ?? []), PUSH] })
  }).catch(($, e, next) => next(e))

  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    isGiven = false
    return done
  }).catch(($, e, next) => next(e))
}
