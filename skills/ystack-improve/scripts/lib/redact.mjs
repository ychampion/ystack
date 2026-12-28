// Takes keys out of transcript text before it is written to disk or shown to a model. The patterns are those of
// memory-recall (claude/mods/memory-recall/hooks/history.ts); tests/improve.test.ts holds the two together. More kinds follow
// below, because commands and tool input are kept here too, not only what was said.

const SECRET =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)|\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{22,}|\b(?:sk|xai|pypi)-[A-Za-z0-9_-]{20,}|\b(?:xox[abeprs]|xapp)-[A-Za-z0-9-]{10,}|https:\/\/hooks\.slack\.com\/services\/\S+|\b(?:sk|rk|pk|whsec|gsk)_(?:(?:live|test)_)?[A-Za-z0-9+/=]{16,}|\bAIza[0-9A-Za-z_-]{35}|\bGOCSPX-[A-Za-z0-9_-]{20,}|\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*|\b(?:npm|rnd|hf|glpat|do[opr]_v1|re|figd|lin_api|shpat|AC)[_-][A-Za-z0-9_-]{20,}/g
const IN_URL = /(:\/\/[^\s:@/"'`<>]{0,64}:)(?![\[$\\{])[^\s@/"'`<>]{3,200}(?=@)/g
const BEARER = /\b(bearer\s+)(?=[^\s"'`]*\d|[^\s"'`]{24})[A-Za-z0-9+/_.~=-]{12,}/gi
const NAMED = /((password|passwd|passphrase|secret|token|api[_ -]?key|access[_ -]?key|private[_ -]?key|credential|authorization)(?:[_-][A-Za-z0-9]{1,24}){0,4}["'`]?\s*(?:[:=]|is(?=\s))\s*["'`]?)([^\s"'`,;()<>]{6,})/gi

function isValue(name, before, value) {
  if (/^(?:\[key|\{\{|\$|%|process\.|env\.|import\.|https?:|[~./\\]|[A-Za-z]:[\\/])/.test(value) || /^[\d.:%+-]+[a-z]{0,3}$/i.test(value) || /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\W*$/.test(value)) return false
  if (/\d/.test(value)) return value.length >= (/^pass/i.test(name) ? 6 : 12)
  return /^pass/i.test(name) ? /[=:]\s*["'`]?$/.test(before) && /[A-Z!@#$%^&*]/.test(value.slice(1, -1)) : /=\s*["'`]?$/.test(before) && value.length >= 20 && /[a-z][A-Z]|[A-Z][a-z]+[A-Z]/.test(value)
}

export const asInRecall = s =>
  s
    .replace(SECRET, '[key removed]')
    .replace(IN_URL, '$1[key removed]')
    .replace(BEARER, '$1[key removed]')
    .replace(NAMED, (all, before, name, value) => (isValue(name, before, value) ? `${before}[key removed]` : all))

/** The same names inside JSON inside a command: {\"password\":\"...\"}. */
const ESCAPED = /((?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|authorization)[\w-]{0,40}\\+["']\s*:\s*\\+["'])([^"'\\]{4,})/gi
const BASIC = /\b(basic\s+)[A-Za-z0-9+/=]{8,}/gi
const FLAG = /(--?(?:password|passwd|pass|token|secret|api-?key|access-?key|auth-?token)(?:=|\s+)["']?)(?![$<{-])[^\s"']{4,}/gi
const USER = /(\s(?:-u|--user)[= ]?["']?[^\s:"'/$]{1,64}:)(?![$<{]|\d+\b)[^\s"'@]{3,}/g

export const redact = s =>
  asInRecall(s)
    .replace(ESCAPED, '$1[key removed]')
    .replace(BASIC, '$1[key removed]')
    .replace(FLAG, '$1[key removed]')
    .replace(USER, '$1[key removed]')
