import { exec, execFile } from 'child_process'

export function run(userArg: string) {
  // ruleid: shell-string-from-variable-ts
  exec(`ls ${userArg}`)
  // ok: shell-string-from-variable-ts
  exec("ls -la")
  // ok: shell-string-from-variable-ts
  execFile("ls", ["-la", userArg])
}
