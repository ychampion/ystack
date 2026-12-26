import type { EngineInterface } from 'claude-code'

let sh: string | undefined

/** A POSIX shell: on Windows the one Git brings (a plain `bash` there may be WSL's, which sees other processes). */
export async function findSh($: EngineInterface): Promise<{ sh: string; isWindows: boolean } | undefined> {
  const isWindows = (await $.env.get('OS')) === 'Windows_NT'
  if (!isWindows) return { sh: 'sh', isWindows }
  if (sh === undefined) {
    const r = await $.process.run(['git', '--exec-path'], { timeoutMs: 5000 }).catch(() => undefined)
    const root = /^(.*?)\/(?:mingw64|mingw32|clangarm64|usr)\/libexec\/git-core\s*$/.exec((r?.stdout ?? '').replace(/\\/g, '/'))?.[1]
    if (root === undefined) return undefined
    sh = `${root}/bin/sh.exe`
  }
  return { sh, isWindows }
}
