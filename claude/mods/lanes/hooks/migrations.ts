import { type SessionRecord, isLive, normPath } from './lanes.ts'

// Two branches that both add a database migration merge without a conflict and then break: two heads, two files
// with one number, or an order that differs between machines. So both sides hear of it while it is cheap to fix.

const CODE = /\.(sql|py|rb|php|[cm]?[jt]s|go|cs|java|kt|exs?|xml|ya?ml|json|toml)$/i
const FOLDER = /(^|\/)(migrations?|db\/migrate|alembic\/versions|drizzle|flyway|liquibase)\//i
/** Beside the migrations, not one of them. */
const BESIDE = /(^|\/)(tests?|__tests__|node_modules|docs?)\/|(\.|_)(test|spec)\.\w+$|(^|\/)(__init__\.py|index\.[jt]s|env\.py|migration_lock\.toml|tsconfig\.json|package\.json)$/i

export const isMigration = (rel: string) => FOLDER.test(rel) && CODE.test(rel) && !BESIDE.test(rel)

/** Commands that write a migration file themselves, so no Edit or Write call shows it. */
export const MAKES_MIGRATION =
  /\b(makemigrations|alembic\b.*\brevision|flask\s+db\s+(migrate|revision)|rails\s+g(enerate)?\s+(migration|model)|prisma\s+migrate\s+dev|drizzle-kit\s+generate|knex\b.*\bmigrate:make|typeorm\b.*\bmigration:(create|generate)|sequelize\b.*\bmigration:\w+|supabase\s+(migration\s+new|db\s+diff)|artisan\s+make:migration|dotnet\s+ef\s+migrations\s+add|goose\b.*\bcreate|migrate\s+create|dbmate\s+new|ecto\.gen\.migration|atlas\s+migrate\s+diff)/i

/** New or changed files in `git status --porcelain -z` output. */
export function changedFiles(status: string): string[] {
  const parts = status.split('\0')
  const out: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i] as string
    if (p.length < 4) continue
    if (!p.slice(0, 2).includes('D')) out.push(p.slice(3))
    if (/[RC]/.test(p.slice(0, 2))) i++ // the old name follows
  }
  return out
}

/** Lanes in other worktrees of the repo that touched a migration, each with one of those files. */
export function otherMigrations(records: readonly SessionRecord[], me: { sessionId: string; worktree: string }, now: number): { lane: SessionRecord; file: string }[] {
  return records.flatMap(r => {
    if (r.sessionId === me.sessionId || !isLive(r, now) || normPath(r.worktree) === normPath(me.worktree)) return []
    const file = Object.keys(r.files).find(isMigration)
    return file ? [{ lane: r, file }] : []
  })
}

/** In every such note, so the side that is told by the other knows it. */
export const MIGRATIONS = 'both change database migrations'

export function migrationNote(other: SessionRecord, theirs: string, mine: string): string {
  return (
    `lanes: this branch and ${other.branch} (worktree ${other.worktree}, "${other.label}") ${MIGRATIONS}: ${mine} here, ${theirs} there. ` +
    'Git will merge them without a conflict and each passes on its own, but together they can clash (two heads, one number twice, a different order). ' +
    'Agree which one lands first; the other then takes in that branch and creates its migration again on top.'
  )
}
