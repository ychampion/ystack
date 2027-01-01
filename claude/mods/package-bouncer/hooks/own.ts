// Registries of the project's own. A private package isn't on the public one, which doesn't make its name made up.

import type { Ecosystem } from './parse.ts'

const PUBLIC = /^https?:\/\/(?:[^/@]*@)?(?:registry\.npmjs\.org|registry\.npmjs\.com|registry\.yarnpkg\.com|pypi\.org|pypi\.python\.org|files\.pythonhosted\.org)(?:[:/]|$)/i
/** Whether a setting's value names an address other than the public registry; `${VAR}` counts, since it is somebody's. */
const isElsewhere = (value: string): boolean => (value.match(/(?:https?:\/\/|\$\{)[^\s"'#,}\]]+/g) ?? []).some(u => !PUBLIC.test(u))

/** Where each package manager reads its registries: files in the project folder and the home folder, and variables. */
export const OWN_FILES: Partial<Record<Ecosystem, { project: string[]; home: string[]; env: string[] }>> = {
  npm: { project: ['.npmrc', 'bunfig.toml', '.yarnrc.yml', '.yarnrc'], home: ['.npmrc', '.bunfig.toml', '.yarnrc.yml', '.yarnrc'], env: ['npm_config_registry', 'NPM_CONFIG_REGISTRY', 'YARN_NPM_REGISTRY_SERVER'] },
  pypi: { project: ['uv.toml', 'pyproject.toml', 'pip.conf'], home: ['.config/pip/pip.conf', '.pip/pip.conf', 'pip/pip.ini', '.config/uv/uv.toml'], env: ['PIP_INDEX_URL', 'PIP_EXTRA_INDEX_URL', 'UV_INDEX', 'UV_INDEX_URL', 'UV_DEFAULT_INDEX', 'UV_EXTRA_INDEX_URL'] },
}

const indent = (line: string): number => line.length - line.trimStart().length

/** Whether these settings take this package from somewhere else than the public registry. Read line by line. */
export function hasOwnRegistry(ecosystem: Ecosystem, name: string, settings: string): boolean {
  const scope = name.startsWith('@') ? name.slice(1, name.indexOf('/')).toLowerCase() : undefined
  let table = '' // the TOML table or the YAML scope the line stands in
  let depth = 0
  let list = false // the lines under a pip setting that goes on
  for (const line of settings.split(/\r?\n/)) {
    if (/^\s*(?:[#;].*)?$/.test(line)) continue
    const head = /^\s*\[+([^\]]+)\]+\s*$/.exec(line)
    if (head) {
      table = (head[1] as string).trim().toLowerCase()
      list = false
      continue
    }
    if (list && indent(line) > 0 && !line.includes('=')) {
      if (isElsewhere(line)) return true
      continue
    }
    const [, key = '', value = ''] = /^\s*["']?([^"'\s=:]+(?::registry)?)["']?\s*(?:[=:]|\s(?=["']?https?:))\s*(.*)$/.exec(line) ?? []
    const k = key.toLowerCase().replace(/^@/, '')
    if (ecosystem === 'pypi') {
      list = k === 'index-url' || k === 'extra-index-url'
      if (list && isElsewhere(value)) return true
      if (k === 'url' && /^(?:index|tool\.(?:uv\.index|poetry\.source|pdm\.source))$/.test(table) && isElsewhere(value)) return true
      continue
    }
    // .yarnrc.yml: npmScopes, then a scope, then its settings.
    if (value === '' && indent(line) > 0) {
      table = `scope ${k}`
      depth = indent(line)
      continue
    }
    if (table.startsWith('scope ') && indent(line) <= depth) table = ''
    const isMine = k === 'registry' || (scope !== undefined && (k === `${scope}:registry` || (k === scope && table === 'install.scopes') || (k === 'npmregistryserver' && table === `scope ${scope}`))) || (k === 'npmregistryserver' && indent(line) === 0)
    if (isMine && isElsewhere(value)) return true
  }
  return false
}
