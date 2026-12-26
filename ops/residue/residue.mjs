#!/usr/bin/env node
// The same tool as /residue in the vault mod, for running by hand or from a timer. One copy: the mod's.
import { main } from '../../claude/mods/vault/scripts/residue.mjs'

process.exitCode = main(process.argv.slice(2))
