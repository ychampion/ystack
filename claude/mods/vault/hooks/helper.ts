// The `vault-key NAME` helper: prints a saved key from inside a command. The mod sets VAULT_NAME_i and
// VAULT_SLOT_i only while a command that names the key runs, so the command text Claude wrote is exactly the
// text that runs. Auto mode reviews that text before any hook sees it, so a hook must not change it.

import type { EngineInterface } from 'claude-code'

import type { Platform } from './keychain.ts'

export const HELPER = 'vault-key'

/** The shell form Claude writes, the same in Bash and PowerShell: `"$(vault-key NAME)"`. */
export const helperRef = (name: string) => `$(${HELPER} ${name})`

/** POSIX sh (Git Bash, Linux, macOS). Slot numbers are digits, so the evals expand nothing else. */
export const HELPER_SH = `#!/bin/sh
# vault-key NAME: prints a saved key while a command the vault mod is running names it. Installed by the vault mod.
name=$1
i=0
while [ "$i" -lt 16 ]; do
  eval "n=\\\${VAULT_NAME_$i-}"
  if [ -n "$name" ] && [ "$n" = "$name" ]; then
    eval "printf '%s' \\"\\\${VAULT_SLOT_$i-}\\""
    exit 0
  fi
  i=$((i + 1))
done
echo "vault-key: no key named '$name' was passed to this command. Write \\$(vault-key NAME) in the command itself, NAME as saved (/vault list)." >&2
exit 1
`

/** PowerShell (runs in the calling session, so `$(vault-key NAME)` returns the string as it is). */
export const HELPER_PS1 = `# vault-key NAME: prints a saved key while a command the vault mod is running names it. Installed by the vault mod.
param([string]$Name)
for ($i = 0; $i -lt 16; $i++) {
  if ($Name -and [Environment]::GetEnvironmentVariable("VAULT_NAME_$i") -ceq $Name) {
    return [Environment]::GetEnvironmentVariable("VAULT_SLOT_$i")
  }
}
[Console]::Error.WriteLine("vault-key: no key named '$Name' was passed to this command. Write \`$(vault-key NAME) in the command itself, NAME as saved (/vault list).")
exit 1
`

/** Where the helper goes: a folder that is on PATH by convention on every platform. */
export const helperDir = (p: Platform) => (p.os === 'windows' ? `${p.home}\\.local\\bin` : `${p.home}/.local/bin`)

const NAMES = [HELPER, `${HELPER}.ps1`, `${HELPER}.cmd`, `${HELPER}.bat`, `${HELPER}.exe`, `${HELPER}.com`]

/** The helper files the mod owns, with the text each must hold. */
export function helperFiles(p: Platform): [string, string][] {
  const dir = helperDir(p)
  const win = p.os === 'windows'
  const sep = win ? '\\' : '/'
  const files: [string, string][] = [[`${dir}${sep}${HELPER}`, HELPER_SH]]
  if (win) files.push([`${dir}${sep}${HELPER}.ps1`, HELPER_PS1])
  return files
}

const norm = (p: Platform, s: string) =>
  p.os === 'windows' ? s.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase() : s.replace(/\/+$/, '')

/**
 * Checked before every call that passes a key: the helper holds exactly the mod's text (restored if it was
 * changed), and no other `vault-key` on PATH (or in ~/bin, which Git Bash searches first) could run in its
 * place. Answers why the call must be refused, or undefined when all is well.
 */
export async function checkHelper($: EngineInterface, p: Platform): Promise<string | undefined> {
  for (const [path, text] of helperFiles(p)) {
    if ((await $.fs.read(path).catch(() => undefined)) === text) continue
    await $.fs.write(path, text).catch(() => undefined)
    if ((await $.fs.read(path).catch(() => undefined)) !== text) return `the vault-key helper at ${path} is missing or changed and could not be restored`
  }
  const win = p.os === 'windows'
  const sep = win ? '\\' : '/'
  // A relative PATH entry is searched from whatever folder the command is in, which no check here can
  // follow: refuse. Windows skips empty entries (a trailing ';'); on Linux and macOS an empty one is the
  // current folder.
  const absolute = (d: string) => (win ? /^([a-z]:)?[\\/]/i.test(d) : d.startsWith('/'))
  const dirs = ((await $.env.get('PATH')) ?? '').split(win ? ';' : ':').filter(d => !(win && d === ''))
  const relative = dirs.find(d => !absolute(d))
  if (relative !== undefined) return `PATH has the relative entry '${relative}', so another vault-key could run in place of the helper; remove it from PATH`
  dirs.push(win ? `${p.home}\\bin` : `${p.home}/bin`, helperDir(p))
  const owned = new Set(helperFiles(p).map(([path]) => norm(p, path)))
  const seen = new Set<string>()
  for (const raw of dirs) {
    const key = norm(p, raw)
    if (seen.has(key)) continue
    seen.add(key)
    const d = raw.replace(/[\\/]+$/, '')
    for (const n of NAMES) {
      const path = `${d}${sep}${n}`
      if (owned.has(norm(p, path))) continue // the helper's own folder: every other name is an impostor
      if (await $.fs.exists(path).catch(() => false)) return `another ${n} at ${path} could run in place of the vault's helper; remove it`
    }
  }
  return undefined
}

/** True when a path names a vault-key file in the helper's folder (spelled any way; callers fold it). */
export function isHelperPath(p: Platform, folded: (raw: string) => string, raw: string): boolean {
  const target = folded(raw)
  const dir = folded(helperDir(p))
  const cut = target.lastIndexOf('/')
  const base = target.slice(cut + 1).toLowerCase()
  return target.slice(0, cut) === dir && base.startsWith(HELPER)
}

/** Writes the helper into ~/.local/bin when it is missing or stale, and puts that folder on PATH if it is not. */
export async function installHelper($: EngineInterface, p: Platform): Promise<void> {
  const dir = helperDir(p)
  const win = p.os === 'windows'
  if (win) {
    await $.process.run(
      [p.powershell, '-NoProfile', '-NonInteractive', '-Command', `[IO.Directory]::CreateDirectory('${dir.replace(/'/g, "''")}') | Out-Null`],
      { timeoutMs: 15_000 },
    )
  } else {
    await $.process.run(['mkdir', '-p', dir], { timeoutMs: 5_000 })
  }
  for (const [path, text] of helperFiles(p)) {
    const now = await $.fs.read(path).catch(() => undefined)
    if (now !== text) await $.fs.write(path, text)
  }
  if (!win) await $.process.run(['chmod', '755', `${dir}/${HELPER}`], { timeoutMs: 5_000 })
  const path = await $.env.get('PATH')
  if (path === undefined) return
  const listSep = win ? ';' : ':'
  if (!path.split(listSep).some(d => norm(p, d) === norm(p, dir))) await $.env.set('PATH', `${dir}${listSep}${path}`)
}
