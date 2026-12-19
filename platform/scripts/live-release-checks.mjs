// Read-only release checks for the live database (and a restored copy of it), run by the
// "Release to the live site" workflow. The repository is public, so this prints counts, migration
// names and configuration codes only: never patient data, names or connection details.
//   node scripts/live-release-checks.mjs before   -> live is still at the 1.8.0 baseline, safe to migrate
//   node scripts/live-release-checks.mjs after    -> every release migration finished; tariffs and grants in place
//   node scripts/live-release-checks.mjs compare  -> DATABASE_URL and COMPARE_DATABASE_URL hold the same data
//   node scripts/live-release-checks.mjs resume   -> a release migration was already started (for finish-migration)
//   node scripts/live-release-checks.mjs backfill -> (writes) gives visits checked in by 1.8.0 during the
//                                                    release window their clinic code; safe to repeat
import pg from "pg";
import { readdirSync, appendFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const BASELINE_MIGRATION = "20261109183000_order_price_handoff";
export const REQUIRED_TARIFFS = ["CONSULT-MEDICINE REFILL", "CONSULT-FAMILY PLANNING", "FP-IUCD-INSERTION", "FP-IUCD-REMOVAL", "FP-IMPLANT-REMOVAL"];

export function repositoryMigrations(root = path.resolve(import.meta.dirname, "..")) {
  return readdirSync(path.join(root, "prisma/migrations"), { withFileTypes: true }).filter(item => item.isDirectory()).map(item => item.name).sort();
}

/** Problems with the applied migrations: each row is { name, finished, rolledBack }. */
export function migrationProblems(applied, repository, expectedLatest) {
  const problems = [];
  const unfinished = applied.filter(row => !row.finished && !row.rolledBack).map(row => row.name);
  if (unfinished.length) problems.push(`unfinished or failed migrations: ${unfinished.join(", ")}`);
  const done = [...new Set(applied.filter(row => row.finished && !row.rolledBack).map(row => row.name))].sort();
  const unknown = done.filter(name => !repository.includes(name));
  if (unknown.length) problems.push(`migrations applied that are not in this release: ${unknown.join(", ")}`);
  const expected = repository.slice(0, repository.indexOf(expectedLatest) + 1);
  if (!repository.includes(expectedLatest)) problems.push(`expected migration ${expectedLatest} is not in this release`);
  const missing = expected.filter(name => !done.includes(name));
  if (missing.length) problems.push(`${missing.length} expected migration(s) not applied, first ${missing[0]}`);
  const beyond = done.filter(name => !expected.includes(name));
  if (beyond.length) problems.push(`migrations beyond ${expectedLatest} already applied: ${beyond.join(", ")}`);
  return problems;
}

/** finish-migration may only continue a release that migrate-and-stage started on this database. */
export function resumeProblems(applied, baseline = BASELINE_MIGRATION) {
  const started = applied.some(row => row.name > baseline);
  return started ? [] : ["no release migration has been applied yet: start with migrate-and-stage, which takes the restore point and runs the baseline checks"];
}

/** The release must talk to the database directly: a pooled (PgBouncer) address breaks migrations. */
export function addressProblems(url) {
  let host;
  try { host = new URL(url).hostname; } catch { return ["the database address is not a valid URL"]; }
  return host.includes("-pooler") ? ["the database address is the pooled one; use the direct (unpooled) address"] : [];
}

/** Problems found after the release: tariffs, clinic prices and the payer grant. */
export function provisioningProblems({ facilities, tariffs, clinicGaps, payerRoles }) {
  const problems = [];
  for (const facility of facilities)
    for (const code of REQUIRED_TARIFFS) {
      const item = tariffs.find(row => row.facility === facility && row.code === code);
      if (!item) problems.push(`facility ${facility}: tariff ${code} is missing`);
      else if (!item.active || item.currency !== "KES") problems.push(`facility ${facility}: tariff ${code} is not an active KES price`);
    }
  for (const gap of clinicGaps) problems.push(`facility ${gap.facility}: open clinic ${gap.clinic} has no active KES tariff ${gap.tariff}`);
  if (payerRoles.join(",") !== "FINANCE_MANAGER") problems.push(`payers.manage is granted to [${payerRoles.join(", ")}], expected FINANCE_MANAGER only`);
  return problems;
}

/** Tables the application deletes from in normal use (sign-outs, logins, re-priced lines, role changes). */
export const DELETING_TABLES = ["Session", "LoginThrottle", "InvoiceItem", "PatientIdentifier", "UserRole", "LaboratoryResultItem", "CareScheduleItem"];

/**
 * The restored copy against live, like for like. Live keeps changing after the dump, so every other
 * table may only have grown, and the audit chain of the copy must be exactly the start of the live
 * chain: same events up to the copy's last sequence per facility and chain version.
 * Messages carry table names only, never row counts (the logs are public).
 */
export function compareProblems(live, copy) {
  const problems = [];
  for (const [table, count] of Object.entries(copy.counts)) {
    if (!(table in live.counts)) problems.push(`${table} exists in the copy but not in live`);
    else if (count > live.counts[table] && !DELETING_TABLES.includes(table)) problems.push(`${table}: the copy has more rows than live`);
  }
  for (const table of Object.keys(live.counts)) if (!(table in copy.counts)) problems.push(`${table} is missing from the restored copy`);
  if (live.auditDigest !== copy.auditDigest) problems.push("the copy's audit chain is not the start of the live audit chain");
  return problems;
}

function checkError(message) {
  return Object.assign(new Error(message), { releaseCheck: true });
}

async function tableExists(client, table) {
  return (await client.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [`public."${table}"`])).rows[0].present;
}

async function snapshot(client, auditLimits) {
  const tables = (await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).rows.map(row => row.table_name);
  const counts = {};
  for (const table of tables) counts[table] = Number((await client.query(`SELECT count(*) FROM "${table.replaceAll('"', '""')}"`)).rows[0].count);
  // Last chain position per facility and chain version; the live digest is taken up to the copy's.
  const limits = auditLimits ?? Object.fromEntries((await client.query(`SELECT "facilityId" || '|' || "chainVersion" AS key, max(sequence)::text AS last FROM "AuditEvent" WHERE sequence IS NOT NULL GROUP BY 1`)).rows.map(row => [row.key, row.last]));
  const auditDigest = (await client.query(`SELECT md5(coalesce(string_agg(a."eventHash", ',' ORDER BY a."eventHash"), '')) AS digest FROM "AuditEvent" a
    WHERE a.sequence IS NULL OR a.sequence <= (SELECT value::bigint FROM jsonb_each_text($1::jsonb) WHERE key = a."facilityId" || '|' || a."chainVersion")`, [JSON.stringify(limits)])).rows[0].digest;
  return { counts, auditDigest, limits };
}

async function appliedMigrations(client) {
  return (await client.query(`SELECT migration_name AS name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS "rolledBack" FROM _prisma_migrations`)).rows;
}

async function before(client, repository) {
  const problems = migrationProblems(await appliedMigrations(client), repository, BASELINE_MIGRATION);
  const duplicateOrderCharges = Number((await client.query(`SELECT count(*) FROM (SELECT "orderId" FROM "InvoiceItem" WHERE "orderId" IS NOT NULL AND "serviceCode" NOT LIKE 'MED-%' GROUP BY "orderId" HAVING count(*) > 1) d`)).rows[0].count);
  const duplicateConsultations = Number((await client.query(`SELECT count(*) FROM (SELECT "invoiceId" FROM "InvoiceItem" WHERE "serviceCode" LIKE 'CONSULT-%' GROUP BY "invoiceId" HAVING count(*) > 1) d`)).rows[0].count);
  if (duplicateOrderCharges) problems.push("some orders are charged more than once: migration 20261206130000 would abort");
  if (duplicateConsultations) problems.push("some invoices carry more than one consultation fee: migration 20261206130000 would abort");
  // Allergies the new severity and substance rules would refuse could never be ended afterwards.
  const badAllergies = Number((await client.query(`SELECT count(*) FROM "Allergy" WHERE ("severity" IS NOT NULL AND "severity" NOT IN ('MILD', 'MODERATE', 'SEVERE', 'UNKNOWN')) OR length(btrim("substance")) NOT BETWEEN 2 AND 160`)).rows[0].count);
  if (badAllergies) problems.push("some allergy records break the new severity or substance rules: correct them in 1.8.0 first");
  const zeroClaimLines = await tableExists(client, "ClaimLine") ? Number((await client.query(`SELECT count(*) FROM "ClaimLine" WHERE "amount" <= 0`)).rows[0].count) : 0;
  const serverVersion = (await client.query(`SHOW server_version`)).rows[0].server_version.split(" ")[0];
  return { problems, facts: { zeroOrNegativeClaimLinesPresent: zeroClaimLines > 0, serverVersion } };
}

async function after(client, repository) {
  const latest = repository.at(-1);
  const problems = migrationProblems(await appliedMigrations(client), repository, latest);
  if (process.env.EXPECTED_MIGRATION && process.env.EXPECTED_MIGRATION !== latest) problems.push(`the release expects ${process.env.EXPECTED_MIGRATION} but its newest migration is ${latest}`);
  const facilities = (await client.query(`SELECT code FROM "Facility" ORDER BY code`)).rows.map(row => row.code);
  const tariffs = (await client.query(`SELECT f.code AS facility, c.code, c.active, c.currency FROM "CatalogItem" c JOIN "Facility" f ON f.id = c."facilityId" WHERE c.code = ANY($1)`, [REQUIRED_TARIFFS])).rows;
  const clinicGaps = (await client.query(`SELECT f.code AS facility, s.code AS clinic, s."tariffCode" AS tariff FROM "ClinicService" s JOIN "Facility" f ON f.id = s."facilityId"
    LEFT JOIN "CatalogItem" c ON c."facilityId" = s."facilityId" AND c.code = s."tariffCode"
    WHERE s.active AND s."tariffCode" IS NOT NULL AND s.code <> 'EMERGENCY' AND (c.id IS NULL OR NOT c.active OR c.currency <> 'KES') ORDER BY 1, 2`)).rows;
  const payerRoles = (await client.query(`SELECT r.code FROM "RolePermission" rp JOIN "Role" r ON r.id = rp."roleId" JOIN "Permission" p ON p.id = rp."permissionId" WHERE p.code = 'payers.manage' ORDER BY r.code`)).rows.map(row => row.code);
  problems.push(...provisioningProblems({ facilities, tariffs, clinicGaps, payerRoles }));
  return { problems, facts: { latestMigration: latest, payersManage: payerRoles } };
}

// Visits checked in on 1.8.0 between the migration and the promotion have no clinic code; the
// migration's own backfill, repeated. Only rows still without a code change.
async function backfill(client) {
  if (!(await tableExists(client, "ClinicService"))) return { problems: ["the clinic registry is not migrated yet"], facts: {} };
  const matched = await client.query(`UPDATE "Visit" v SET "clinicCode" = c."code" FROM "ClinicService" c
    WHERE c."facilityId" = v."facilityId" AND c."checkInName" = v."clinic" AND v."clinicCode" IS NULL`);
  const diabetes = await client.query(`UPDATE "Visit" SET "clinicCode" = 'DM' WHERE "clinic" = 'DM' AND "clinicCode" IS NULL`);
  return { problems: [], facts: { visitsUpdated: matched.rowCount + diabetes.rowCount > 0 } };
}

async function withClient(url, run, { direct = false } = {}) {
  if (!url) throw checkError("The database address is not set");
  if (direct) { const problems = addressProblems(url); if (problems.length) throw checkError(problems[0]); }
  const client = new pg.Client({ connectionString: url });
  // A dropped connection after connecting must not crash with server text in the public log.
  client.on("error", () => {});
  await client.connect();
  try { return await run(client); } finally { await client.end(); }
}

async function main(mode) {
  const repository = repositoryMigrations();
  let result;
  const live = { direct: true };
  if (mode === "before") result = await withClient(process.env.DATABASE_URL, client => before(client, repository), live);
  else if (mode === "after") result = await withClient(process.env.DATABASE_URL, client => after(client, repository), live);
  else if (mode === "resume") result = await withClient(process.env.DATABASE_URL, async client => ({ problems: resumeProblems(await appliedMigrations(client)), facts: {} }), live);
  else if (mode === "backfill") result = await withClient(process.env.DATABASE_URL, client => backfill(client), live);
  else if (mode === "compare") {
    const copy = await withClient(process.env.COMPARE_DATABASE_URL, client => snapshot(client));
    const current = await withClient(process.env.DATABASE_URL, client => snapshot(client, copy.limits), live);
    result = { problems: compareProblems(current, copy), facts: { tablesCompared: Object.keys(current.counts).length, auditChainMatches: current.auditDigest === copy.auditDigest } };
  } else throw checkError("Use: live-release-checks.mjs before | after | compare | resume | backfill");
  const { facts } = result;
  const report = { mode, ok: result.problems.length === 0, problems: result.problems, facts };
  console.log(JSON.stringify(report, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Release check: ${mode} — ${report.ok ? "passed" : "FAILED"}\n\n${report.problems.map(problem => `- ${problem}`).join("\n") || "No problems."}\n\n\`\`\`json\n${JSON.stringify(facts, null, 2)}\n\`\`\`\n\n`);
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(process.argv[2]); }
  catch (error) {
    // Database errors can echo connection details; print the message class only.
    // Only this script's own fixed messages are printed; anything else is reduced to its code.
    const own = error instanceof Error && error.releaseCheck;
    console.error(`Release check could not run: ${own ? error.message : error?.code ? `database error ${error.code}` : "unexpected error"}`);
    process.exitCode = 1;
  }
}
