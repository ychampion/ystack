// slop-guard: the layout habits of generated app screens. Off unless `layoutRules` is on; all of them only warn.
// Each looks at the markup's structure, so it needs the file's tags, not single lines.

import { type Rule, type RuleId, hueOf, parseColor, tokensOf } from './rules.ts'

export const LAYOUT_RULES: readonly Rule[] = [
  { id: 'nested-dialog', level: 'warn', why: 'A dialog opened from a dialog leaves people two layers deep with two ways to close.', fix: 'Turn the second step into a view inside the same dialog, or give the task its own page.' },
  { id: 'badge-every-row', level: 'warn', why: 'A badge on every row marks nothing: what is on all of them stands out on none.', fix: 'Show it only for the rows that differ (failed, overdue), and plain text for the normal state.' },
  { id: 'image-no-size', level: 'warn', why: 'An image without a size makes the page jump when it loads.', fix: 'Give width and height, or an aspect ratio in the CSS.' },
  { id: 'view-link-row', level: 'warn', why: 'A row that opens only through a tiny "View" link is a small target, and people click the row or its name first.', fix: 'Make the name the link, or let the whole row open it.' },
  { id: 'mixed-loaders', level: 'warn', why: 'Several loading styles on one screen look like several unfinished screens.', fix: 'One style: a skeleton where content will be, or one spinner.' },
  { id: 'helper-every-field', level: 'warn', why: 'Help under every field is read under none, and doubles the height of the form.', fix: 'Keep it where people get stuck (a format, a consequence); clear labels do the rest.' },
  { id: 'card-in-card', level: 'warn', why: 'A card inside a card is a box in a box: two edges and two paddings that say nothing.', fix: 'One surface; divide it with spacing, a heading or a hairline.' },
  { id: 'cream-orange', level: 'warn', why: 'Cream ground with an orange or terracotta accent is the stock "warm" look of generated pages.', fix: 'Take the palette from the product or its brand; if this is the brand, say so with slop-ok.' },
]

type Tag = { name: string; attrs: string; line: number; at: number; end: number; isClose: boolean; isVoid: boolean }
const VOID = /^(img|input|br|hr|meta|link|source|area|col|embed|wbr)$/

function tagsOf(text: string): Tag[] {
  const out: Tag[] = []
  let line = 0
  let last = 0
  for (const m of text.matchAll(/<(\/?)([A-Za-z][\w.]*)((?:=>|"[^"]*"|'[^']*'|[^<>"'])*?)(\/?)>/g)) {
    const at = m.index
    for (let i = last; i < at; i++) if (text[i] === '\n') line++
    last = at
    const name = m[2] as string
    out.push({ name, attrs: m[3] ?? '', line, at, end: at + m[0].length, isClose: m[1] === '/', isVoid: m[4] === '/' || VOID.test(name) })
  }
  return out
}

/** Every opening tag with the open tags around it. Unclosed tags are dropped when a tag around them closes. */
function walk(tags: Tag[], visit: (t: Tag, around: Tag[]) => void) {
  const stack: Tag[] = []
  for (const t of tags) {
    if (t.isClose) {
      const i = stack.map(s => s.name).lastIndexOf(t.name)
      if (i >= 0) stack.length = i
      continue
    }
    visit(t, stack)
    if (!t.isVoid) stack.push(t)
  }
}

const DIALOG = /^(dialog|Dialog|Modal|AlertDialog|Sheet|Drawer)(\.Root)?$/
const CARD = /^Card(\.Root)?$/
const BADGE = /^(Badge|Chip|Tag|Pill|StatusBadge)$/
const FIELD = /^(input|select|textarea|Input|Select|Textarea|TextField|SelectTrigger)$/
const LINK = /^(a|button|Link|NavLink|Button)$/
const VIEW = /^(view|open|details|view details|see details|show)$/i

/** The callbacks of `.map(...)`, as ranges of the text. */
function maps(text: string): [number, number][] {
  const out: [number, number][] = []
  for (const m of text.matchAll(/\.map\(/g)) {
    let depth = 1
    let i = m.index + m[0].length
    for (; i < text.length && depth > 0; i++) depth += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0
    out.push([m.index, i])
  }
  return out
}

/** The component of this file around `at`, when a `.map()` draws it: its body is the row. */
function rowComponent(text: string, rows: readonly [number, number][], at: number): [number, number] | undefined {
  const start = [...text.slice(0, at).matchAll(/^(?:export\s+)?(?:default\s+)?(?:function\s+|const\s+)([A-Z]\w*)\s*(?:\(|=\s*(?:\(|\w+\s*=>|memo))/gm)].pop()
  if (!start || !rows.some(([a, b]) => new RegExp(`<${start[1]}\\b`).test(text.slice(a, b)))) return undefined
  return [start.index, at + 1]
}

export function scanLayout(text: string, isMarkup: boolean, add: (rule: RuleId, line: number, match: string, note?: string) => void) {
  creamOrange(text, add)
  if (!isMarkup) return
  const tags = tagsOf(text)
  const rows = maps(text)
  const closeOf = (t: Tag) => {
    let depth = 0
    for (const x of tags) {
      if (x.at < t.at || x.name !== t.name || x.isVoid) continue
      depth += x.isClose ? -1 : 1
      if (depth === 0) return x.at
    }
    return text.length
  }

  const isUtilityCss = tokensOf(text).filter(w => /^(p|px|py|m|mt|mb|mx|gap)-\d/.test(w)).length >= 5
  // A page that brings all its CSS and never sizes images there.
  const isWhole = /<style\b/.test(text) && !/<link\b[^>]*stylesheet|<script\b[^>]*type=["']module/.test(text) && !/\bimg\b[^{}<>]*\{/.test(text)

  walk(tags, (t, around) => {
    if (DIALOG.test(t.name) && around.some(a => DIALOG.test(a.name))) add('nested-dialog', t.line, `<${t.name}>`)
    if (CARD.test(t.name) && around.some(a => CARD.test(a.name))) add('card-in-card', t.line, `<${t.name}>`)

    // The innermost row this sits in; a condition anywhere between the row's start and the badge makes it say something.
    const row = rows.filter(([a, b]) => t.at > a && t.at < b).pop() ?? rowComponent(text, rows, t.at)
    if (row && BADGE.test(t.name) && !/&&|\?(?![.?])|\bif\b/.test(text.slice(row[0], t.at)) && !/&&|\?(?![.?])/.test(text.slice(t.end, closeOf(t)))) add('badge-every-row', t.line, `<${t.name}> in .map()`)

    if (t.name === 'img' && !/\{\s*\.\.\./.test(t.attrs)) {
      const hasSize = (/\bwidth\s*=/.test(t.attrs) && /\bheight\s*=/.test(t.attrs)) || /\bstyle\s*=/.test(t.attrs)
      const cls = /\bclass(?:Name)?\s*=/.test(t.attrs)
      const words = tokensOf(t.attrs.replace(/\b(?:src|alt|srcset|srcSet|sizes|id|loading)\s*=\s*(?:"[^"]*"|'[^']*')/g, ''))
      const isSized = words.some(w => /^(aspect-|size-)/.test(w)) || (words.some(w => /^h-(?!auto|full|fit)/.test(w)) && words.some(w => /^w-/.test(w)))
      // A class of the project's own, or one worked out in code, may hold the size.
      // Without one, the size may sit in a stylesheet this file does not show.
      const isKnown = !cls ? !/\bid\s*=/.test(t.attrs) && (isUtilityCss || isWhole) : words.length > 0 && !/class(?:Name)?\s*=\s*\{/.test(t.attrs) && words.every(w => UTILITY.test(w))
      if (!hasSize && !isSized && isKnown) add('image-no-size', t.line, '<img>')
    }

    if (row && /^(tr|TableRow|li)$/.test(t.name) && !/onClick|href|onPress/.test(t.attrs)) {
      const end = closeOf(t)
      const links = tags.filter(x => !x.isClose && x.at > t.at && x.at < end && LINK.test(x.name))
      const only = links[0]
      if (links.length === 1 && only) {
        const label = text.slice(only.end, closeOf(only)).replace(/<[^>]*>/g, '').replace(/[→›>]/g, '').trim()
        if (VIEW.test(label)) add('view-link-row', only.line, label)
      }
    }
  })

  // Loading styles, a spinning icon counted once whatever its name.
  const styles = new Map<string, Tag>()
  for (const t of tags) {
    if (t.isClose) continue
    const cls = tokensOf(t.attrs)
    const style = /Skeleton/.test(t.name) ? 'skeleton' : cls.includes('animate-pulse') ? 'pulsing block' : cls.includes('animate-spin') ? `spinning <${t.name}>` : /^(Spinner|Loader|CircularProgress|ActivityIndicator|LoadingSpinner)$/.test(t.name) ? `<${t.name}>` : undefined
    if (style && !styles.has(style)) styles.set(style, t)
  }
  const third = [...styles.values()][2]
  if (third) add('mixed-loaders', third.line, [...styles.keys()].slice(0, 4).join(', '))

  const opens = tags.filter(t => !t.isClose)
  const fields = opens.filter(t => FIELD.test(t.name) && !/type\s*=\s*["'](hidden|checkbox|radio|submit|button)/.test(t.attrs))
  const helped = fields.filter((f, i) => {
    const stop = fields[i + 1]?.at ?? text.length
    return opens.some(t => t.at > f.at && t.at < stop && t.line - f.line <= 8 && (/^(FormDescription|FieldDescription|HelperText|FormHelperText)$/.test(t.name) || (/^(p|small|span)$/.test(t.name) && tokensOf(t.attrs).some(w => /^(text-muted-foreground|help(er)?(-?text)?|hint|text-(gray|slate|zinc|neutral|stone)-[45]00)$/.test(w)))))
  })
  const last = helped[helped.length - 1]
  if (fields.length >= 4 && helped.length === fields.length && last) add('helper-every-field', last.line, `${helped.length} of ${fields.length} fields`)
}

/** Utility classes that say nothing about a size by themselves. */
const UTILITY = /^-?(rounded|object|border|shadow|opacity|m[trblxy]?-|p[trblxy]?-|w-|h-|max-|min-|block|inline|mx-|absolute|relative|inset|top|left|right|bottom|z-|bg-|transition|duration|overflow|flex|shrink|grow|self|mix|grayscale|dark:|hover:|sm:|md:|lg:|xl:|group|cursor|select|pointer)/

function creamOrange(text: string, add: (rule: RuleId, line: number, match: string) => void) {
  const COLOR = '#[0-9a-fA-F]{3,8}\\b|(?:rgba?|hsla?)\\([^)]*\\)'
  const is = (raw: string, test: (h: number, s: number, l: number) => boolean) => {
    const c = parseColor(raw)
    if (!c || c.a < 0.9) return false
    const { h, s, l } = hueOf(c)
    return test(h, s, l)
  }
  const isCream = (raw: string) => is(raw, (h, s, l) => h >= 25 && h <= 60 && s >= 0.2 && l >= 0.9 && l < 0.985)
  const isOrange = (raw: string) => is(raw, (h, s, l) => h >= 10 && h <= 36 && s >= 0.55 && l >= 0.4 && l <= 0.68)
  // The page's ground, not any light panel: the body, or a token named for it.
  const ground = [...text.matchAll(new RegExp(`(?:(?:html|body|:root)[^{}]*\\{[^}]*?background(?:-color)?|--(?:color-)?(?:bg|background|ground|paper|canvas|cream|surface|page)[\\w-]*)\\s*:\\s*(${COLOR})`, 'gi'))].find(m => isCream(m[1] ?? ''))
  const twGround = /<(?:body|main|html)\b[^>]*\bbg-(?:orange-50|amber-50|\[(#[0-9a-fA-F]{6})\])/.exec(text)
  const at = ground ? ground.index + ground[0].length - 1 : twGround && (!twGround[1] || isCream(twGround[1])) ? twGround.index : -1
  if (at < 0) return
  const accent = [...text.matchAll(new RegExp(`(?:--(?:color-)?(?:accent|primary|brand|cta|highlight|orange|terracotta|rust|clay)[\\w-]*|(?:a|button|\\.btn[\\w-]*|\\.cta[\\w-]*)[^{}]*\\{[^}]*?(?:background(?:-color)?|color))\\s*:\\s*(${COLOR})`, 'gi'))].some(m => isOrange(m[1] ?? ''))
  if (accent || /\b(?:bg|text)-orange-[56]00\b/.test(text)) add('cream-orange', text.slice(0, at).split('\n').length - 1, (ground?.[1] ?? twGround?.[0] ?? '').slice(-40))
}
