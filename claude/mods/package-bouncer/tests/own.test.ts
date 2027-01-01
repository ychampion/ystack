import { expect, test } from 'claude-code/testing'

import { hasOwnRegistry } from '../hooks/own.ts'

test('settings that take a package from somewhere else than the public registry, and ones that do not', async () => {
  type Case = [Parameters<typeof hasOwnRegistry>[0], string, string]
  const yes: Case[] = [
    ['npm', '@acme/ui', '@acme:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=${T}'],
    ['npm', 'ui', 'registry=https://npm.acme.dev/'],
    ['npm', 'ui', 'registry=${NPM_REGISTRY}'],
    ['npm', '@acme/ui', '[install.scopes]\n"@acme" = { token = "$T", url = "https://npm.acme.dev" }'],
    ['npm', '@acme/ui', '[install.scopes]\nacme = "https://npm.acme.dev"'],
    ['npm', 'ui', '[install]\nregistry = "https://npm.acme.dev"'],
    ['npm', 'ui', '[install]\nregistry = { url = "https://npm.acme.dev", token = "x" }'],
    ['npm', '@acme/ui', 'npmScopes:\n  acme:\n    npmAlwaysAuth: true\n    npmRegistryServer: "https://npm.acme.dev"\n'],
    ['npm', 'ui', 'npmRegistryServer: "https://npm.acme.dev"'],
    ['npm', '@acme/ui', '"@acme:registry" "https://npm.acme.dev"'],
    ['pypi', 'x', '[global]\nindex-url = https://pypi.acme.dev/simple'],
    ['pypi', 'x', '[global]\nindex-url = https://pypi.org/simple\nextra-index-url = https://u:p@pypi.acme.dev/simple'],
    ['pypi', 'x', '[[tool.uv.index]]\nname = "acme"\nurl = "https://pypi.acme.dev/simple"'],
    ['pypi', 'x', '[[tool.poetry.source]]\nname = "a"\nurl = "https://pypi.acme.dev/simple"'],
    ['pypi', 'x', 'index-url = acme=https://pypi.acme.dev/simple'],
    ['pypi', 'x', 'extra-index-url = https://pypi.org/simple https://pypi.acme.dev/simple'],
    ['pypi', 'x', '[global]\nextra-index-url =\n    https://pypi.org/simple\n    https://pypi.acme.dev/simple'],
  ]
  for (const y of yes) expect([y, hasOwnRegistry(...y)]).toEqual([y, true])
  const no: Case[] = [
    ['npm', '@other/ui', '@acme:registry=https://npm.pkg.github.com'],
    ['npm', 'ui', '@acme:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=x'],
    ['npm', 'ui', 'registry=https://registry.npmjs.org/'],
    ['npm', 'ui', '# registry=https://npm.acme.dev'],
    ['npm', '@acme/ui', 'registry = '],
    ['npm', 'ui', 'npmScopes:\n  acme:\n    npmRegistryServer: "https://npm.acme.dev"\n'],
    ['npm', '@acme/ui', '@acmex:registry=https://x.dev'],
    ['npm', '@a.c/ui', '@abc:registry=https://x.dev'],
    ['pypi', 'x', '[project.urls]\nurl = "https://github.com/x"'],
    ['pypi', 'x', '[global]\nindex-url = https://pypi.org/simple'],
    ['pypi', 'x', '[[tool.uv.index]]\nurl = "https://pypi.org/simple"\n[project.urls]\nurl = "https://x.dev"'],
    ['npm', '@acme/ui', `npmScopes:\n${Array.from({ length: 40 }, (_, n) => `  ${n ? `s${n}` : 'acme'}:\n    npmAlwaysAuth: true\n    npmAuthToken: "x"\n`).join('')}`], // and it takes no time
    ['npm', '@acme/ui', 'npmScopes:\n  other:\n    npmRegistryServer: "https://npm.acme.dev"\n  acme:\n    npmAlwaysAuth: true\n'],
  ]
  for (const y of no) expect([y, hasOwnRegistry(...y)]).toEqual([y, false])
})
