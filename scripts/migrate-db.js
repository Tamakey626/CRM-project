#!/usr/bin/env node
/**
 * Pre-deploy schema migration for PostgreSQL.
 *
 * `cds deploy` evolves the schema from the model stored in the `cds_model`
 * table, but refuses lossy changes (dropped tables/columns) with
 * "Dropping elements is not supported". This script runs before `cds deploy`:
 *
 *   - no lossy changes          -> does nothing, `cds deploy` handles the rest;
 *   - only allowed lossy changes -> applies the whole delta and updates `cds_model`
 *                                  in ONE transaction, so `cds deploy` has nothing
 *                                  left to evolve (or everything is rolled back);
 *   - unexpected lossy changes  -> aborts without touching the database.
 *
 * DATA_MIGRATIONS run once, in the same transaction, together with the schema change
 * they belong to (e.g. filling a newly added column).
 *
 * Usage (inside the app image):
 *   node scripts/migrate-db.js          apply
 *   node scripts/migrate-db.js --dry    print the SQL, change nothing
 *
 * Take a DB backup before running it (the deploy workflow does).
 */
const { env } = process

// Same mapping as the `command` of app-dev/app-prod in docker-compose.yml
env.CDS_ENV ??= 'production'
if (env.POSTGRES_DB) env.CDS_REQUIRES_DB_CREDENTIALS_DATABASE ??= env.POSTGRES_DB
if (env.POSTGRES_USER) env.CDS_REQUIRES_DB_CREDENTIALS_USER ??= env.POSTGRES_USER
if (env.POSTGRES_PASSWORD) env.CDS_REQUIRES_DB_CREDENTIALS_PASSWORD ??= env.POSTGRES_PASSWORD

const cds = require('@sap/cds')
const LOG = cds.log('migrate-db')

// Lossy statements that were reviewed and are expected. Anything else aborts the migration.
const ALLOWED_LOSSY = [
    // main -> dev (2026-09): obsolete allocation entities removed (commit 8d4ec62)
    'DROP TABLE my_hrms_EmployeeAllocations',
    'DROP TABLE my_hrms_AllocationWarnings',
    'DROP TABLE my_hrms_ProductionCalendar',
    // main -> dev (2026-09): parserCell removed, department moved from Employees to Positions
    'ALTER TABLE my_hrms_Positions DROP parserCell',
    'ALTER TABLE my_hrms_Employees DROP department',
    'ALTER TABLE HRService_Positions_drafts DROP parserCell',
    'ALTER TABLE HRService_Candidates_drafts DROP department',
    'ALTER TABLE HRService_Projects_drafts DROP isGiveAccessEnabled',
]

// One-off data fixes, applied in the same transaction when the delta contains `when`
const DATA_MIGRATIONS = [
    // main -> dev (2026-09): fill the new Positions.department the way new positions get it
    // (PositionDepartments by title, case-insensitive), preferring the entry whose default
    // department matches the position's current departmentConfig. Drafts too, otherwise
    // activating an open draft would reset the value to NULL.
    ...['my_hrms_Positions', 'HRService_Positions_drafts'].map(table => ({
        name: `${table}.department_ID backfill`,
        when: new RegExp(`^ALTER TABLE ${table} ADD department_ID\\b`),
        sql: `UPDATE ${table} AS p SET department_ID = (
                SELECT pd.ID FROM my_hrms_PositionDepartments AS pd
                WHERE lower(trim(pd.positionTitle)) = lower(trim(p.title))
                ORDER BY (pd.defaultDepartment_ID = p.departmentConfig_ID) DESC NULLS LAST,
                         (pd.positionTitle = p.title) DESC, pd.createdAt NULLS LAST, pd.ID
                LIMIT 1)
            WHERE p.department_ID IS NULL AND EXISTS (
                SELECT 1 FROM my_hrms_PositionDepartments AS pd
                WHERE lower(trim(pd.positionTitle)) = lower(trim(p.title)))`,
    })),
]

const normalize = sql => sql
    .split('\n').filter(line => !line.trim().startsWith('--')).join(' ')
    .replace(/\s+/g, ' ').replace(/;\s*$/, '').trim()

const isLossy = sql => /^--\s*\[WARNING\]/m.test(sql)

async function main() {
    const dry = process.argv.includes('--dry')
    const db = await cds.connect.to('db')
    if (db.kind !== 'postgres') throw new Error(`Only PostgreSQL is supported, got '${db.kind}'`)

    const [tableExists] = await db.run(
        `SELECT 1 FROM pg_tables WHERE tablename = 'cds_model' AND schemaname = current_schema()`
    )
    if (!tableExists) {
        LOG.info('No cds_model table - fresh database, cds deploy will create the schema')
        return
    }
    const [{ csn: prior } = {}] = await db.run('SELECT csn FROM cds_model')
    if (!prior) {
        LOG.info('cds_model is empty - nothing to compare against, leaving it to cds deploy')
        return
    }

    // Same model and exclusions as `cds deploy`
    const model = await cds.load(cds.resolve('*', false)).then(cds.minify)
    cds.deploy.exclude_external_entities_in(model)

    // `script: true` turns "not supported" errors for lossy changes into warnings;
    // the compiler insists on `dry: true` with it - it only renders SQL, execution is ours
    const { afterImage, drops, createsAndAlters } = cds.compile.to.sql.delta(
        model, { ...db.options, script: true, dry: true, messages: [] }, prior
    )
    const statements = [...drops, ...createsAndAlters]
    const lossy = statements.filter(isLossy).map(normalize)
    const dataMigrations = DATA_MIGRATIONS.filter(m => statements.some(sql => m.when.test(normalize(sql))))

    if (!lossy.length && !dataMigrations.length) {
        LOG.info(`No lossy changes (${statements.length} statements) - cds deploy will apply them itself`)
        return
    }

    const unexpected = lossy.filter(sql => !ALLOWED_LOSSY.includes(sql))
    if (unexpected.length) {
        throw new Error(
            'Unexpected lossy schema changes, nothing was applied. Review them and add to ALLOWED_LOSSY:\n  ' +
            unexpected.join('\n  ')
        )
    }

    LOG.info(`Applying ${statements.length} statements, ${lossy.length} of them lossy:\n  ${lossy.join('\n  ')}`)
    if (dataMigrations.length) LOG.info(`Data migrations: ${dataMigrations.map(m => m.name).join(', ')}`)
    if (dry) {
        console.log([...statements, ...dataMigrations.map(m => `-- ${m.name}\n${m.sql};`)].join('\n\n'))
        LOG.info('--dry: nothing was applied')
        return
    }

    await db.tx(async tx => {
        await tx.run(`SET LOCAL lock_timeout = '30s'`)
        for (const sql of statements) {
            LOG.debug(sql)
            await tx.run(sql)
        }
        for (const m of dataMigrations) {
            const rows = await tx.run(m.sql)
            LOG.info(`${m.name}: ${rows?.changes ?? rows} rows updated`)
        }
        await tx.run('UPDATE cds_model SET csn = ?', JSON.stringify(afterImage))
    })
    LOG.info('Migration applied, cds_model updated')
}

main()
    .then(() => cds.disconnect?.())
    .then(() => process.exit(0))
    .catch(err => {
        LOG.error('Migration failed:', err.message || err)
        process.exit(1)
    })
