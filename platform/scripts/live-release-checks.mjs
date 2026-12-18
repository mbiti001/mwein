// Read-only release checks for the live database (and a restored copy of it), run by the
// "Release to the live site" workflow. The repository is public, so this prints counts, migration
// names and configuration codes only: never patient data, names or connection details.
//   node scripts/live-release-checks.mjs before   -> live is still at the 1.8.0 baseline, safe to migrate
//   node scripts/live-release-checks.mjs after    -> every release migration finished; tariffs and grants in place
//   node scripts/live-release-checks.mjs compare  -> DATABASE_URL and COMPARE_DATABASE_URL hold the same data
import pg from "pg";
import { readdirSync, appendFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const BASELINE_MIGRATION = "20261109183000_order_price_handoff";
export const COUNTED_TABLES = ["Patient", "Visit", "Invoice", "AuditEvent"];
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

export function compareProblems(live, copy) {
  const problems = [];
  for (const table of COUNTED_TABLES)
    if (live.counts[table] !== copy.counts[table]) problems.push(`${table}: live ${live.counts[table]}, copy ${copy.counts[table]}`);
  if (live.auditDigest !== copy.auditDigest) problems.push("the audit chains differ");
  return problems;
}

async function tableExists(client, table) {
  return (await client.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [`public."${table}"`])).rows[0].present;
}

async function snapshot(client) {
  const counts = {};
  for (const table of COUNTED_TABLES) counts[table] = Number((await client.query(`SELECT count(*) FROM "${table}"`)).rows[0].count);
  const auditDigest = (await client.query(`SELECT md5(coalesce(string_agg("eventHash", ',' ORDER BY "eventHash"), '')) AS digest FROM "AuditEvent"`)).rows[0].digest;
  return { counts, auditDigest };
}

async function appliedMigrations(client) {
  return (await client.query(`SELECT migration_name AS name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS "rolledBack" FROM _prisma_migrations`)).rows;
}

async function before(client, repository) {
  const problems = migrationProblems(await appliedMigrations(client), repository, BASELINE_MIGRATION);
  const duplicateOrderCharges = Number((await client.query(`SELECT count(*) FROM (SELECT "orderId" FROM "InvoiceItem" WHERE "orderId" IS NOT NULL AND "serviceCode" NOT LIKE 'MED-%' GROUP BY "orderId" HAVING count(*) > 1) d`)).rows[0].count);
  const duplicateConsultations = Number((await client.query(`SELECT count(*) FROM (SELECT "invoiceId" FROM "InvoiceItem" WHERE "serviceCode" LIKE 'CONSULT-%' GROUP BY "invoiceId" HAVING count(*) > 1) d`)).rows[0].count);
  if (duplicateOrderCharges) problems.push(`${duplicateOrderCharges} order(s) charged more than once: migration 20261206130000 would abort`);
  if (duplicateConsultations) problems.push(`${duplicateConsultations} invoice(s) with more than one consultation fee: migration 20261206130000 would abort`);
  const zeroClaimLines = await tableExists(client, "ClaimLine") ? Number((await client.query(`SELECT count(*) FROM "ClaimLine" WHERE "amount" <= 0`)).rows[0].count) : 0;
  return { problems, facts: { duplicateOrderCharges, duplicateConsultations, zeroOrNegativeClaimLines: zeroClaimLines, ...(await snapshot(client)) } };
}

async function after(client, repository) {
  const latest = repository.at(-1);
  const problems = migrationProblems(await appliedMigrations(client), repository, latest);
  const facilities = (await client.query(`SELECT code FROM "Facility" ORDER BY code`)).rows.map(row => row.code);
  const tariffs = (await client.query(`SELECT f.code AS facility, c.code, c.active, c.currency FROM "CatalogItem" c JOIN "Facility" f ON f.id = c."facilityId" WHERE c.code = ANY($1)`, [REQUIRED_TARIFFS])).rows;
  const clinicGaps = (await client.query(`SELECT f.code AS facility, s.code AS clinic, s."tariffCode" AS tariff FROM "ClinicService" s JOIN "Facility" f ON f.id = s."facilityId"
    LEFT JOIN "CatalogItem" c ON c."facilityId" = s."facilityId" AND c.code = s."tariffCode"
    WHERE s.active AND s."tariffCode" IS NOT NULL AND s.code <> 'EMERGENCY' AND (c.id IS NULL OR NOT c.active OR c.currency <> 'KES') ORDER BY 1, 2`)).rows;
  const payerRoles = (await client.query(`SELECT r.code FROM "RolePermission" rp JOIN "Role" r ON r.id = rp."roleId" JOIN "Permission" p ON p.id = rp."permissionId" WHERE p.code = 'payers.manage' ORDER BY r.code`)).rows.map(row => row.code);
  problems.push(...provisioningProblems({ facilities, tariffs, clinicGaps, payerRoles }));
  return { problems, facts: { latestMigration: latest, facilities: facilities.length, payersManage: payerRoles, ...(await snapshot(client)) } };
}

async function withClient(url, run) {
  if (!url) throw new Error("The database address is not set");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try { return await run(client); } finally { await client.end(); }
}

async function main(mode) {
  const repository = repositoryMigrations();
  let result;
  if (mode === "before") result = await withClient(process.env.DATABASE_URL, client => before(client, repository));
  else if (mode === "after") result = await withClient(process.env.DATABASE_URL, client => after(client, repository));
  else if (mode === "compare") {
    const live = await withClient(process.env.DATABASE_URL, snapshot);
    const copy = await withClient(process.env.COMPARE_DATABASE_URL, snapshot);
    result = { problems: compareProblems(live, copy), facts: { live: live.counts, copy: copy.counts, auditMatches: live.auditDigest === copy.auditDigest } };
  } else throw new Error("Use: live-release-checks.mjs before | after | compare");
  const facts = JSON.parse(JSON.stringify(result.facts, (key, value) => key === "auditDigest" ? `${value.slice(0, 12)}…` : value));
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
    console.error(`Release check could not run: ${error?.code ? `database error ${error.code}` : error?.message ?? "error"}`);
    process.exitCode = 1;
  }
}
