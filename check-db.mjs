import 'dotenv/config';
import sql from 'mssql/msnodesqlv8.js';

/*
 * Quick schema + data sanity check.
 * Tip: run in a UTF-8 console so Arabic prints correctly, e.g. PowerShell:
 *   [Console]::OutputEncoding = [Text.Encoding]::UTF8 ; node check-db.mjs
 */

new sql.ConnectionPool({
    connectionString: 'Driver={ODBC Driver 17 for SQL Server};Server=localhost;Database=TenderJoDB;Trusted_Connection=yes;'
}).connect().then(async pool => {
    for (const table of ['categories', 'sources', 'entities', 'tenders']) {
        try {
            const cols = await pool.request().query(
                `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = '${table}' ORDER BY ORDINAL_POSITION`
            );
            const cnt = await pool.request().query(`SELECT COUNT(*) AS c FROM [${table}]`);
            console.log(`\n=== ${table} (${cnt.recordset[0].c} rows) ===`);
            console.log('  columns:', cols.recordset.map(r => r.COLUMN_NAME).join(', '));
            const sample = await pool.request().query(`SELECT TOP 2 * FROM [${table}]`);
            for (const row of sample.recordset) console.log('  ', JSON.stringify(row));
        } catch (e) {
            console.error(`  ERROR on ${table}:`, e.message);
        }
    }
    process.exit(0);
}).catch(e => {
    console.error(e);
    process.exit(1);
});
