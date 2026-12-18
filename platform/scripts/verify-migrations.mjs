import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsRoot = path.join(root, "prisma", "migrations");
const migrations = (await readdir(migrationsRoot, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const db = new PGlite();
await db.waitReady;

for (const migration of migrations) {
  const sql = await readFile(path.join(migrationsRoot, migration, "migration.sql"), "utf8");
  await db.transaction(async (tx) => {
    await tx.exec(sql);
  });
  console.log(`applied ${migration}`);
}

// A database upgraded from 1.8.0 may already hold KES 0.00 claim lines (an Emergency
// consultation claimed with the rest of the visit). Every later migration must apply over
// them, and new zero lines must still be refused.
{
  const legacy = new PGlite();
  await legacy.waitReady;
  const baseline = "20261109183000_order_price_handoff";
  for (const migration of migrations) {
    await legacy.exec(await readFile(path.join(migrationsRoot, migration, "migration.sql"), "utf8"));
    if (migration !== baseline) continue;
    await legacy.exec(`
      INSERT INTO "Facility" ("id", "code", "name", "updatedAt") VALUES ('a0000000-0000-4000-8000-000000000001', 'LEG', 'Legacy facility', CURRENT_TIMESTAMP);
      INSERT INTO "User" ("id", "facilityId", "email", "displayName", "passwordHash", "updatedAt") VALUES ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'legacy@example.test', 'Legacy biller', 'not-a-real-hash', CURRENT_TIMESTAMP);
      INSERT INTO "Patient" ("id", "facilityId", "patientNumber", "fullName", "normalizedName", "sexAtBirth", "updatedAt") VALUES ('a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'LEG-1', 'Synthetic Legacy', 'synthetic legacy', 'FEMALE', CURRENT_TIMESTAMP);
      INSERT INTO "Visit" ("id", "facilityId", "patientId", "visitNumber", "clinic", "visitType", "reason", "updatedAt") VALUES ('a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', 'LEG-V1', 'Emergency', 'EMERGENCY', 'Synthetic emergency', CURRENT_TIMESTAMP);
      INSERT INTO "Invoice" ("id", "patientId", "visitId", "invoiceNumber", "updatedAt") VALUES ('a0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000004', 'LEG-INV', CURRENT_TIMESTAMP);
      INSERT INTO "InvoiceItem" ("id", "invoiceId", "serviceCode", "description", "quantity", "unitPrice") VALUES
        ('a0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000005', 'CONSULT-EMERGENCY', 'Emergency consultation', 1, 0),
        ('a0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000005', 'LAB-HB', 'Haemoglobin', 1, 300);
      INSERT INTO "Claim" ("id", "invoiceId", "createdById", "payer", "memberNumber", "claimNumber", "amount", "status", "updatedAt") VALUES ('a0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000002', 'SHA', 'SYN-LEG', 'LEG-CLM-1', 300, 'SUBMITTED', CURRENT_TIMESTAMP);
      INSERT INTO "ClaimLine" ("id", "claimId", "invoiceItemId", "amount") VALUES
        (gen_random_uuid(), 'a0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000006', 0),
        (gen_random_uuid(), 'a0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000007', 300);
    `);
  }
  const kept = (await legacy.query(`SELECT count(*)::int AS n FROM "ClaimLine" WHERE "amount" = 0`)).rows[0].n;
  if (kept !== 1) throw new Error("A legacy zero-amount claim line was not kept through the upgrade");
  let refused = false;
  try {
    await legacy.exec(`INSERT INTO "InvoiceItem" ("id", "invoiceId", "serviceCode", "description", "quantity", "unitPrice") VALUES ('a0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000005', 'LAB-FBC', 'Full blood count', 1, 0)`);
    await legacy.exec(`INSERT INTO "Claim" ("id", "invoiceId", "createdById", "payer", "memberNumber", "claimNumber", "amount", "status", "updatedAt") VALUES ('a0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000002', 'SHA', 'SYN-LEG', 'LEG-CLM-2', 0, 'DRAFT', CURRENT_TIMESTAMP)`);
    await legacy.exec(`INSERT INTO "ClaimLine" ("id", "claimId", "invoiceItemId", "amount") VALUES (gen_random_uuid(), 'a0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000009', 0)`);
  } catch (error) {
    refused = /ClaimLine_amounts_check/.test(String(error?.message));
    if (!refused) throw error;
  }
  if (!refused) throw new Error("A new zero-amount claim line was accepted after the upgrade");
  await legacy.close();
  console.log("verified the upgrade from 1.8.0 keeps legacy zero-amount claim lines and still refuses new ones");
}

const requiredTables = [
  "PregnancyNewborn",
  "PncContact",
  "PregnancyEpisode",
  "AncContact",
  "ClinicService",
  "InvoiceDiscount",
  "ServicePointRevision",
  "DiagnosticReview",
  "GoodsReceipt",
  "PaymentRequest",
  "ClinicDocument",
  "MeasuredVitals",
  "SurveillanceRecord",
  "SurveillanceEntry",
  "LocalReportRevision",
  "Facility",
  "Patient",
  "Visit",
  "Encounter",
  "ClinicalOrder",
  "Referral",
  "ReferralAttachment",
  "ReferralAcknowledgement",
  "Stocktake",
  "StocktakeLine",
  "AccountingJournal",
  "AccountingJournalLine",
  "AuditChainHead",
  "LoginThrottle",
  "UserMfa",
  "GovernanceEvidence",
  "PatientProblem",
  "ServicePointControl",
  "ReminderDelivery",
  "MedicationSafetyRule",
  "MedicationSafetyAssessment",
  "ExternalIdentity",
  "IdentityRoleMapping",
  "AiGeneration",
  "CashierShift",
  "OperationsEvidence",
  "AncAdmissionEvidence",
];
const tableResult = await db.query(
  "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
);
const tables = new Set(tableResult.rows.map((row) => row.tablename));
const missingTables = requiredTables.filter((table) => !tables.has(table));
if (missingTables.length) throw new Error(`Missing migrated tables: ${missingTables.join(", ")}`);

const triggerResult = await db.query(
  `SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname IN (
    'ReferralAttachment_immutable',
    'ReferralAcknowledgement_immutable',
    'AuditEvent_immutable',
    'MedicationSafetyAssessment_immutable',
    'AncAdmissionEvidence_immutable',
    'GoodsReceipt_immutable'
  ) ORDER BY tgname`,
);
if (triggerResult.rows.length !== 6)
  throw new Error(`Expected 6 immutable record triggers, found ${triggerResult.rows.length}`);

await db.exec(`
  INSERT INTO "Facility" ("id", "code", "name", "updatedAt")
  VALUES ('11111111-1111-4111-8111-111111111111', 'MMS', 'Migration Test Facility', CURRENT_TIMESTAMP);
  INSERT INTO "User" ("id", "facilityId", "email", "displayName", "passwordHash", "updatedAt")
  VALUES ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'counter@example.test', 'Migration Counter', 'not-a-real-hash', CURRENT_TIMESTAMP);
  INSERT INTO "Store" ("id", "facilityId", "code", "name")
  VALUES ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'MAIN', 'Main pharmacy');
  INSERT INTO "Stocktake" ("id", "facilityId", "storeId", "stocktakeNumber", "openedById")
  VALUES ('44444444-4444-4444-8444-444444444444', '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', 'MMS-STK-2026-000001', '22222222-2222-4222-8222-222222222222');
`);

let activeStocktakeConstraintHeld = false;
try {
  await db.exec(`
    INSERT INTO "Stocktake" ("id", "facilityId", "storeId", "stocktakeNumber", "openedById")
    VALUES ('55555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', 'MMS-STK-2026-000002', '22222222-2222-4222-8222-222222222222');
  `);
} catch (error) {
  activeStocktakeConstraintHeld = String(error).includes("Stocktake_one_active_per_store");
}
if (!activeStocktakeConstraintHeld)
  throw new Error("The one-active-stocktake-per-store constraint did not reject a second open count");

await db.exec(`
  INSERT INTO "CashierShift" ("id", "facilityId", "cashierId", "openingFloat")
  VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 1000);
`);
let activeCashierShiftConstraintHeld = false;
try {
  await db.exec(`
    INSERT INTO "CashierShift" ("id", "facilityId", "cashierId", "openingFloat")
    VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 500);
  `);
} catch (error) {
  activeCashierShiftConstraintHeld = String(error).includes("CashierShift_cashier_active_key");
}
if (!activeCashierShiftConstraintHeld)
  throw new Error("The one-active-cashier-shift constraint did not reject a second open shift");

await db.exec(`
  INSERT INTO "AuditEvent" (
    "id", "facilityId", "userId", "chainVersion", "sequence", "action", "entityType", "entityId", "previousEventHash", "eventHash"
  ) VALUES (
    '99999999-9999-4999-8999-999999999999', '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222', 2, 1, 'MIGRATION_SMOKE', 'Migration', 'smoke', 'GENESIS', 'migration-smoke-hash'
  );
`);
let auditImmutabilityHeld = false;
try {
  await db.exec(`UPDATE "AuditEvent" SET "reason" = 'tampered' WHERE "id" = '99999999-9999-4999-8999-999999999999'`);
} catch (error) {
  auditImmutabilityHeld = String(error).includes("immutable");
}
if (!auditImmutabilityHeld) throw new Error("The audit immutability trigger allowed an update");

await db.exec(`
  INSERT INTO "AccountingJournal" ("id", "facilityId", "entryNumber", "sourceType", "sourceId", "description", "postedById")
  VALUES ('66666666-6666-4666-8666-666666666666', '11111111-1111-4111-8111-111111111111', 'INV-SMOKE', 'MIGRATION_SMOKE', 'smoke-1', 'Balanced-entry smoke test', '22222222-2222-4222-8222-222222222222');
  INSERT INTO "AccountingJournalLine" ("id", "journalId", "accountCode", "accountName", "debit", "credit") VALUES
    ('77777777-7777-4777-8777-777777777777', '66666666-6666-4666-8666-666666666666', '1300', 'Pharmacy inventory', 100, 0),
    ('88888888-8888-4888-8888-888888888888', '66666666-6666-4666-8666-666666666666', '2105', 'Goods received not invoiced', 0, 100);
`);
const balanceResult = await db.query(
  `SELECT SUM("debit")::text AS debit, SUM("credit")::text AS credit
   FROM "AccountingJournalLine" WHERE "journalId" = '66666666-6666-4666-8666-666666666666'`,
);
if (balanceResult.rows[0]?.debit !== balanceResult.rows[0]?.credit)
  throw new Error("Migration smoke journal is not balanced");

// Protect approved reporting snapshots even when writes bypass the application.
await db.exec(`
  INSERT INTO "User" ("id", "facilityId", "email", "displayName", "passwordHash", "updatedAt")
  VALUES ('22222222-2222-4222-8222-222222222223', '11111111-1111-4111-8111-111111111111', 'reviewer@example.test', 'Independent reviewer', 'not-a-real-hash', CURRENT_TIMESTAMP);
  INSERT INTO "LocalReportRevision" ("id", "facilityId", "familyId", "month", "payload", "payloadHash", "preparedById", "contributorIds", "status", "reviewedById", "reviewedAt", "updatedAt")
  VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaac', '2026-09', '{}', 'synthetic-hash', '22222222-2222-4222-8222-222222222222', ARRAY['22222222-2222-4222-8222-222222222222']::uuid[], 'APPROVED', '22222222-2222-4222-8222-222222222223', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
`);
for (const statement of [
  `UPDATE "LocalReportRevision" SET "payload" = '{"tampered":true}' WHERE "id" = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab'`,
  `DELETE FROM "LocalReportRevision" WHERE "id" = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab'`,
]) {
  let rejected = false;
  try { await db.exec(statement); } catch (error) { rejected = String(error).includes("immutable"); }
  if (!rejected) throw new Error("Approved reporting history could be changed");
}

await db.exec(`
  INSERT INTO "SurveillanceRecord" ("id", "facilityId", "details", "updatedAt")
  VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaadd', '11111111-1111-4111-8111-111111111111', '{}', CURRENT_TIMESTAMP);
  INSERT INTO "SurveillanceEntry" ("id", "recordId", "version", "actorId", "action", "reason", "snapshot", "snapshotHash")
  VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaade', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaadd', 1, '22222222-2222-4222-8222-222222222222', 'CREATE', 'Synthetic capture', '{}', 'synthetic-hash');
`);
for (const statement of [
  `UPDATE "SurveillanceEntry" SET "reason" = 'tampered' WHERE "id" = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaade'`,
  `DELETE FROM "SurveillanceEntry" WHERE "id" = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaade'`,
]) {
  let rejected = false;
  try { await db.exec(statement); } catch (error) { rejected = String(error).includes("immutable"); }
  if (!rejected) throw new Error("Surveillance history could be changed");
}

// Measurements remain attributable even when writes bypass the application.
await db.exec(`
  INSERT INTO "Patient" ("id", "facilityId", "patientNumber", "fullName", "normalizedName", "sexAtBirth", "updatedAt")
  VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '11111111-1111-4111-8111-111111111111', 'VITALS-SMOKE', 'Synthetic Measurement', 'synthetic measurement', 'MALE', CURRENT_TIMESTAMP);
  INSERT INTO "Visit" ("id", "facilityId", "patientId", "visitNumber", "clinic", "visitType", "reason", "updatedAt")
  VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'VITALS-SMOKE', 'General', 'OUTPATIENT', 'Synthetic verification', CURRENT_TIMESTAMP);
  INSERT INTO "MeasuredVitals" ("id", "visitId", "recordedById", "measuredAt", "values")
  VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', CURRENT_TIMESTAMP, '{"temperatureC":37}');
`);
for (const statement of [
  `UPDATE "MeasuredVitals" SET "values" = '{}' WHERE "id" = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3'`,
  `DELETE FROM "MeasuredVitals" WHERE "id" = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3'`,
]) {
  let rejected = false;
  try { await db.exec(statement); } catch (error) { rejected = String(error).includes("immutable"); }
  if (!rejected) throw new Error("Measured vitals history could be changed");
}

// Document signatures are complete and signed originals remain immutable.
await db.exec(`INSERT INTO "ClinicDocument" ("id", "facilityId", "kind", "reference", "payload", "context", "authorId", "signerRoles", "updatedAt") VALUES ('cccccccc-cccc-4ccc-8ccc-ccccccccccc1', '11111111-1111-4111-8111-111111111111', 'DELIVERY', 'DOCUMENT-SMOKE', '{}', '{}', '22222222-2222-4222-8222-222222222222', ARRAY[]::text[], CURRENT_TIMESTAMP)`);
let incompleteRejected = false;
try { await db.exec(`UPDATE "ClinicDocument" SET "status" = 'SIGNED' WHERE "reference" = 'DOCUMENT-SMOKE'`); } catch { incompleteRejected = true; }
if (!incompleteRejected) throw new Error("Unsigned document could be marked signed");
await db.exec(`UPDATE "ClinicDocument" SET "status" = 'SIGNED', "signedById" = '22222222-2222-4222-8222-222222222222', "signedAt" = CURRENT_TIMESTAMP, "signerName" = 'Synthetic signer', "signerSessionId" = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2', "contentHash" = repeat('a',64) WHERE "reference" = 'DOCUMENT-SMOKE'`);
for (const statement of [
  `UPDATE "ClinicDocument" SET "payload" = '{"tampered":true}' WHERE "reference" = 'DOCUMENT-SMOKE'`,
  `UPDATE "ClinicDocument" SET "status" = 'DRAFT' WHERE "reference" = 'DOCUMENT-SMOKE'`,
  `DELETE FROM "ClinicDocument" WHERE "reference" = 'DOCUMENT-SMOKE'`,
]) {
  let rejected = false;
  try { await db.exec(statement); } catch (error) { rejected = String(error).includes("immutable"); }
  if (!rejected) throw new Error("Signed clinic document could be changed");
}

// Delivery evidence cannot be attached to an open/unprepared request. Historical
// completed requests remain valid without fabricated retrospective evidence.
await db.exec(`INSERT INTO "DataSubjectRequest" ("id", "facilityId", "patientId", "type", "details", "dueAt", "createdById", "updatedById", "updatedAt") VALUES ('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', '11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'ACCESS', 'Synthetic rights constraint check', CURRENT_TIMESTAMP, '22222222-2222-4222-8222-222222222222', '22222222-2222-4222-8222-222222222222', CURRENT_TIMESTAMP)`);
for (const [set, constraint] of [
  [`"responsePreparedAt" = CURRENT_TIMESTAMP`, "DataSubjectRequest_response_pair_check"],
  [`"deliveryEvidence" = '{}'::jsonb`, "DataSubjectRequest_delivery_check"],
  [`"identityVerification" = '{}'::jsonb`, "DataSubjectRequest_identity_evidence_check"],
  [`"identityVerification" = '[]'::jsonb`, "DataSubjectRequest_identity_evidence_check"],
  [`"status" = 'COMPLETED', "completedAt" = CURRENT_TIMESTAMP, "deliveryEvidence" = '[]'::jsonb`, "DataSubjectRequest_delivery_check"],
]) {
  let rejected = false;
  try { await db.exec(`UPDATE "DataSubjectRequest" SET ${set} WHERE id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'`); } catch (error) { rejected = String(error).includes(constraint); }
  if (!rejected) throw new Error(`Missing rights evidence constraint: ${constraint}`);
}
await db.exec(`UPDATE "DataSubjectRequest" SET "status" = 'COMPLETED', "completedAt" = CURRENT_TIMESTAMP WHERE id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'`);
const rightsIdentity={version:1,requestId:'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',patientId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',facilityId:'11111111-1111-4111-8111-111111111111',requestType:'ACCESS',requestKey:'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',requesterKind:'AUTHORIZED_REPRESENTATIVE',requesterReference:'synthetic-representative',identityEvidenceReference:'synthetic-identity',relationship:'guardian',authorityEvidenceReference:'synthetic-authority',authorizationScope:'PATIENT_RECORD_EXPORT',scopeSummary:'Entire synthetic available patient record',attested:true,verifiedById:'22222222-2222-4222-8222-222222222222',verifiedByName:'Synthetic DPO',verifiedAt:new Date().toISOString()};
for(const invalid of [{...rightsIdentity,patientId:'other'},{...rightsIdentity,authorityEvidenceReference:null},{...rightsIdentity,attested:false}]) {
 let rejected=false;try{await db.query('UPDATE "DataSubjectRequest" SET "identityVerification"=$1::jsonb WHERE id=$2',[JSON.stringify(invalid),rightsIdentity.requestId]);}catch(error){rejected=String(error).includes('identity_evidence_check');}if(!rejected)throw new Error('Invalid identity evidence accepted');
}
await db.query('UPDATE "DataSubjectRequest" SET "identityVerification"=$1::jsonb WHERE id=$2',[JSON.stringify(rightsIdentity),rightsIdentity.requestId]);
for(const statement of [`UPDATE "DataSubjectRequest" SET "identityVerification"=NULL WHERE id=$1`,`UPDATE "DataSubjectRequest" SET "dueAt"=CURRENT_TIMESTAMP+INTERVAL '1 day' WHERE id=$1`,`DELETE FROM "DataSubjectRequest" WHERE id=$1`]) {
 let rejected=false;try{await db.query(statement,[rightsIdentity.requestId]);}catch(error){rejected=String(error).includes('immutable');}if(!rejected)throw new Error('Retained identity evidence or original deadline was mutable');
}

await db.exec(`
  INSERT INTO "ClinicalOrder" ("id", "visitId", "orderedById", "type", "displayName")
  VALUES ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'LABORATORY', 'Synthetic review');
  INSERT INTO "DiagnosticReview" ("id", "orderId", "actorId", "sequence", "action", "note", "requestKey", "requestHash")
  VALUES ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', '22222222-2222-4222-8222-222222222222', 1, 'CLAIM', 'Synthetic ownership', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3', 'hash');
`);
for (const statement of [
  `UPDATE "DiagnosticReview" SET "note" = 'tampered'`,
  `DELETE FROM "DiagnosticReview"`,
  `INSERT INTO "DiagnosticReview" ("id", "orderId", "actorId", "sequence", "action", "note", "requestKey", "requestHash") VALUES ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', '22222222-2222-4222-8222-222222222222', 2, 'ACKNOWLEDGE', 'Missing report evidence', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5', 'hash')`,
]) {
  let rejected = false;
  try { await db.exec(statement); } catch { rejected = true; }
  if (!rejected) throw new Error("Diagnostic review evidence constraint failed");
}
const acknowledgementInsert = sequence => `INSERT INTO "DiagnosticReview" ("id", "orderId", "actorId", "sequence", "action", "note", "resultId", "verifiedAt", "requestKey", "requestHash") VALUES (gen_random_uuid(), 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', '22222222-2222-4222-8222-222222222222', ${sequence}, 'ACKNOWLEDGE', 'Synthetic review and next steps', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee6', CURRENT_TIMESTAMP, gen_random_uuid(), 'hash')`;
await db.exec(acknowledgementInsert(2));
let repeatedAcknowledgementRejected = false;
try { await db.exec(acknowledgementInsert(3)); } catch { repeatedAcknowledgementRejected = true; }
if (!repeatedAcknowledgementRejected) throw new Error("Duplicate diagnostic acknowledgement was accepted");
console.log(`verified ${migrations.length} migrations, ${requiredTables.length} required tables, immutable triggers, stocktake and cashier-shift uniqueness, rights and diagnostic-review evidence constraints, and balanced journal constraints`);
// Draft edits must not change allocated references or durable retry receipts.
await db.exec(`INSERT INTO "ClinicDocument" ("id", "facilityId", "kind", "reference", "payload", "context", "authorId", "signerRoles", "updatedAt", "creationKey", "creationHash") VALUES ('cccccccc-cccc-4ccc-8ccc-ccccccccccc3', '11111111-1111-4111-8111-111111111111', 'DELIVERY', 'TEST-DELIVERY-2026-000001', '{}', '{}', '22222222-2222-4222-8222-222222222222', ARRAY[]::text[], CURRENT_TIMESTAMP, 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4', repeat('b',64))`);
for (const statement of [
  `UPDATE "ClinicDocument" SET "reference"='renumbered' WHERE "reference"='TEST-DELIVERY-2026-000001'`,
  `UPDATE "ClinicDocument" SET "creationHash"=repeat('c',64) WHERE "reference"='TEST-DELIVERY-2026-000001'`,
  `UPDATE "ClinicDocument" SET "creationKey"=NULL, "creationHash"=NULL WHERE "reference"='TEST-DELIVERY-2026-000001'`,
]) {
  let rejected = false;
  try { await db.exec(statement); } catch (error) { rejected = String(error).includes("immutable"); }
  if (!rejected) throw new Error("Draft reference or creation receipt could be reassigned");
}
for (const [key, hash, reference] of [
  [`'cccccccc-cccc-4ccc-8ccc-ccccccccccc4'`, `repeat('b',64)`, "TEST-DELIVERY-2026-000002"],
  ["NULL", `repeat('b',64)`, "TEST-DELIVERY-2026-000003"],
  [`'cccccccc-cccc-4ccc-8ccc-ccccccccccc5'`, "NULL", "TEST-DELIVERY-2026-000004"],
  [`'cccccccc-cccc-4ccc-8ccc-ccccccccccc5'`, "'invalid'", "TEST-DELIVERY-2026-000005"],
]) {
  let rejected = false;
  try { await db.exec(`INSERT INTO "ClinicDocument" ("id", "facilityId", "kind", "reference", "payload", "context", "authorId", "signerRoles", "updatedAt", "creationKey", "creationHash") VALUES ('cccccccc-cccc-4ccc-8ccc-ccccccccccc6', '11111111-1111-4111-8111-111111111111', 'DELIVERY', '${reference}', '{}', '{}', '22222222-2222-4222-8222-222222222222', ARRAY[]::text[], CURRENT_TIMESTAMP, ${key}, ${hash})`); } catch { rejected = true; }
  if (!rejected) throw new Error("Duplicate or malformed creation receipt was accepted");
}
console.log("verified immutable document references, receipt pairing and replay-key uniqueness");
// One visit, one charge per service: order and consultation charges, outstanding test requests and claim lines cannot repeat.
const expectRejected = async (statement, message) => {
  let rejected = false;
  try { await db.exec(statement); } catch { rejected = true; }
  if (!rejected) throw new Error(message);
};
await db.exec(`
  INSERT INTO "Invoice" ("id", "patientId", "visitId", "invoiceNumber", "updatedAt")
  VALUES ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c101', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'SINGLE-CHARGE-INV', CURRENT_TIMESTAMP);
  INSERT INTO "InvoiceItem" ("id", "invoiceId", "serviceCode", "description", "quantity", "unitPrice")
  VALUES ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c102', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c101', 'CONSULT-GENERAL', 'General consultation', 1, 500);
  INSERT INTO "ClinicalOrder" ("id", "visitId", "orderedById", "type", "displayName")
  VALUES ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c103', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'LABORATORY', 'Synthetic haemoglobin'),
         ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c104', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'LABORATORY', 'Synthetic haemoglobin again'),
         ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c105', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'MEDICATION', 'Synthetic medicine');
  INSERT INTO "LaboratoryOrder" ("id", "orderId", "testCode", "specimenType") VALUES ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c106', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c103', 'HB', 'BLOOD');
  INSERT INTO "InvoiceItem" ("id", "invoiceId", "orderId", "serviceCode", "description", "quantity", "unitPrice")
  VALUES ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c107', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c101', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c103', 'LAB-HB', 'Haemoglobin', 1, 300),
         (gen_random_uuid(), 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c101', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c105', 'MED-PCM', 'Paracetamol first supply', 10, 2),
         (gen_random_uuid(), 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c101', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c105', 'MED-PCM', 'Paracetamol second supply', 5, 2);
`);
await expectRejected(`INSERT INTO "InvoiceItem" ("id", "invoiceId", "serviceCode", "description", "quantity", "unitPrice") VALUES (gen_random_uuid(), 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c101', 'CONSULT-GENERAL', 'Second consultation fee', 1, 500)`, "A visit accepted a second consultation fee");
await expectRejected(`INSERT INTO "InvoiceItem" ("id", "invoiceId", "orderId", "serviceCode", "description", "quantity", "unitPrice") VALUES (gen_random_uuid(), 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c101', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c103', 'LAB-HB', 'Haemoglobin again', 1, 300)`, "A laboratory order was charged twice");
await expectRejected(`INSERT INTO "LaboratoryOrder" ("id", "orderId", "testCode", "specimenType") VALUES (gen_random_uuid(), 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c104', 'hb', 'BLOOD')`, "The same test was requested twice while the first was outstanding");
await db.exec(`UPDATE "ClinicalOrder" SET "status" = 'COMPLETED', "completedAt" = CURRENT_TIMESTAMP WHERE "id" = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c103'`);
await db.exec(`INSERT INTO "LaboratoryOrder" ("id", "orderId", "testCode", "specimenType") VALUES (gen_random_uuid(), 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c104', 'HB', 'BLOOD')`);
await db.exec(`
  INSERT INTO "Claim" ("id", "invoiceId", "createdById", "payer", "memberNumber", "claimNumber", "amount", "status", "updatedAt")
  VALUES ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c110', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c101', '22222222-2222-4222-8222-222222222222', 'SHA', 'SYN-1', 'SINGLE-CLAIM-1', 300, 'DRAFT', CURRENT_TIMESTAMP),
         ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c111', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c101', '22222222-2222-4222-8222-222222222222', 'PRIVATE', 'SYN-2', 'SINGLE-CLAIM-2', 300, 'DRAFT', CURRENT_TIMESTAMP);
  INSERT INTO "ClaimLine" ("id", "claimId", "invoiceItemId", "amount") VALUES (gen_random_uuid(), 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c110', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c107', 300);
`);
await expectRejected(`INSERT INTO "ClaimLine" ("id", "claimId", "invoiceItemId", "amount") VALUES (gen_random_uuid(), 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c111', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c107', 300)`, "One charge was placed on two active claims");
await db.exec(`UPDATE "Claim" SET "status" = 'REJECTED' WHERE "id" = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c110'`);
await db.exec(`INSERT INTO "ClaimLine" ("id", "claimId", "invoiceItemId", "amount") VALUES (gen_random_uuid(), 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c111', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c107', 300)`);
await expectRejected(`UPDATE "Claim" SET "status" = 'DRAFT' WHERE "id" = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c110'`, "A rejected claim was reactivated while its charge sat on another active claim");
console.log("verified single charge per order and consultation, no duplicate outstanding test request, and one active claim per charge");
// ePrescription fields: refill count range, refill date only with refills, a reason when generic substitution is refused.
await db.exec(`INSERT INTO "ClinicalOrder" ("id", "visitId", "orderedById", "type", "displayName", "priority")
  VALUES ('c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c201', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'MEDICATION', 'Synthetic metformin', 'URGENT'),
         ('c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c202', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'MEDICATION', 'Synthetic amlodipine', 'ROUTINE')`);
const rxInsert = (orderId, extra = "", values = "") => `INSERT INTO "Prescription" ("id", "orderId", "medicineCode", "dose", "route", "frequency", "quantity", "instructions"${extra}) VALUES (gen_random_uuid(), '${orderId}', 'SYN-MED', '1 tablet', 'Oral', 'Twice daily', 60, 'Synthetic instructions'${values})`;
await db.exec(rxInsert('c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c201', ', "refillsAllowed", "earliestRefillDate", "substitutionAllowed", "substitutionReason", "additionalInstructionCodes"', ", 2, CURRENT_DATE + 25, false, 'Synthetic narrow therapeutic index', ARRAY['TAKE-WITH-OR-AFTER-FOOD','SWALLOW-WHOLE']"));
const savedRx = await db.query(`SELECT "refillsAllowed", "substitutionAllowed", "additionalInstructionCodes" FROM "Prescription" WHERE "orderId" = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c201'`);
if (savedRx.rows[0].refillsAllowed !== 2 || savedRx.rows[0].substitutionAllowed !== false || savedRx.rows[0].additionalInstructionCodes.length !== 2) throw new Error("ePrescription fields were not stored");
await expectRejected(rxInsert('c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c202', ', "refillsAllowed"', ', -1'), "A negative refill count was accepted");
await expectRejected(rxInsert('c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c202', ', "earliestRefillDate"', ', CURRENT_DATE'), "A refill date was accepted without refills");
await expectRejected(rxInsert('c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c202', ', "substitutionAllowed"', ', false'), "Generic substitution was refused without a reason");
await db.exec(rxInsert('c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c202'));
const defaultRx = await db.query(`SELECT "refillsAllowed", "substitutionAllowed", "additionalInstructionCodes" FROM "Prescription" WHERE "orderId" = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c202'`);
if (defaultRx.rows[0].refillsAllowed !== 0 || defaultRx.rows[0].substitutionAllowed !== true || defaultRx.rows[0].additionalInstructionCodes.length !== 0) throw new Error("ePrescription defaults are wrong");
console.log("verified ePrescription refill, substitution and coded-instruction columns");
// Refills: each refill number once per original, refills grant no further refills, shape is all-or-nothing.
await db.exec(`INSERT INTO "ClinicalOrder" ("id", "visitId", "orderedById", "type", "displayName")
  VALUES ('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c301', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'MEDICATION', 'Synthetic refill one'),
         ('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c302', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'MEDICATION', 'Synthetic refill duplicate'),
         ('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c303', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'MEDICATION', 'Synthetic refill bad shape')`);
const original = (await db.query(`SELECT "id" FROM "Prescription" WHERE "orderId" = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c201'`)).rows[0].id;
await db.exec(rxInsert('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c301', ', "refillOfId", "refillNumber"', `, '${original}', 1`));
await expectRejected(rxInsert('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c302', ', "refillOfId", "refillNumber"', `, '${original}', 1`), "The same refill number was issued twice");
await expectRejected(rxInsert('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c303', ', "refillOfId"', `, '${original}'`), "A refill was stored without its number");
await expectRejected(rxInsert('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c303', ', "refillOfId", "refillNumber", "refillsAllowed"', `, '${original}', 2, 1`), "A refill granted further refills");
await expectRejected(`DELETE FROM "Prescription" WHERE "id" = '${original}'`, "An original prescription with refills was deleted");
console.log("verified refill numbering, shape and original-prescription protection");
// Refill expiry and minimum gap: only with refills, sane interval, expiry not before start or earliest refill.
await db.exec(`INSERT INTO "ClinicalOrder" ("id", "visitId", "orderedById", "type", "displayName")
  VALUES ('c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c401', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'MEDICATION', 'Synthetic limited refills'),
         ('c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c402', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'MEDICATION', 'Synthetic bad limits')`);
await db.exec(rxInsert('c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c401', ', "refillsAllowed", "earliestRefillDate", "refillValidUntil", "refillIntervalDays"', ', 2, CURRENT_DATE + 20, CURRENT_DATE + 90, 28'));
const limitsCase = 'c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c402';
await expectRejected(rxInsert(limitsCase, ', "refillValidUntil"', ', CURRENT_DATE + 30'), "Refill expiry was stored without refills");
await expectRejected(rxInsert(limitsCase, ', "refillsAllowed", "refillIntervalDays"', ', 1, 0'), "A zero-day refill gap was accepted");
await expectRejected(rxInsert(limitsCase, ', "refillsAllowed", "refillValidUntil"', ', 1, CURRENT_DATE - 1'), "Refills expired before the prescription started");
await expectRejected(rxInsert(limitsCase, ', "refillsAllowed", "earliestRefillDate", "refillValidUntil"', ', 1, CURRENT_DATE + 40, CURRENT_DATE + 30'), "The earliest refill date fell after refill expiry");
console.log("verified refill expiry and minimum-gap limits");
// Refill appointments: refill clinic only, one open appointment per prescription, history kept.
const refillRx = (await db.query(`SELECT "id" FROM "Prescription" WHERE "orderId" = 'c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c401'`)).rows[0].id;
const refillAppointment = (minutes, status = 'SCHEDULED', clinic = 'Medicine refill') => `INSERT INTO "Appointment" ("id", "facilityId", "patientId", "scheduledAt", "clinic", "status", "refillPrescriptionId", "updatedAt") VALUES (gen_random_uuid(), '11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', CURRENT_TIMESTAMP + interval '${minutes} minutes', '${clinic}', '${status}', '${refillRx}', CURRENT_TIMESTAMP)`;
await db.exec(refillAppointment(60 * 24 * 30));
await expectRejected(refillAppointment(60 * 24 * 31), "Two open refill appointments were booked for one prescription");
await expectRejected(refillAppointment(60 * 24 * 32, 'CANCELLED', 'Outpatient'), "A refill appointment was booked outside the refill clinic");
await db.exec(refillAppointment(60 * 24 * 33, 'CANCELLED'));
console.log("verified refill appointment clinic and single open appointment per prescription");
// Allergy history is append-only and never contradicts "no known allergies".
{
  const patient = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', user = '22222222-2222-4222-8222-222222222222';
  const rejects = async (statement, params, label) => {
    let rejected = false;
    try { await db.query(statement, params); } catch { rejected = true; }
    if (!rejected) throw new Error(`Allergy safety constraint failed: ${label}`);
  };
  await db.query(`INSERT INTO "Allergy" ("id","patientId","substance","severity","category","verification","recordedById") VALUES ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',$1,'Synthetic penicillin','SEVERE','DRUG','CONFIRMED',$2)`, [patient, user]);
  await rejects(`UPDATE "Allergy" SET "substance"='Edited' WHERE id='a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'`, [], 'content edited in place');
  await rejects(`UPDATE "Allergy" SET "severity"='MILD' WHERE id='a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'`, [], 'severity downgraded in place');
  await rejects(`INSERT INTO "Allergy" ("patientId","substance","category") VALUES ($1,'Synthetic','PLANT')`, [patient], 'unknown category');
  await rejects(`INSERT INTO "Allergy" ("patientId","substance","severity") VALUES ($1,'Synthetic','FATAL')`, [patient], 'unknown severity');
  await rejects(`UPDATE "Patient" SET "allergyStatus"='NO_KNOWN_ALLERGIES',"allergyStatusReviewedAt"=now(),"allergyStatusReviewedById"=$2 WHERE id=$1`, [patient, user], 'NKA with an active allergy');
  await rejects(`UPDATE "Allergy" SET "active"=false WHERE id='a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'`, [], 'ended without reason');
  await db.query(`UPDATE "Allergy" SET "active"=false,"endedAt"=now(),"endedById"=$1,"endReason"='ENTERED_IN_ERROR',"endNote"='Synthetic wrong patient' WHERE id='a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'`, [user]);
  await rejects(`UPDATE "Allergy" SET "active"=true,"endedAt"=NULL,"endedById"=NULL,"endReason"=NULL,"endNote"=NULL WHERE id='a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'`, [], 'ended allergy reactivated');
  await rejects(`UPDATE "Patient" SET "allergyStatus"='NO_KNOWN_ALLERGIES' WHERE id=$1`, [patient], 'NKA without reviewer');
  await db.query(`UPDATE "Patient" SET "allergyStatus"='NO_KNOWN_ALLERGIES',"allergyStatusReviewedAt"=now(),"allergyStatusReviewedById"=$2 WHERE id=$1`, [patient, user]);
  await rejects(`INSERT INTO "Allergy" ("patientId","substance") VALUES ($1,'Synthetic latex')`, [patient], 'active allergy while NKA');
  console.log("verified allergy history immutability, end evidence, allowed values and no-known-allergies consistency");
}
// A follow-up appointment links only to a signed consultation for the same patient and facility, and the link never moves.
await db.exec(`
  INSERT INTO "Patient" ("id", "facilityId", "patientNumber", "fullName", "normalizedName", "sexAtBirth", "updatedAt")
  VALUES ('f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f001', '11111111-1111-4111-8111-111111111111', 'FOLLOW-UP-SMOKE', 'Synthetic Follow Up', 'synthetic follow up', 'FEMALE', CURRENT_TIMESTAMP);
  INSERT INTO "Encounter" ("id", "visitId", "clinicianId", "status", "updatedAt")
  VALUES ('f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'DRAFT', CURRENT_TIMESTAMP),
         ('f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f003', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222', 'SIGNED', CURRENT_TIMESTAMP);
`);
const followUpAppointment = (id, patient, encounter, hours) => `INSERT INTO "Appointment" ("id", "facilityId", "patientId", "scheduledAt", "clinic", "updatedAt", "sourceEncounterId") VALUES ('${id}', '11111111-1111-4111-8111-111111111111', '${patient}', CURRENT_TIMESTAMP + INTERVAL '${hours} hours', 'General', CURRENT_TIMESTAMP, ${encounter ? `'${encounter}'` : "NULL"})`;
for (const statement of [
  followUpAppointment('f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f010', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f002', 24),
  followUpAppointment('f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f011', 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f001', 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f003', 25),
]) {
  let rejected = false;
  try { await db.exec(statement); } catch (error) { rejected = String(error).includes("follow-up source"); }
  if (!rejected) throw new Error("Follow-up appointment accepted a draft or another patient's consultation");
}
await db.exec(followUpAppointment('f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f012', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f003', 26));
await db.exec(followUpAppointment('f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f013', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', null, 27));
await db.exec(`UPDATE "Appointment" SET "status" = 'COMPLETED' WHERE "id" = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f012'`);
for (const statement of [
  `UPDATE "Appointment" SET "sourceEncounterId" = NULL WHERE "id" = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f012'`,
  `UPDATE "Appointment" SET "patientId" = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f001' WHERE "id" = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f012'`,
  followUpAppointment('f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f014', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f003', 28),
]) {
  let rejected = false;
  try { await db.exec(statement); } catch { rejected = true; }
  if (!rejected) throw new Error("Follow-up appointment link was moved, removed or duplicated");
}
console.log("verified follow-up appointment source consistency, single booking per plan and immutable link");
{
// Payer cover: SHA registered for existing facilities, one active cover per visit,
// verified eligibility needs evidence, patient shares are bounded and lock once claimed.
const facilityId = "11111111-1111-4111-8111-111111111111";
const staffId = "22222222-2222-4222-8222-222222222222";
await db.exec(`INSERT INTO "Payer" ("id", "facilityId", "code", "name", "type", "updatedAt") VALUES (gen_random_uuid(), '${facilityId}', 'SHA', 'Social Health Authority', 'SHA', CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`);
const sha = (await db.query(`SELECT id FROM "Payer" WHERE "facilityId" = $1 AND code = 'SHA'`, [facilityId])).rows[0];
if (!sha) throw new Error("SHA payer missing");
const payerVisit = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const coverInsert = (id, extra = "") => `INSERT INTO "VisitCoverage" ("id", "facilityId", "visitId", "payerId", "memberNumber", "recordedById"${extra ? ", " + extra.split("|")[0] : ""}) VALUES ('${id}', '${facilityId}', '${payerVisit}', '${sha.id}', 'SHA-SYNTH-1', '${staffId}'${extra ? ", " + extra.split("|")[1] : ""})`;
const expectRejected = async (statement, label) => {
  let rejected = false;
  try { await db.exec(statement); } catch { rejected = true; }
  if (!rejected) throw new Error(`Payer constraint not enforced: ${label}`);
};
await db.exec(coverInsert("f0000000-0000-4000-8000-000000000001"));
await expectRejected(coverInsert("f0000000-0000-4000-8000-000000000002"), "second active cover");
await expectRejected(`UPDATE "VisitCoverage" SET "eligibilityStatus" = 'VERIFIED_BY_STAFF' WHERE id = 'f0000000-0000-4000-8000-000000000001'`, "verified without evidence");
await expectRejected(`UPDATE "VisitCoverage" SET "active" = false WHERE id = 'f0000000-0000-4000-8000-000000000001'`, "ended without reason");
await expectRejected(`INSERT INTO "PayerContributionRule" ("id", "facilityId", "payerId", "reason", "evidenceReference", "approvedById") VALUES (gen_random_uuid(), '${facilityId}', '${sha.id}', 'ANY_REASON', 'ref', '${staffId}')`, "unknown contribution reason");
const invoiceId = "f0000000-0000-4000-8000-000000000010";
const itemId = "f0000000-0000-4000-8000-000000000011";
await db.exec(`INSERT INTO "Invoice" ("id", "patientId", "visitId", "invoiceNumber", "updatedAt") VALUES ('${invoiceId}', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '${payerVisit}', 'PAYER-CHECK-INV', CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`);
const existingInvoice = (await db.query(`SELECT id FROM "Invoice" WHERE "visitId" = $1`, [payerVisit])).rows[0].id;
await db.exec(`INSERT INTO "InvoiceItem" ("id", "invoiceId", "serviceCode", "description", "quantity", "unitPrice") VALUES ('${itemId}', '${existingInvoice}', 'SYN', 'Synthetic service', 1, 500)`);
await expectRejected(`UPDATE "InvoiceItem" SET "patientShareAmount" = 600, "patientShareReason" = 'SCHEME_COPAY', "shareDecidedById" = '${staffId}', "shareDecidedAt" = CURRENT_TIMESTAMP WHERE id = '${itemId}'`, "share above line total");
await expectRejected(`UPDATE "InvoiceItem" SET "patientShareAmount" = 100, "shareDecidedById" = '${staffId}', "shareDecidedAt" = CURRENT_TIMESTAMP WHERE id = '${itemId}'`, "share without reason");
await db.exec(`UPDATE "InvoiceItem" SET "patientShareAmount" = 100, "patientShareReason" = 'SCHEME_COPAY', "shareDecidedById" = '${staffId}', "shareDecidedAt" = CURRENT_TIMESTAMP WHERE id = '${itemId}'`);
await db.exec(`INSERT INTO "Claim" ("id", "invoiceId", "createdById", "payer", "memberNumber", "claimNumber", "amount", "updatedAt", "payerId", "coverageId") VALUES ('f0000000-0000-4000-8000-000000000012', '${existingInvoice}', '${staffId}', 'SHA', 'SHA-SYNTH-1', 'PAYER-CHECK-CLM', 400, CURRENT_TIMESTAMP, '${sha.id}', 'f0000000-0000-4000-8000-000000000001')`);
await db.exec(`INSERT INTO "ClaimLine" ("id", "claimId", "invoiceItemId", "amount", "patientShareAmount") VALUES (gen_random_uuid(), 'f0000000-0000-4000-8000-000000000012', '${itemId}', 400, 100)`);
await expectRejected(`UPDATE "InvoiceItem" SET "patientShareAmount" = 0, "patientShareReason" = NULL WHERE id = '${itemId}'`, "share change while claimed");
await expectRejected(`UPDATE "InvoiceItem" SET "unitPrice" = 900 WHERE id = '${itemId}'`, "price change while claimed");
await db.exec(`UPDATE "Claim" SET "status" = 'CANCELLED' WHERE id = 'f0000000-0000-4000-8000-000000000012'`);
await db.exec(`UPDATE "InvoiceItem" SET "patientShareAmount" = 0, "patientShareReason" = NULL WHERE id = '${itemId}'`);
console.log("verified payer cover uniqueness, eligibility evidence, contribution reasons and claimed-share immutability");
}
// Clinic registry: the migration's seed applies to a facility, backfills visit clinic codes,
// opens only clinics with a check-in name and tariff, and never changes a clinic's identity.
{
  const registrySql = await readFile(path.join(migrationsRoot, "20261207090000_clinic_registry", "migration.sql"), "utf8");
  const seed = registrySql.slice(registrySql.indexOf('INSERT INTO "ClinicService"'), registrySql.indexOf('ALTER TABLE "Visit" ADD COLUMN "clinicCode"'));
  const backfill = registrySql.slice(registrySql.indexOf('UPDATE "Visit" v SET "clinicCode"'));
  await db.exec(`DELETE FROM "ClinicService" WHERE "facilityId" = '11111111-1111-4111-8111-111111111111'`);
  // Priced clinics open; Dialysis, Cancer care, Sickle-cell and Refill have no tariff here and stay closed.
  await db.exec(`INSERT INTO "CatalogItem" ("id", "facilityId", "category", "code", "name", "unitPrice", "currency", "active", "createdAt", "updatedAt")
    SELECT gen_random_uuid(), '11111111-1111-4111-8111-111111111111', 'PROCEDURE', t.code, t.code, 100, 'KES', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    FROM (VALUES ('CONSULT-OUTPATIENT'), ('CONSULT-ANC'), ('CONSULT-MCH / PNC'), ('CONSULT-DIABETES'), ('CONSULT-HTN'), ('CONSULT-PAEDIATRICS'), ('CONSULT-WALK-IN'), ('CONSULT-OTHER')) AS t(code)
    ON CONFLICT ("facilityId", "code") DO NOTHING`);
  await db.exec(`DELETE FROM "CatalogItem" WHERE "facilityId" = '11111111-1111-4111-8111-111111111111' AND "code" IN ('CONSULT-DIALYSIS', 'CONSULT-EMERGENCY', 'CONSULT-MEDICINE REFILL')
    AND NOT EXISTS (SELECT 1 FROM "InvoiceItem" i WHERE i."catalogItemId" = "CatalogItem"."id")`);
  await db.exec(`UPDATE "CatalogItem" SET "active" = false WHERE "facilityId" = '11111111-1111-4111-8111-111111111111' AND "code" IN ('CONSULT-DIALYSIS', 'CONSULT-EMERGENCY', 'CONSULT-MEDICINE REFILL')`);
  await db.exec(seed);
  await db.exec(backfill);
  const clinics = (await db.query(`SELECT "code", "checkInName", "tariffCode", "active" FROM "ClinicService" WHERE "facilityId" = '11111111-1111-4111-8111-111111111111'`)).rows;
  const byCode = Object.fromEntries(clinics.map(row => [row.code, row]));
  for (const code of ["OPD", "ANC", "PNC", "CWC", "FP", "NCD", "DM", "HTN"]) if (!byCode[code]) throw new Error(`Clinic ${code} was not seeded`);
  if (!byCode.OPD.active || byCode.OPD.tariffCode !== "CONSULT-OUTPATIENT" || byCode.CWC.active || byCode.CWC.checkInName !== null) throw new Error("Clinic registry seed opened the wrong clinics");
  if (byCode.DIALYSIS.active || byCode.REFILL.active || !byCode.EMERGENCY.active || !byCode.ANC.active)
    throw new Error("Clinic registry seed must open only clinics with an active KES tariff, and always Emergency");
  const visitCodes = (await db.query(`SELECT "clinic", "clinicCode" FROM "Visit" WHERE "facilityId" = '11111111-1111-4111-8111-111111111111'`)).rows;
  if (visitCodes.some(row => row.clinic === "Outpatient" && row.clinicCode !== "OPD")) throw new Error("Visit clinic codes were not backfilled");
  const clinicRejects = async (statement, label) => {
    let rejected = false;
    try { await db.exec(statement); } catch { rejected = true; }
    if (!rejected) throw new Error(`Clinic registry constraint failed: ${label}`);
  };
  await clinicRejects(`UPDATE "ClinicService" SET "active" = true WHERE "code" = 'CWC' AND "facilityId" = '11111111-1111-4111-8111-111111111111'`, "opened without a check-in name");
  await clinicRejects(`UPDATE "ClinicService" SET "tariffCode" = NULL WHERE "code" = 'OPD' AND "facilityId" = '11111111-1111-4111-8111-111111111111'`, "open without a tariff code");
  await clinicRejects(`UPDATE "ClinicService" SET "code" = 'GOPC' WHERE "code" = 'OPD' AND "facilityId" = '11111111-1111-4111-8111-111111111111'`, "code changed");
  await clinicRejects(`UPDATE "ClinicService" SET "checkInName" = 'General' WHERE "code" = 'OPD' AND "facilityId" = '11111111-1111-4111-8111-111111111111'`, "check-in name changed");
  await clinicRejects(`INSERT INTO "ClinicService" ("id", "facilityId", "code", "name", "department", "checkInName", "updatedAt") VALUES (gen_random_uuid(), '11111111-1111-4111-8111-111111111111', 'OPD2', 'Second OPD', 'Outpatient Services', 'Outpatient', CURRENT_TIMESTAMP)`, "duplicate check-in name");
  await clinicRejects(`INSERT INTO "ClinicService" ("id", "facilityId", "code", "name", "department", "updatedAt") VALUES (gen_random_uuid(), '11111111-1111-4111-8111-111111111111', 'bad code', 'Bad', 'Outpatient Services', CURRENT_TIMESTAMP)`, "malformed code");
  await db.exec(`UPDATE "ClinicService" SET "operatingHours" = 'Mon-Fri 8am-5pm', "active" = false WHERE "code" = 'PAEDS' AND "facilityId" = '11111111-1111-4111-8111-111111111111'`);
  await db.exec(`UPDATE "ClinicService" SET "checkInName" = 'Child welfare' WHERE "code" = 'CWC' AND "facilityId" = '11111111-1111-4111-8111-111111111111'`);
  console.log("verified clinic registry seed, visit clinic-code backfill, open-clinic rules and fixed clinic identity");
}
// Invoice discounts: at most 10% cumulative of the charges, details immutable, one permanent
// reversal, never deleted. Invoice c1..101 carries KES 1,330.00 of charges, so the cap is 133.00.
{
  const inv = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c101";
  const facility = "11111111-1111-4111-8111-111111111111";
  const staff = "22222222-2222-4222-8222-222222222222";
  const give = (id, amount, reason = "Synthetic hardship discount") => `INSERT INTO "InvoiceDiscount" ("id", "facilityId", "invoiceId", "amount", "eligibleAmount", "reason", "idempotencyKey", "createdById") VALUES ('${id}', '${facility}', '${inv}', ${amount}, 1330, '${reason}', gen_random_uuid(), '${staff}')`;
  const discountRejects = async (statement, label) => {
    let rejected = false;
    try { await db.exec(statement); } catch { rejected = true; }
    if (!rejected) throw new Error(`Invoice discount constraint failed: ${label}`);
  };
  const charges = Number((await db.query(`SELECT sum("quantity" * "unitPrice") AS total FROM "InvoiceItem" WHERE "invoiceId" = '${inv}'`)).rows[0].total);
  if (Math.abs(charges - 1330) > 0.001) throw new Error(`Discount fixture expected KES 1330.00 of charges, found ${charges}`);
  await discountRejects(give("d1500000-0000-4000-8000-000000000001", 133.01), "more than 10% in one discount");
  await db.exec(give("d1500000-0000-4000-8000-000000000002", 100));
  await discountRejects(give("d1500000-0000-4000-8000-000000000003", 33.01), "cumulative discounts above 10%");
  await db.exec(give("d1500000-0000-4000-8000-000000000004", 33));
  await discountRejects(give("d1500000-0000-4000-8000-000000000005", 0.01), "any discount past an exhausted cap");
  await discountRejects(give("d1500000-0000-4000-8000-000000000006", 1, "no"), "blank reason");
  await discountRejects(`UPDATE "InvoiceDiscount" SET "amount" = 10 WHERE id = 'd1500000-0000-4000-8000-000000000002'`, "amount changed");
  await discountRejects(`UPDATE "InvoiceDiscount" SET "reversedAt" = CURRENT_TIMESTAMP WHERE id = 'd1500000-0000-4000-8000-000000000002'`, "reversal without actor and reason");
  await discountRejects(`DELETE FROM "InvoiceDiscount" WHERE id = 'd1500000-0000-4000-8000-000000000002'`, "deleted");
  await db.exec(`UPDATE "InvoiceDiscount" SET "reversedAt" = CURRENT_TIMESTAMP, "reversedById" = '${staff}', "reversalReason" = 'Given in error' WHERE id = 'd1500000-0000-4000-8000-000000000002'`);
  await discountRejects(`UPDATE "InvoiceDiscount" SET "reversedAt" = NULL, "reversedById" = NULL, "reversalReason" = NULL WHERE id = 'd1500000-0000-4000-8000-000000000002'`, "reversal undone");
  await db.exec(give("d1500000-0000-4000-8000-000000000007", 100));
  console.log("verified invoice discount 10% cumulative cap, reasons, immutability and permanent reversal");
}
// Family Planning consultation rule: FP gains its check-in name, tariff and the clinician-request
// rule and opens where its tariff is usable (owner's instruction); the rule is constrained; the
// owner's prices seed once and never overwrite.
{
  const facility = "11111111-1111-4111-8111-111111111111";
  const fpSql = await readFile(path.join(migrationsRoot, "20261208090000_fp_consultation_rule", "migration.sql"), "utf8");
  const tariff = fpSql.slice(fpSql.indexOf("WITH tariff"), fpSql.indexOf("-- Family Planning gets"));
  const update = fpSql.slice(fpSql.indexOf('UPDATE "ClinicService"'));
  const fpRow = async () => (await db.query(`SELECT "checkInName", "tariffCode", "consultationRule", "active" FROM "ClinicService" WHERE "code" = 'FP' AND "facilityId" = '${facility}'`)).rows[0];
  // The registry block above re-seeded this facility from the earlier migration, so FP is empty
  // again. With its tariff switched off, FP is registered but stays closed.
  await db.exec(tariff);
  await db.exec(`UPDATE "CatalogItem" SET "active" = false WHERE "code" = 'CONSULT-FAMILY PLANNING' AND "facilityId" = '${facility}'`);
  await db.exec(update);
  let fp = await fpRow();
  if (fp.checkInName !== "Family Planning" || fp.tariffCode !== "CONSULT-FAMILY PLANNING" || fp.consultationRule !== "ON_CLINICIAN_REQUEST" || fp.active)
    throw new Error("Family Planning opened without a usable consultation tariff");
  // With a usable tariff it opens.
  await db.exec(`UPDATE "CatalogItem" SET "active" = true WHERE "code" = 'CONSULT-FAMILY PLANNING' AND "facilityId" = '${facility}'`);
  await db.exec(`DELETE FROM "ClinicService" WHERE "code" = 'FP' AND "facilityId" = '${facility}'`);
  await db.exec(`INSERT INTO "ClinicService" ("id", "facilityId", "code", "name", "department", "active", "sortOrder", "updatedAt") VALUES (gen_random_uuid(), '${facility}', 'FP', 'Family Planning', 'Specialized clinics', false, 50, CURRENT_TIMESTAMP)`);
  await db.exec(update);
  fp = await fpRow();
  if (!fp.active || fp.checkInName !== "Family Planning") throw new Error("Family Planning did not open with a usable tariff");
  const others = (await db.query(`SELECT count(*)::int AS n FROM "ClinicService" WHERE "facilityId" = '${facility}' AND "code" <> 'FP' AND "consultationRule" <> 'AT_CHECK_IN'`)).rows[0].n;
  if (others) throw new Error("Another clinic stopped charging its consultation at check-in");
  let rejected = false;
  try { await db.exec(`UPDATE "ClinicService" SET "consultationRule" = 'SOMETIMES' WHERE "code" = 'OPD' AND "facilityId" = '${facility}'`); } catch { rejected = true; }
  if (!rejected) throw new Error("An unknown consultation rule was accepted");
  await db.exec(`UPDATE "CatalogItem" SET "unitPrice" = 777 WHERE "code" = 'FP-IUCD-INSERTION' AND "facilityId" = '${facility}'`);
  await db.exec(tariff);
  const items = (await db.query(`SELECT c."code", c."unitPrice"::text AS price, count(v."id")::int AS versions FROM "CatalogItem" c LEFT JOIN "CatalogPriceVersion" v ON v."catalogItemId" = c."id"
    WHERE c."facilityId" = '${facility}' AND c."code" IN ('CONSULT-FAMILY PLANNING','FP-IUCD-INSERTION','FP-IUCD-REMOVAL','FP-IMPLANT-REMOVAL') GROUP BY c."code", c."unitPrice"`)).rows;
  const byCode = Object.fromEntries(items.map(row => [row.code, row]));
  if (items.length !== 4 || items.some(row => row.versions !== 1)) throw new Error("Family Planning tariff items were not seeded exactly once with one price version");
  const version = (await db.query(`SELECT v."unitPrice"::text AS price FROM "CatalogPriceVersion" v JOIN "CatalogItem" c ON c."id" = v."catalogItemId" WHERE c."code" = 'FP-IUCD-INSERTION' AND c."facilityId" = '${facility}'`)).rows[0];
  if (version.price !== "1500.00") throw new Error("IUCD insertion was not priced at KES 1,500");
  if (byCode["FP-IUCD-INSERTION"].price !== "777.00") throw new Error("Re-running the tariff seed overwrote an existing price");
  if (byCode["FP-IUCD-REMOVAL"].price !== "500.00" || byCode["FP-IMPLANT-REMOVAL"].price !== "500.00" || byCode["CONSULT-FAMILY PLANNING"].price !== "500.00")
    throw new Error("Family Planning prices differ from the owner's tariff");
  console.log("verified Family Planning consultation rule, opening only with a usable tariff, and once-only owner tariff");
}
// Medicine refill tariff: every facility gets the KES 0.00 consultation item the REFILL clinic
// points at, with one price version, and an existing item is never overwritten.
{
  const facility = "11111111-1111-4111-8111-111111111111";
  const refillSql = await readFile(path.join(migrationsRoot, "20261212090000_medicine_refill_tariff", "migration.sql"), "utf8");
  const refillItem = async () => (await db.query(`SELECT c."unitPrice"::text AS price, c."currency", c."active", count(v."id")::int AS versions
    FROM "CatalogItem" c LEFT JOIN "CatalogPriceVersion" v ON v."catalogItemId" = c."id"
    WHERE c."facilityId" = '${facility}' AND c."code" = 'CONSULT-MEDICINE REFILL' GROUP BY c."id"`)).rows;
  await db.exec(`DELETE FROM "CatalogPriceVersion" WHERE "catalogItemId" IN (SELECT "id" FROM "CatalogItem" WHERE "code" = 'CONSULT-MEDICINE REFILL' AND "facilityId" = '${facility}')`);
  await db.exec(`DELETE FROM "CatalogItem" WHERE "code" = 'CONSULT-MEDICINE REFILL' AND "facilityId" = '${facility}'`);
  await db.exec(refillSql);
  let rows = await refillItem();
  if (rows.length !== 1 || rows[0].price !== "0.00" || rows[0].currency !== "KES" || !rows[0].active || rows[0].versions !== 1)
    throw new Error("Medicine refill tariff was not seeded as one active KES 0.00 item with one price version");
  const tariffCode = (await db.query(`SELECT "tariffCode", "active" FROM "ClinicService" WHERE "code" = 'REFILL' AND "facilityId" = '${facility}'`)).rows[0];
  if (!tariffCode || tariffCode.tariffCode !== "CONSULT-MEDICINE REFILL") throw new Error("The REFILL clinic does not point at the seeded tariff");
  if (!tariffCode.active) throw new Error("The REFILL clinic registered closed for want of a tariff was not opened once the tariff exists");
  await db.exec(`UPDATE "ClinicService" SET "active" = false, "updatedAt" = "createdAt" + interval '1 minute' WHERE "code" = 'REFILL' AND "facilityId" = '${facility}'`);
  await db.exec(`UPDATE "CatalogItem" SET "unitPrice" = 50 WHERE "code" = 'CONSULT-MEDICINE REFILL' AND "facilityId" = '${facility}'`);
  await db.exec(refillSql);
  rows = await refillItem();
  if (rows.length !== 1 || rows[0].price !== "50.00" || rows[0].versions !== 1) throw new Error("Re-running the refill tariff seed overwrote or duplicated an existing item");
  if ((await db.query(`SELECT "active" FROM "ClinicService" WHERE "code" = 'REFILL' AND "facilityId" = '${facility}'`)).rows[0].active)
    throw new Error("Re-running the refill tariff seed reopened a refill clinic an administrator had closed");
  await db.exec(`UPDATE "ClinicService" SET "active" = true WHERE "code" = 'REFILL' AND "facilityId" = '${facility}'`);
  console.log("verified Medicine refill tariff seeded once per facility without overwriting");
}
// ANC pregnancy episodes: one open pregnancy per patient, closure is final, contacts are fixed.
{
  const f = "11111111-1111-4111-8111-111111111111", u = "22222222-2222-4222-8222-222222222222";
  await db.exec(`
    INSERT INTO "Patient" ("id", "facilityId", "patientNumber", "fullName", "normalizedName", "sexAtBirth", "updatedAt")
    VALUES ('abababab-abab-4bab-8bab-ababababab01', '${f}', 'ANC-SMOKE', 'Synthetic Mother', 'synthetic mother', 'FEMALE', CURRENT_TIMESTAMP);
    INSERT INTO "Visit" ("id", "facilityId", "patientId", "visitNumber", "clinic", "visitType", "reason", "status", "updatedAt") VALUES
      ('abababab-abab-4bab-8bab-ababababab02', '${f}', 'abababab-abab-4bab-8bab-ababababab01', 'ANC-SMOKE-1', 'ANC', 'OUTPATIENT', 'Synthetic ANC', 'COMPLETED', CURRENT_TIMESTAMP),
      ('abababab-abab-4bab-8bab-ababababab03', '${f}', 'abababab-abab-4bab-8bab-ababababab01', 'ANC-SMOKE-2', 'ANC', 'OUTPATIENT', 'Synthetic ANC', 'REGISTERED', CURRENT_TIMESTAMP);
  `);
  const episode = (id, visit) => `INSERT INTO "PregnancyEpisode" ("id", "facilityId", "patientId", "openedVisitId", "openedById", "estimatedDeliveryDate", "gravida", "para", "updatedAt")
    VALUES ('${id}', '${f}', 'abababab-abab-4bab-8bab-ababababab01', '${visit}', '${u}', DATE '2027-03-08', 2, 1, CURRENT_TIMESTAMP)`;
  await db.exec(episode("abababab-abab-4bab-8bab-ababababab11", "abababab-abab-4bab-8bab-ababababab02"));
  await db.exec(`INSERT INTO "AncContact" ("id", "episodeId", "visitId") VALUES ('abababab-abab-4bab-8bab-ababababab21', 'abababab-abab-4bab-8bab-ababababab11', 'abababab-abab-4bab-8bab-ababababab02')`);
  const refused = async (statement, label) => {
    let rejected = false;
    try { await db.exec(statement); } catch { rejected = true; }
    if (!rejected) throw new Error(label);
  };
  await refused(episode("abababab-abab-4bab-8bab-ababababab12", "abababab-abab-4bab-8bab-ababababab03"), "A second open pregnancy was accepted for one patient");
  await refused(`UPDATE "PregnancyEpisode" SET "para" = 2 WHERE "id" = 'abababab-abab-4bab-8bab-ababababab11'`, "Parity equal to gravida was accepted");
  await refused(`UPDATE "PregnancyEpisode" SET "status" = 'CLOSED' WHERE "id" = 'abababab-abab-4bab-8bab-ababababab11'`, "A pregnancy closed without outcome or closer");
  await refused(`UPDATE "PregnancyEpisode" SET "status" = 'CLOSED', "closedAt" = CURRENT_TIMESTAMP, "closedById" = '${u}', "outcome" = 'MISCARRIAGE' WHERE "id" = 'abababab-abab-4bab-8bab-ababababab11'`, "An unknown pregnancy outcome was accepted");
  await refused(`UPDATE "PregnancyEpisode" SET "patientId" = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1' WHERE "id" = 'abababab-abab-4bab-8bab-ababababab11'`, "A pregnancy moved to another patient");
  await refused(`UPDATE "AncContact" SET "visitId" = 'abababab-abab-4bab-8bab-ababababab03'`, "An ANC contact was moved");
  await refused(`DELETE FROM "AncContact"`, "An ANC contact was deleted");
  await db.exec(`UPDATE "PregnancyEpisode" SET "gravida" = 3 WHERE "id" = 'abababab-abab-4bab-8bab-ababababab11'`);
  await db.exec(`UPDATE "PregnancyEpisode" SET "status" = 'CLOSED', "closedAt" = CURRENT_TIMESTAMP, "closedById" = '${u}', "outcome" = 'DELIVERED', "outcomeDate" = DATE '2027-03-01', "deliveryMode" = 'CAESAREAN', "deliveryPlace" = 'OTHER_HEALTH_FACILITY', "liveBirths" = 1, "stillbirths" = 0 WHERE "id" = 'abababab-abab-4bab-8bab-ababababab11'`);
  await refused(`UPDATE "PregnancyEpisode" SET "outcome" = 'PREGNANCY_LOSS' WHERE "id" = 'abababab-abab-4bab-8bab-ababababab11'`, "A closed pregnancy outcome was edited");
  await refused(`DELETE FROM "PregnancyEpisode" WHERE "id" = 'abababab-abab-4bab-8bab-ababababab11'`, "A pregnancy episode was deleted");
  await db.exec(episode("abababab-abab-4bab-8bab-ababababab12", "abababab-abab-4bab-8bab-ababababab03"));
  console.log("verified ANC pregnancy episodes: one open per patient, final closure with a known outcome, fixed contacts");
}
// Delivery details, newborn links and postnatal contacts stay consistent with the delivery.
{
  const f = "11111111-1111-4111-8111-111111111111", u = "22222222-2222-4222-8222-222222222222";
  const mother = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd01";
  await db.exec(`
    INSERT INTO "Patient" ("id", "facilityId", "patientNumber", "fullName", "normalizedName", "sexAtBirth", "updatedAt") VALUES
      ('${mother}', '${f}', 'PNC-SMOKE-M', 'Synthetic PNC Mother', 'synthetic pnc mother', 'FEMALE', CURRENT_TIMESTAMP),
      ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd02', '${f}', 'PNC-SMOKE-B1', 'Synthetic Baby One', 'synthetic baby one', 'MALE', CURRENT_TIMESTAMP),
      ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd03', '${f}', 'PNC-SMOKE-B2', 'Synthetic Baby Two', 'synthetic baby two', 'FEMALE', CURRENT_TIMESTAMP);
    INSERT INTO "Visit" ("id", "facilityId", "patientId", "visitNumber", "clinic", "visitType", "reason", "status", "updatedAt") VALUES
      ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd11', '${f}', '${mother}', 'PNC-SMOKE-ANC', 'ANC', 'OUTPATIENT', 'Synthetic ANC', 'COMPLETED', CURRENT_TIMESTAMP),
      ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd12', '${f}', '${mother}', 'PNC-SMOKE-PNC', 'MCH / PNC', 'OUTPATIENT', 'Synthetic PNC', 'REGISTERED', CURRENT_TIMESTAMP),
      ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd13', '${f}', 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd03', 'PNC-SMOKE-B2', 'MCH / PNC', 'OUTPATIENT', 'Synthetic PNC', 'REGISTERED', CURRENT_TIMESTAMP);
    INSERT INTO "PregnancyEpisode" ("id", "facilityId", "patientId", "openedVisitId", "openedById", "estimatedDeliveryDate", "gravida", "para", "updatedAt")
    VALUES ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd21', '${f}', '${mother}', 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd11', '${u}', DATE '2026-12-01', 1, 0, CURRENT_TIMESTAMP);
  `);
  const episode = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd21";
  const refused = async (statement, label) => {
    let rejected = false;
    try { await db.exec(statement); } catch { rejected = true; }
    if (!rejected) throw new Error(label);
  };
  const link = baby => `INSERT INTO "PregnancyNewborn" ("id", "episodeId", "newbornPatientId", "linkedById") VALUES (gen_random_uuid(), '${episode}', '${baby}', '${u}')`;
  await refused(link("cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd02"), "A baby was linked to a pregnancy that was not delivered");
  const close = extra => `UPDATE "PregnancyEpisode" SET "status" = 'CLOSED', "closedAt" = CURRENT_TIMESTAMP, "closedById" = '${u}', "outcome" = 'DELIVERED', "outcomeDate" = DATE '2026-12-01'${extra} WHERE "id" = '${episode}'`;
  await refused(close(""), "A delivery was closed without its delivery details");
  await refused(close(`, "deliveryMode" = 'SPONTANEOUS_VAGINAL', "deliveryPlace" = 'THIS_FACILITY', "liveBirths" = 0, "stillbirths" = 0`), "A delivery with no births was accepted");
  await refused(close(`, "deliveryMode" = 'BREECH', "deliveryPlace" = 'THIS_FACILITY', "liveBirths" = 1, "stillbirths" = 0`), "An unknown delivery mode was accepted");
  await db.exec(close(`, "deliveryMode" = 'SPONTANEOUS_VAGINAL', "deliveryPlace" = 'THIS_FACILITY', "liveBirths" = 1, "stillbirths" = 0`));
  await refused(link(mother), "A mother was linked as her own baby");
  await db.exec(link("cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd02"));
  await refused(link("cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd03"), "More babies than live births were linked");
  await refused(`DELETE FROM "PregnancyNewborn"`, "A newborn link was deleted");
  const contact = (visit, patient) => `INSERT INTO "PncContact" ("id", "episodeId", "visitId", "patientId") VALUES (gen_random_uuid(), '${episode}', '${visit}', '${patient}')`;
  await refused(contact("cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd13", "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd03"), "An unlinked baby's visit became a postnatal contact");
  await refused(contact("cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd13", mother), "Another patient's visit became the mother's postnatal contact");
  await db.exec(contact("cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd12", mother));
  await refused(`DELETE FROM "PncContact"`, "A postnatal contact was deleted");
  await refused(`UPDATE "PregnancyEpisode" SET "liveBirths" = 3 WHERE "id" = '${episode}'`, "Closed delivery details were edited");
  console.log("verified delivery details, newborn links within live births, and postnatal contacts of the mother or her linked babies only");

  // Deliveries recorded at a postnatal visit for a mother with no ANC pregnancy here.
  const m2 = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd31", v2 = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd32", v3 = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd33";
  await db.exec(`
    INSERT INTO "Patient" ("id", "facilityId", "patientNumber", "fullName", "normalizedName", "sexAtBirth", "updatedAt") VALUES
      ('${m2}', '${f}', 'PNC-SMOKE-M2', 'Synthetic Elsewhere Mother', 'synthetic elsewhere mother', 'FEMALE', CURRENT_TIMESTAMP);
    INSERT INTO "Visit" ("id", "facilityId", "patientId", "visitNumber", "clinic", "visitType", "reason", "status", "updatedAt") VALUES
      ('${v2}', '${f}', '${m2}', 'PNC-SMOKE-M2-1', 'MCH / PNC', 'OUTPATIENT', 'Synthetic PNC', 'COMPLETED', CURRENT_TIMESTAMP),
      ('${v3}', '${f}', '${m2}', 'PNC-SMOKE-M2-2', 'MCH / PNC', 'OUTPATIENT', 'Synthetic PNC', 'REGISTERED', CURRENT_TIMESTAMP);
  `);
  const record = (patient, visit, extra = "", values = "") => `INSERT INTO "PregnancyEpisode" ("id", "facilityId", "patientId", "openedVisitId", "openedById", "source", "status", "closedAt", "closedById", "outcome", "outcomeDate", "deliveryMode", "deliveryPlace", "liveBirths", "stillbirths", "updatedAt"${extra})
    VALUES (gen_random_uuid(), '${f}', '${patient}', '${visit}', '${u}', 'DELIVERY_RECORD', 'CLOSED', CURRENT_TIMESTAMP, '${u}', 'DELIVERED', DATE '2026-11-20', 'NOT_KNOWN', 'HOME', 1, 0, CURRENT_TIMESTAMP${values})`;
  await refused(record(m2, v2, `, "estimatedDeliveryDate"`, `, DATE '2026-11-20'`), "A delivery record carried pregnancy dating");
  await refused(record(m2, v2, `, "gravida", "para"`, `, 2, 1`), "A delivery record carried an obstetric history");
  await refused(`INSERT INTO "PregnancyEpisode" ("id", "facilityId", "patientId", "openedVisitId", "openedById", "source", "updatedAt") VALUES (gen_random_uuid(), '${f}', '${m2}', '${v2}', '${u}', 'DELIVERY_RECORD', CURRENT_TIMESTAMP)`, "An open delivery record was accepted");
  await refused(`INSERT INTO "PregnancyEpisode" ("id", "facilityId", "patientId", "openedVisitId", "openedById", "updatedAt") VALUES (gen_random_uuid(), '${f}', '${m2}', '${v2}', '${u}', CURRENT_TIMESTAMP)`, "An ANC pregnancy without an EDD was accepted");
  await refused(record(mother, "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcd13").replace("DATE '2026-11-20'", "DATE '2026-12-01'"), "A second delivery on the same date was accepted");
  await db.exec(record(m2, v2));
  const recorded = (await db.query(`SELECT "id" FROM "PregnancyEpisode" WHERE "patientId" = '${m2}'`)).rows[0].id;
  await refused(`INSERT INTO "AncContact" ("id", "episodeId", "visitId") VALUES (gen_random_uuid(), '${recorded}', '${v3}')`, "An ANC contact joined a delivery record");
  await db.exec(`INSERT INTO "PncContact" ("id", "episodeId", "visitId", "patientId") VALUES (gen_random_uuid(), '${recorded}', '${v3}', '${m2}')`);
  await refused(`UPDATE "PregnancyEpisode" SET "liveBirths" = 2 WHERE "id" = '${recorded}'`, "A delivery record was edited");
  await refused(`DELETE FROM "PregnancyEpisode" WHERE "id" = '${recorded}'`, "A delivery record was deleted");
  const ancSource = (await db.query(`SELECT "source" FROM "PregnancyEpisode" WHERE "id" = '${episode}'`)).rows[0].source;
  if (ancSource !== "ANC") throw new Error("An ANC pregnancy did not keep source ANC");
  console.log("verified deliveries recorded without ANC: closed, undated, one per date, never ANC contacts, final");
}
// Care schedules: drafts are editable; one ACTIVE per kind with an approval note; active and
// retired versions are frozen; status only moves forward.
{
  const f = "11111111-1111-4111-8111-111111111111", u = "22222222-2222-4222-8222-222222222222";
  const refused = async (statement, label) => {
    let rejected = false;
    try { await db.exec(statement); } catch { rejected = true; }
    if (!rejected) throw new Error(`Care schedule constraint not enforced: ${label}`);
  };
  const s1 = "cececece-cece-4ece-8ece-cecececece01", s2 = "cececece-cece-4ece-8ece-cecececece02", s3 = "cececece-cece-4ece-8ece-cecececece03";
  const schedule = (id, version, kind = "PNC", status = "DRAFT") => `INSERT INTO "CareSchedule" ("id", "facilityId", "kind", "version", "status", "title", "sourceNote", "createdById", "updatedAt")
    VALUES ('${id}', '${f}', '${kind}', ${version}, '${status}', 'Synthetic schedule', 'Synthetic source', '${u}', CURRENT_TIMESTAMP)`;
  const item = (scheduleId, order, extra = "", values = "") => `INSERT INTO "CareScheduleItem" ("id", "scheduleId", "sortOrder", "label", "dueDay", "windowStartDay", "windowEndDay"${extra})
    VALUES (gen_random_uuid(), '${scheduleId}', ${order}, 'Row ${order}', 7, 7, 14${values})`;
  const activate = id => `UPDATE "CareSchedule" SET "status" = 'ACTIVE', "activatedById" = '${u}', "activatedAt" = CURRENT_TIMESTAMP, "approvalNote" = 'Synthetic approval note' WHERE "id" = '${id}'`;
  await refused(schedule(s1, 1, "PNC", "ACTIVE"), "A schedule was inserted already switched on");
  await refused(schedule(s1, 1, "FP"), "An unknown schedule kind was accepted");
  await db.exec(schedule(s1, 1));
  await refused(item(s1, 1).replace("7, 7, 14", "7, 8, 14"), "A window that starts after the due day was accepted");
  await refused(item(s1, 1, `, "vaccineCode", "vaccineName", "doseNumber"`, `, 'BCG', 'BCG', 1`), "A vaccine dose joined a postnatal schedule");
  await db.exec(item(s1, 1));
  await db.exec(`UPDATE "CareScheduleItem" SET "label" = 'Edited row' WHERE "scheduleId" = '${s1}'`);
  await refused(`UPDATE "CareSchedule" SET "status" = 'ACTIVE' WHERE "id" = '${s1}'`, "A schedule was switched on without an approver and note");
  await refused(`UPDATE "CareSchedule" SET "status" = 'ACTIVE', "activatedById" = '${u}', "activatedAt" = CURRENT_TIMESTAMP, "approvalNote" = 'short' WHERE "id" = '${s1}'`, "A schedule was switched on with a too-short note");
  await db.exec(activate(s1));
  await refused(item(s1, 2), "A row was added to a switched-on schedule");
  await refused(`UPDATE "CareScheduleItem" SET "dueDay" = 8 WHERE "scheduleId" = '${s1}'`, "A switched-on schedule's row was edited");
  await refused(`DELETE FROM "CareScheduleItem" WHERE "scheduleId" = '${s1}'`, "A switched-on schedule's row was deleted");
  await refused(`UPDATE "CareSchedule" SET "title" = 'Changed' WHERE "id" = '${s1}'`, "A switched-on schedule was edited");
  await refused(`UPDATE "CareSchedule" SET "status" = 'DRAFT', "activatedById" = NULL, "activatedAt" = NULL, "approvalNote" = NULL WHERE "id" = '${s1}'`, "A switched-on schedule moved back to draft");
  await refused(`DELETE FROM "CareSchedule" WHERE "id" = '${s1}'`, "A switched-on schedule was deleted");
  await db.exec(schedule(s2, 2));
  await db.exec(item(s2, 1));
  await refused(activate(s2), "A second schedule of one kind was switched on");
  await db.exec(`UPDATE "CareSchedule" SET "status" = 'RETIRED', "retiredAt" = CURRENT_TIMESTAMP WHERE "id" = '${s1}'`);
  await db.exec(activate(s2));
  await refused(`UPDATE "CareSchedule" SET "status" = 'ACTIVE', "retiredAt" = NULL WHERE "id" = '${s1}'`, "A retired schedule was switched back on");
  await db.exec(schedule(s3, 1, "IMMUNIZATION"));
  await refused(item(s3, 1), "An immunization row without a vaccine dose was accepted");
  await db.exec(item(s3, 1, `, "vaccineCode", "vaccineName", "doseNumber"`, `, 'BCG', 'BCG', 1`));
  await refused(item(s3, 2, `, "vaccineCode", "vaccineName", "doseNumber"`, `, 'BCG', 'BCG', 1`), "The same vaccine dose was listed twice");
  await db.exec(`DELETE FROM "CareScheduleItem" WHERE "scheduleId" = '${s3}'`);
  await db.exec(`DELETE FROM "CareSchedule" WHERE "id" = '${s3}'`);
  console.log("verified care schedules: drafts editable, one switched on per kind with an approval note, frozen once on, forward-only status");
}
// Child Welfare: the CWC clinic is named but closed with no price; doses are never deleted,
// a dose given here needs its batch, one dose of a vaccine per child, only an entered-in-error
// mark may change a dose; growth stays with its visit and patient.
{
  const f = "11111111-1111-4111-8111-111111111111", u = "22222222-2222-4222-8222-222222222222";
  const refused = async (statement, label) => {
    let rejected = false;
    try { await db.exec(statement); } catch { rejected = true; }
    if (!rejected) throw new Error(`Child welfare constraint not enforced: ${label}`);
  };
  // The registry block above renamed this facility's CWC row while testing the identity lock, so
  // check the CWC migration's registry update on a second facility with the original seed row.
  const f2 = "cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcf00";
  await db.exec(`INSERT INTO "Facility" ("id", "code", "name", "updatedAt") VALUES ('${f2}', 'CWCV', 'Synthetic CWC verification facility', CURRENT_TIMESTAMP);
    INSERT INTO "ClinicService" ("id", "facilityId", "code", "name", "department", "updatedAt") VALUES (gen_random_uuid(), '${f2}', 'CWC', 'Child Welfare and Immunization', 'Specialized clinics', CURRENT_TIMESTAMP);`);
  const cwcSql = await readFile(path.join(migrationsRoot, "20261218120000_cwc_immunization", "migration.sql"), "utf8");
  const registryUpdate = cwcSql.slice(cwcSql.indexOf('UPDATE "ClinicService"'), cwcSql.indexOf('"checkInName" IS NULL;') + '"checkInName" IS NULL;'.length);
  await db.exec(registryUpdate);
  await db.exec(registryUpdate);
  const cwc = (await db.query(`SELECT "checkInName", "tariffCode", "active" FROM "ClinicService" WHERE "facilityId" = '${f2}' AND "code" = 'CWC'`)).rows[0];
  if (!cwc || cwc.checkInName !== "Child Welfare" || cwc.tariffCode !== "CONSULT-CWC" || cwc.active) throw new Error("The CWC clinic is not registered closed as Child Welfare with its tariff code");
  const priced = (await db.query(`SELECT count(*)::int AS n FROM "CatalogItem" WHERE "code" = 'CONSULT-CWC'`)).rows[0].n;
  if (priced !== 0) throw new Error("A Child Welfare price was invented by the migration");
  const child = "cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcf01", other = "cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcf02", visit = "cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcf11";
  await db.exec(`
    INSERT INTO "Patient" ("id", "facilityId", "patientNumber", "fullName", "normalizedName", "sexAtBirth", "dateOfBirth", "updatedAt") VALUES
      ('${child}', '${f}', 'CWC-SMOKE-1', 'Synthetic Child One', 'synthetic child one', 'FEMALE', DATE '2026-10-01', CURRENT_TIMESTAMP),
      ('${other}', '${f}', 'CWC-SMOKE-2', 'Synthetic Child Two', 'synthetic child two', 'MALE', DATE '2026-10-01', CURRENT_TIMESTAMP);
    INSERT INTO "Visit" ("id", "facilityId", "patientId", "visitNumber", "clinic", "visitType", "reason", "status", "updatedAt") VALUES
      ('${visit}', '${f}', '${child}', 'CWC-SMOKE-1-1', 'Child Welfare', 'OUTPATIENT', 'Synthetic CWC', 'REGISTERED', CURRENT_TIMESTAMP);
  `);
  const id = () => crypto.randomUUID();
  const dose = (doseId, patient, code, number, extra = "", values = "") => `INSERT INTO "ImmunizationDose" ("id", "facilityId", "patientId", "visitId", "vaccineCode", "vaccineName", "doseNumber", "givenOn", "givenHere", "recordedById"${extra})
    VALUES ('${doseId}', '${f}', '${patient}', '${visit}', '${code}', '${code}', ${number}, DATE '2026-12-01', true, '${u}'${values})`;
  const batch = [`, "batchNumber", "batchExpiry"`, `, 'B-1', DATE '2027-01-01'`];
  await refused(dose(id(), child, "PENTA", 1), "A dose given here without a batch was accepted");
  await refused(dose(id(), child, "PENTA", 1, `, "batchNumber", "batchExpiry"`, `, 'B-1', DATE '2026-11-30'`), "A dose from an expired batch was accepted");
  await refused(dose(id(), other, "PENTA", 1, ...batch), "A dose was recorded at another patient's visit");
  await refused(dose(id(), child, "PENTA", 1, ...batch).replace("DATE '2026-12-01'", "DATE '2026-09-01'"), "A dose dated before birth was accepted");
  const d1 = "cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcf21";
  await db.exec(dose(d1, child, "PENTA", 1, ...batch));
  await refused(dose(id(), child, "PENTA", 1, ...batch), "The same dose was recorded twice");
  await refused(`UPDATE "ImmunizationDose" SET "batchNumber" = 'B-2' WHERE "id" = '${d1}'`, "A recorded dose was edited");
  await refused(`UPDATE "ImmunizationDose" SET "enteredInErrorAt" = CURRENT_TIMESTAMP, "enteredInErrorById" = '${u}' WHERE "id" = '${d1}'`, "A dose was marked in error without a reason");
  await refused(`DELETE FROM "ImmunizationDose" WHERE "id" = '${d1}'`, "A dose was deleted");
  await db.exec(`UPDATE "ImmunizationDose" SET "enteredInErrorAt" = CURRENT_TIMESTAMP, "enteredInErrorById" = '${u}', "errorReason" = 'Synthetic wrong child' WHERE "id" = '${d1}'`);
  await refused(`UPDATE "ImmunizationDose" SET "errorReason" = 'Changed reason' WHERE "id" = '${d1}'`, "An entered-in-error mark was changed");
  await db.exec(dose(id(), child, "PENTA", 1, ...batch));
  await db.exec(`INSERT INTO "ImmunizationDose" ("id", "facilityId", "patientId", "visitId", "vaccineCode", "vaccineName", "doseNumber", "givenOn", "givenHere", "givenElsewhereAt", "recordedById")
    VALUES (gen_random_uuid(), '${f}', '${child}', '${visit}', 'BCG', 'BCG', 1, DATE '2026-10-01', false, 'Synthetic hospital', '${u}')`);
  const growth = (patient, values) => `INSERT INTO "GrowthMeasurement" ("id", "facilityId", "patientId", "visitId", "measuredOn", "weightKg", "lengthCm", "recordedById", "updatedAt")
    VALUES (gen_random_uuid(), '${f}', '${patient}', '${visit}', DATE '2026-12-01', ${values}, '${u}', CURRENT_TIMESTAMP)`;
  await refused(growth(child, "NULL, NULL"), "A growth record with no measurement was accepted");
  await refused(growth(child, "120, NULL"), "An impossible weight was accepted");
  await refused(growth(other, "5.2, NULL"), "Growth was recorded at another patient's visit");
  await db.exec(growth(child, "5.2, 58.5"));
  await refused(growth(child, "5.3, NULL"), "A second growth record for one visit was accepted");
  await db.exec(`UPDATE "GrowthMeasurement" SET "weightKg" = 5.3 WHERE "visitId" = '${visit}'`);
  await refused(`UPDATE "GrowthMeasurement" SET "patientId" = '${other}' WHERE "visitId" = '${visit}'`, "A growth record moved to another patient");
  await refused(`DELETE FROM "GrowthMeasurement" WHERE "visitId" = '${visit}'`, "A growth record was deleted");
  console.log("verified child welfare: CWC registered closed without a price; doses batch-checked, single, never deleted, corrected only by an entered-in-error mark; growth one per visit");
}
// Register export layouts: inserted as drafts; verifying needs a reviewer and a note; one verified
// layout per register; verified and retired versions are frozen; only drafts can be deleted.
{
  const f = "11111111-1111-4111-8111-111111111111", u = "22222222-2222-4222-8222-222222222222";
  const refused = async (statement, label) => {
    let rejected = false;
    try { await db.exec(statement); } catch { rejected = true; }
    if (!rejected) throw new Error(`Register layout constraint not enforced: ${label}`);
  };
  const l1 = "abababab-abab-4bab-8bab-abababab0001", l2 = "abababab-abab-4bab-8bab-abababab0002", l3 = "abababab-abab-4bab-8bab-abababab0003";
  const columns = `'[{"source":"fullName","heading":"Full names"}]'::jsonb`;
  const layout = (id, version, kind = "ANC_MOH405", status = "DRAFT", cols = columns) => `INSERT INTO "RegisterLayout" ("id", "facilityId", "kind", "version", "status", "title", "sourceNote", "columns", "createdById", "updatedAt")
    VALUES ('${id}', '${f}', '${kind}', ${version}, '${status}', 'Synthetic layout', 'Synthetic source note', ${cols}, '${u}', CURRENT_TIMESTAMP)`;
  const verify = id => `UPDATE "RegisterLayout" SET "status" = 'ACTIVE', "verifiedById" = '${u}', "verifiedAt" = CURRENT_TIMESTAMP, "verificationNote" = 'Synthetic: compared with the printed register' WHERE "id" = '${id}'`;
  await refused(layout(l1, 1, "ANC_MOH405", "ACTIVE"), "A layout was inserted already verified");
  await refused(layout(l1, 1, "MOH_705"), "An unknown register was accepted");
  await refused(layout(l1, 1, "ANC_MOH405", "DRAFT", `'[]'::jsonb`), "A layout without columns was accepted");
  await refused(layout(l1, 1, "ANC_MOH405", "DRAFT", `'{"source":"fullName"}'::jsonb`), "Layout columns that are not a list were accepted");
  await db.exec(layout(l1, 1));
  await db.exec(`UPDATE "RegisterLayout" SET "columns" = '[{"source":"hivTest","heading":"HIV"}]'::jsonb WHERE "id" = '${l1}'`);
  await refused(`UPDATE "RegisterLayout" SET "status" = 'ACTIVE' WHERE "id" = '${l1}'`, "A layout was verified without a reviewer and note");
  await refused(`UPDATE "RegisterLayout" SET "status" = 'ACTIVE', "verifiedById" = '${u}', "verifiedAt" = CURRENT_TIMESTAMP, "verificationNote" = 'short' WHERE "id" = '${l1}'`, "A layout was verified with a too-short note");
  await db.exec(verify(l1));
  await refused(`UPDATE "RegisterLayout" SET "columns" = '[{"source":"fullName","heading":"Changed"}]'::jsonb WHERE "id" = '${l1}'`, "A verified layout's columns were edited");
  await refused(`UPDATE "RegisterLayout" SET "title" = 'Changed' WHERE "id" = '${l1}'`, "A verified layout was edited");
  await refused(`UPDATE "RegisterLayout" SET "kind" = 'PNC_REGISTER' WHERE "id" = '${l1}'`, "A layout's register changed");
  await refused(`UPDATE "RegisterLayout" SET "status" = 'DRAFT', "verifiedById" = NULL, "verifiedAt" = NULL, "verificationNote" = NULL WHERE "id" = '${l1}'`, "A verified layout moved back to draft");
  await refused(`DELETE FROM "RegisterLayout" WHERE "id" = '${l1}'`, "A verified layout was deleted");
  await db.exec(layout(l2, 2));
  await refused(verify(l2), "A second layout of one register was verified");
  await db.exec(`UPDATE "RegisterLayout" SET "status" = 'RETIRED', "retiredAt" = CURRENT_TIMESTAMP WHERE "id" = '${l1}'`);
  await db.exec(verify(l2));
  await refused(`UPDATE "RegisterLayout" SET "status" = 'ACTIVE', "retiredAt" = NULL WHERE "id" = '${l1}'`, "A retired layout was verified again");
  await refused(layout(l3, 2), "Two layouts of one register shared a version");
  await db.exec(layout(l3, 1, "PNC_REGISTER"));
  await db.exec(`DELETE FROM "RegisterLayout" WHERE "id" = '${l3}'`);
  console.log("verified register layouts: drafts editable, one verified per register with a reviewer note, frozen once verified, forward-only status");
}
// Monthly MOH summary forms: inserted as drafts; DRAFT -> IN_REVIEW -> DRAFT | APPROVED only;
// approval by someone who did not prepare it, with a note; approved revisions frozen; corrections
// follow the approved revision; nothing deleted; one revision chain per facility, form and month.
{
  const f = "11111111-1111-4111-8111-111111111111", u = "22222222-2222-4222-8222-222222222222", r = "22222222-2222-4222-8222-222222222223";
  const refused = async (statement, label) => {
    let rejected = false;
    try { await db.exec(statement); } catch { rejected = true; }
    if (!rejected) throw new Error(`Summary report constraint not enforced: ${label}`);
  };
  const s1 = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcd0001", s2 = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcd0002", s3 = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcd0003";
  const report = (id, { form = "MOH717", month = "2026-11", revision = 1, previous = "NULL", status = "DRAFT", reason = "NULL" } = {}) => `INSERT INTO "SummaryReport" ("id", "facilityId", "formCode", "formVersion", "month", "revision", "previousId", "status", "payload", "emrSnapshot", "payloadHash", "preparedById", "contributorIds", "correctionReason", "updatedAt")
    VALUES ('${id}', '${f}', '${form}', 'MOH717-2019-04', '${month}', ${revision}, ${previous}, '${status}', '{"cells":{}}'::jsonb, '{"cells":{}}'::jsonb, 'synthetic-hash', '${u}', ARRAY['${u}']::uuid[], ${reason}, CURRENT_TIMESTAMP)`;
  const approve = (id, reviewer = r, note = "'Checked against the registers'") => `UPDATE "SummaryReport" SET "status" = 'APPROVED', "reviewedById" = '${reviewer}', "reviewedAt" = CURRENT_TIMESTAMP, "reviewNote" = ${note} WHERE "id" = '${id}'`;
  await refused(report(s1, { status: "APPROVED" }), "A report was inserted already approved");
  await refused(report(s1, { form: "MOH705" }), "An unknown form was accepted");
  await refused(report(s1, { month: "2026-13" }), "An impossible month was accepted");
  await refused(report(s1, { revision: 2 }), "A correction without a previous revision was accepted");
  await db.exec(report(s1));
  await refused(report(s3), "A second first revision of one form and month was accepted");
  await db.exec(`UPDATE "SummaryReport" SET "payload" = '{"cells":{"A.7|number":1}}'::jsonb WHERE "id" = '${s1}'`);
  await refused(approve(s1), "A draft was approved without review");
  await db.exec(`UPDATE "SummaryReport" SET "status" = 'IN_REVIEW' WHERE "id" = '${s1}'`);
  await refused(`UPDATE "SummaryReport" SET "payload" = '{"cells":{}}'::jsonb WHERE "id" = '${s1}'`, "A report waiting for review was edited");
  await refused(approve(s1, u), "A report was approved by the person who prepared it");
  await refused(approve(s1, r, "NULL"), "A report was approved without a note");
  await refused(`UPDATE "SummaryReport" SET "month" = '2026-10' WHERE "id" = '${s1}'`, "A report's month changed");
  await db.exec(approve(s1));
  await refused(`UPDATE "SummaryReport" SET "payload" = '{"cells":{"A.7|number":2}}'::jsonb WHERE "id" = '${s1}'`, "An approved report was edited");
  await refused(`UPDATE "SummaryReport" SET "status" = 'DRAFT' WHERE "id" = '${s1}'`, "An approved report moved back to draft");
  await refused(`DELETE FROM "SummaryReport" WHERE "id" = '${s1}'`, "A report was deleted");
  await refused(report(s2, { revision: 2, previous: `'${s1}'`, reason: "'short'" }), "A correction without a proper reason was accepted");
  await refused(report(s2, { revision: 3, previous: `'${s1}'`, reason: "'Late registers found for the month'" }), "A correction skipped a revision number");
  await refused(report(s2, { month: "2026-10", revision: 2, previous: `'${s1}'`, reason: "'Late registers found for the month'" }), "A correction of another month was accepted");
  await db.exec(report(s2, { revision: 2, previous: `'${s1}'`, reason: "'Late registers found for the month'" }));
  await refused(report(s3, { revision: 2, previous: `'${s1}'`, reason: "'A second correction of the same revision'" }), "One revision was corrected twice");
  await refused(report(s3, { revision: 3, previous: `'${s2}'`, reason: "'Correcting a revision that is still a draft'" }), "A draft revision was corrected");
  await db.exec(report(s3, { form: "MOH711" }));
  console.log("verified summary reports: drafted, reviewed and approved by someone else with a note, frozen once approved, corrected by a following revision, never deleted");
}
await db.close();
