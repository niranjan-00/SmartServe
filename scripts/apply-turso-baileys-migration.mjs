/**
 * Applies every SQL migration in order to a Turso / libSQL database.
 * Safe to rerun: existing columns and indexes are skipped, while unexpected
 * failures are reported and cause a non-zero exit status.
 */
import { createClient } from '@libsql/client'
import { readdir, readFile } from 'node:fs/promises'

const url = process.env.TURSO_DATABASE_URL
const authToken = process.env.TURSO_AUTH_TOKEN
if (!url) throw new Error('Set TURSO_DATABASE_URL (and TURSO_AUTH_TOKEN for remote Turso) before running this migration')

const client = createClient(authToken ? { url, authToken } : { url })
const migrationsDir = new URL('../prisma/migrations/', import.meta.url)

function splitStatements(sql) {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean)
}

let failures = 0
const ALREADY_APPLIED = /already exists|duplicate column name/i

try {
  const folders = (await readdir(migrationsDir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

  for (const folder of folders) {
    let sql
    try {
      sql = await readFile(new URL(folder + '/migration.sql', migrationsDir), 'utf8')
    } catch {
      continue
    }

    console.log('\n== ' + folder)
    for (const statement of splitStatements(sql)) {
      try {
        const alter = statement.match(/^ALTER\s+TABLE\s+"([^"]+)"\s+ADD\s+COLUMN\s+"([^"]+)"/i)
        if (alter) {
          const table = alter[1]
          const column = alter[2]
          const columns = await client.execute('PRAGMA table_info("' + table + '")')
          if (columns.rows.some((row) => row.name === column)) {
            console.log('   skip   ' + table + '.' + column + ' already exists')
            continue
          }
        }
        await client.execute(statement)
        console.log('   applied ' + statement.replace(/\s+/g, ' ').slice(0, 90))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (ALREADY_APPLIED.test(message)) {
          console.log('   skip   ' + statement.replace(/\s+/g, ' ').slice(0, 70) + ' (already applied)')
        } else {
          failures += 1
          console.error('   FAILED ' + statement.replace(/\s+/g, ' ').slice(0, 90) + '\n          ' + message)
        }
      }
    }
  }
  console.log(failures ? '\nTurso migrations finished with ' + failures + ' failed statement(s).' : '\nTurso migrations completed.')
} finally {
  client.close()
}
process.exit(failures ? 1 : 0)
