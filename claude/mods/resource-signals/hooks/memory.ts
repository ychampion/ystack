// Pure logic for low memory on Windows: when a failure looks like it, the one check, and what to say.
// Windows gives programs memory against a commit limit (RAM plus pagefile). When that runs out, new programs die as
// they start and hooks fail with odd exit codes, while RAM looks as it always does.

export type Memory = {
  freeGB: number
  totalGB: number
  /** A Windows service holding more than it ever should. */
  service?: { names: string[]; pid: number; gb: number }
  top: { name: string; count: number; gb: number }[]
}

/** No Windows service host normally holds this much. */
export const SERVICE_GB = 3
/** Failures come in bursts: one check per this long, however many there are. */
export const AGAIN_MS = 30 * 60_000

const SIGNS =
  /Resource temporarily unavailable|uv_spawn|spawn \S* ?(?:EAGAIN|ENOMEM|EUNKNOWN|UNKNOWN)|fork: retry|Cannot allocate memory|0xC0000142|-1073741502|0xC000012D|paging file is too small|insufficient (?:system resources|memory)/i

/** A failed command whose text says a program could not be started. */
export const isStartFailure = (text: string): boolean => SIGNS.test(text)

/**
 * One PowerShell line, single quotes only so it survives argument quoting. Lists programs only when something is wrong.
 * By full path: a bare name could start a powershell.exe lying in the project folder, and this runs unasked.
 */
export function checkArgv(lowGB: number, systemRoot = 'C:\\Windows'): string[] {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '$o=Get-CimInstance Win32_OperatingSystem -Property FreeVirtualMemory,TotalVirtualMemorySize',
    '$s=Get-Process svchost | Sort-Object PrivateMemorySize64 -Descending | Select-Object -First 1',
    '$r=@{freeKB=$o.FreeVirtualMemory;totalKB=$o.TotalVirtualMemorySize}',
    `$big=$s.PrivateMemorySize64 -gt ${SERVICE_GB}GB`,
    "if($big){$r.service=@{pid=$s.Id;bytes=$s.PrivateMemorySize64;names=@(Get-CimInstance Win32_Service -Filter ('ProcessId='+$s.Id) | ForEach-Object {$_.Name})}}",
    `if($big -or $o.FreeVirtualMemory*1KB -lt ${lowGB}GB){$r.top=@(Get-Process | Group-Object Name | ForEach-Object {@{name=$_.Name;count=$_.Count;bytes=($_.Group | Measure-Object PrivateMemorySize64 -Sum).Sum}} | Sort-Object {$_.bytes} -Descending | Select-Object -First 4)}`,
    'ConvertTo-Json $r -Compress -Depth 4',
  ].join('; ')
  return [`${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, '-NoProfile', '-NonInteractive', '-Command', script]
}

const GB = 1024 ** 3

export function readCheck(stdout: string): Memory | undefined {
  try {
    const r = JSON.parse(stdout) as {
      freeKB?: number
      totalKB?: number
      service?: { pid: number; bytes: number; names?: string[] }
      top?: { name: string; count: number; bytes: number }[]
    }
    if (typeof r.freeKB !== 'number' || typeof r.totalKB !== 'number') return undefined
    return {
      freeGB: (r.freeKB * 1024) / GB,
      totalGB: (r.totalKB * 1024) / GB,
      ...(r.service ? { service: { names: r.service.names ?? [], pid: r.service.pid, gb: r.service.bytes / GB } } : {}),
      top: (r.top ?? []).map(t => ({ name: t.name, count: t.count, gb: t.bytes / GB })),
    }
  } catch {
    return undefined
  }
}

const gb = (n: number): string => `${n.toFixed(1)} GB`

export type Warning = { person: string; claude: string }

/** What to say, or nothing when memory is normal. */
export function memoryWarning(m: Memory, lowGB: number): Warning | undefined {
  const isLow = m.freeGB < lowGB
  if (!isLow && !m.service) return undefined
  const left = `${gb(m.freeGB)} of ${gb(m.totalGB)}`
  const users = m.top.map(t => `${t.name}${t.count > 1 ? ` x${t.count}` : ''} ${gb(t.gb)}`).join(', ')
  const service = m.service ? `${m.service.names.join(' + ') || 'a Windows service'} holds ${gb(m.service.gb)}` : ''
  return {
    person: [isLow ? `Memory is low: ${left} left` : 'A Windows service is using too much memory', service || `Biggest: ${users}`].join('. ') + '. Ask Claude to fix it.',
    claude:
      `resource-signals: Windows has ${left} of memory left to give programs (commit, not RAM).` +
      (isLow ? ' When it runs out, programs and hooks fail as they start with odd exit codes; that is not a bug in them.' : '') +
      (service ? ` ${service} (pid ${m.service!.pid}), which looks like a leak; restarting that service needs admin rights and frees it.` : '') +
      (users ? ` Biggest users: ${users}.` : '') +
      ' Tell the person once, in a line, with what would free the most. Stop or restart nothing without their yes.',
  }
}

/** The check itself could not start, right after something else could not. */
export const CHECK_FAILED: Warning = {
  person: 'Programs are failing to start, even the memory check. Windows is probably out of memory: close some apps.',
  claude:
    'resource-signals: a program failed to start and so did the memory check, so Windows is probably out of commit memory. Tell the person once; closing apps or old sessions frees it. Do not debug the failed commands or hooks first.',
}
