// Takes keys, card numbers and sign-in codes out of transcript text before it is written to disk or shown to a model. The patterns are those of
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
const BASIC = /\b(basic\s+)([A-Za-z0-9+/=]{8,})/gi
const FLAG = /((?<![\w-])--?(?:password|passwd|pass|token|secret|api-?key|access-?key|auth-?token)(?:=|\s+)["']?)(?![$<{-])[^\s"']{4,}/gi
const USER = /(\s(?:-u|--user)[= ]?["']?[^\s:"'/$]{1,64}:)(?![$<{]|\d+\b)[^\s"'@]{3,}/g

// The rest have no name beside them that gives them away, so each has a test of its own.

const CARD = /(?<![A-Za-z0-9]|\d[.-])(?:\d{4}([ \u00a0-])\d{4}\1\d{4}\1\d{4}|\d{4}([ \u00a0-])\d{6}\2\d{4,5}|\d{13,19})(?![A-Za-z0-9]|[.-]\d)/g
const CVV = /\b((?:cvv2?|cvc2?|security code)["'\\]*\s*(?:is|[:=])?\s*["'\\]*)\d{3,4}(?!\w|[.-]\d)/gi
/** What each card network's numbers start with, and how long they are. Without it, one long id in ten passes the check digit. */
const isIssued = n => /^4(?:\d{12}|\d{15}|\d{18})$|^(?:5[1-5]|2[2-7]|35|60|64|65|81|82)\d{14}$|^508\d{13}$|^3[47]\d{13}$|^3[0689]\d{12}$|^62\d{14,17}$/.test(n)
function isCard(text) {
  const n = text.replace(/\D/g, '')
  const sum = [...n].reverse().reduce((t, c, i) => t + (i % 2 ? (c * 2 > 9 ? c * 2 - 9 : c * 2) : +c), 0)
  return isIssued(n) && sum % 10 === 0 && !/^(\d)\1+$/.test(n)
}

/** Words and ids that come before a dash and a long mixed string and aren't keys. */
const NOT_KEY = /^(?:sha\d*|md5|commit|rev|ref|hash|digest|etag|uuid|id|[a-z]{0,4}msg|message|session|cse|sess|thread|chan|channel|toolu|tool|call|req|request|resp|run|job|build|task|step|trig|user|org|team|proj|prj|project|file|item|batch|agent|asst|chatcmpl|evt|event|cus|sub|price|prod|pi|ch|in|acct|dpl|deployment|index|chunk|main|disk|desk|risk|mask|flask|cache)$/i
const KEYISH = /(?:sk|pk|rk|ak|key|secret|token|pat|api|auth)$/i
const digitGroups = s => s.match(/\d+/g)?.length ?? 0

function withoutKey(run, at, all) {
  const parts = run.split(/([_-]+)/)
  for (let i = 2, from = 0; i < parts.length; from += parts[i - 2].length + parts[i - 1].length, i += 2) {
    const name = parts[i - 2]
    if (!/^[A-Za-z][A-Za-z0-9]{1,15}$/.test(name) || NOT_KEY.test(name)) continue
    const isNamed = KEYISH.test(name) && parts.slice(i).join('').length >= 16 && parts.slice(i).some(p => p.length >= 10 && /[A-Za-z]/.test(p) && /\d.*\d/.test(p))
    const isRandom = !/[/.\\]/.test(all[at - 1] ?? '') && parts[i].length >= 20 && /[a-z]/.test(parts[i]) && /[A-Z]/.test(parts[i]) && digitGroups(parts[i]) >= 2
    if (isNamed || isRandom) return `${run.slice(0, from)}[key removed]`
  }
  return run
}

const CODE = String.raw`\d{3}[ -]\d{3}|\d{4,8}|[A-Z]{1,3}-\d{4,8}|(?=[A-Z]*\d)[A-Z\d]{6,8}|(?=[A-Z-]*\d)[A-Z\d]{3,4}-[A-Z\d]{3,4}`
const word = s => s.replace(/[a-z]/g, c => `[${c}${c.toUpperCase()}]`)
const CODE_NAME = `(?:${word('otp')}|2[fF][aA]|${word('mfa')}|${word('totp')}|${word('passcode')}|(?:${['one[- ]?time', 'verification', 'security', 'login', 'log[- ]in', 'sign[- ]?in', 'auth', 'authentication', 'authenticator', 'confirmation', 'access', 'sms', 'the', 'your', 'my'].map(word).join('|')}) (?:${word('pass')})?(?:${word('code')}|${word('password')}))`
const CODE_AFTER = new RegExp(String.raw`(?<![A-Za-z0-9.])(${CODE_NAME}(?: ${word('code')})?(?=[\s"'\\*:=])["'\\*]*\s*(?:(?:is|was|[:=])\s*)?["'\\*\x60]*)(?:${CODE})(?![\w/]|[.:-]\d)`, 'g')
const CODE_BEFORE = new RegExp(String.raw`(?<![\w/]|\d[.:-])(?:${CODE})(?=["'*]* is (?:${word('your')}|${word('the')}) (?:\S+ ){0,3}?(?:${word('code')}|${word('otp')}|${word('passcode')})\b)`, 'g')

export const redact = s =>
  asInRecall(s)
    .replace(ESCAPED, '$1[key removed]')
    .replace(BASIC, (all, before, value) => (/[\d=]|[a-z][A-Z]/.test(value) ? `${before}[key removed]` : all))
    .replace(FLAG, '$1[key removed]')
    .replace(USER, '$1[key removed]')
    .replace(CARD, all => (isCard(all) ? '[card removed]' : all))
    .replace(CVV, '$1[code removed]')
    .replace(/[A-Za-z0-9_-]{20,}/g, withoutKey)
    .replace(CODE_AFTER, (all, before) => (/^(?:the|your|my) [^:=]*$/i.test(before) && !/ (?:is|was)\W*$/i.test(before) ? all : `${before}[code removed]`))
    .replace(CODE_BEFORE, '[code removed]')
    .replace(/^\s*\d{6}\s*$/, '[code removed]') // a message that is six digits and nothing else is someone answering a sign-in
