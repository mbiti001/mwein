import { verifyMandatoryMfa } from "./e2e-mfa-enforcement.mjs";
import { verifyCancellationTransaction } from "./e2e-cancellation-transaction.mjs";
import { verifyFinancialAbort } from "./e2e-financial-abort.mjs";
import { verifyAssessmentLifecycle } from "./e2e-assessment-lifecycle.mjs";
import { verifyAssessmentRevision } from "./e2e-assessment-revision.mjs";
import { verifyAssessmentHistory } from "./e2e-assessment-history.mjs";
import { verifyAssessmentCapture } from "./e2e-assessment-capture.mjs";
import { verifyAssessmentHistoryDisclosure } from "./e2e-assessment-history-disclosure.mjs";
import { verifyPrivacy } from "./e2e-privacy.mjs";
import { verifySupplyDocuments } from "./e2e-supply-documents.mjs";
import { verifyDocumentNumbering } from "./e2e-document-numbering.mjs";
import { verifyChildWelfare } from "./e2e-cwc.mjs";
import { verifyRegisterExports } from "./e2e-register-exports.mjs";
import { verifySummaryReports } from "./e2e-summary-reports.mjs";
import { createHmac, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createE2eDatabase } from "./e2e-database.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nextCli = path.join(root, "node_modules/next/dist/bin/next");
const prismaCli = path.join(root, "node_modules/prisma/build/index.js");
const adminPassword = "Mwein-E2E-Password-2026!";
const authSecret = "mwein-e2e-auth-secret-at-least-thirty-two-characters";
const childProcesses = new Set();

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate a local test port"));
        return;
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

function run(command, args, env) {
  console.log(`E2E setup: ${path.basename(command)} ${args.join(" ")}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    childProcesses.add(child);
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`E2E setup timed out after 90 seconds: ${path.basename(command)} ${args.join(" ")}\n${output}`));
    }, 90_000);
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.once("error", (error) => { clearTimeout(timer); childProcesses.delete(child); reject(error); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      childProcesses.delete(child);
      if (code === 0) resolve(output);
      else reject(new Error(`${command} ${args.join(" ")} failed (${code})\n${output}`));
    });
  });
}

async function waitForServer(origin, child) {
  const deadline = Date.now() + 60_000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error(`Next.js exited before becoming ready (${child.exitCode})`);
    try {
      const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(5_000) });
      if (response.ok) return;
      lastError = new Error(`Health check returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Next.js did not become ready: ${lastError}`);
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.once("exit", resolve)),
    new Promise((resolve) => setTimeout(resolve, 5_000)),
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function diagnosisSelectionToken(selection) {
  const payload = Buffer.from(JSON.stringify({ ...selection, expiresAt: Date.now() + 600_000 })).toString("base64url");
  const signature = createHmac("sha256", authSecret).update(`diagnosis-selection\u001f${payload}`).digest("base64url");
  return `${payload}.${signature}`;
}

const steps = [];
steps.push = function (...items) {
  items.forEach((item) => console.log(`E2E: ${item}`));
  return Array.prototype.push.apply(this, items);
};
let sessionCookie = "";
let origin = "";

async function api(label, pathname, options = {}) {
  const response = await fetch(`${origin}${pathname}`, {
    ...options,
    signal: AbortSignal.timeout(30_000),
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(sessionCookie ? { cookie: sessionCookie } : {}),
      ...(options.method && options.method !== "GET" ? { origin } : {}),
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(`${label} failed (${response.status}): ${JSON.stringify(body)}`);
  steps.push(label);
  return { response, body };
}

async function requestWithCookie(pathname, cookie, options = {}) {
  const response = await fetch(`${origin}${pathname}`, {
    ...options,
    signal: AbortSignal.timeout(30_000),
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
      ...(options.method && options.method !== "GET" ? { origin } : {}),
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

async function authenticate(facilityCode, email) {
  const result = await requestWithCookie("/api/auth/login", "", {
    method: "POST",
    body: JSON.stringify({ facilityCode, email, password: adminPassword }),
  });
  assert(result.response.ok, `Authentication failed for ${facilityCode}/${email}: ${JSON.stringify(result.body)}`);
  const cookie = result.response.headers.get("set-cookie")?.split(";")[0] || "";
  assert(cookie, `Authentication did not issue a session for ${facilityCode}/${email}`);
  return { ...result, cookie };
}

let pg;
let databaseBackend;
const configuredDbPort = Number(process.env.E2E_DB_PORT || 0);
const configuredAppPort = Number(process.env.E2E_APP_PORT || 0);
const dbPort = configuredDbPort > 0 ? configuredDbPort : await availablePort();
const appPort = configuredAppPort > 0 ? configuredAppPort : await availablePort();

let nextProcess;
let nextOutput = "";

try {
  databaseBackend = await createE2eDatabase({ pglitePort: dbPort });
  pg = databaseBackend.pg;
  console.log(`E2E test database: ${databaseBackend.kind}`);
  const baseDatabaseUrl = databaseBackend.databaseUrl;
  const applicationDatabaseUrl = databaseBackend.applicationDatabaseUrl;
  const commonEnvironment = {
    DATABASE_URL: baseDatabaseUrl,
    BOOTSTRAP_ADMIN_PASSWORD: adminPassword,
    AUTH_SECRET: authSecret,
  };

  await run(process.execPath, [prismaCli, "migrate", "deploy"], commonEnvironment);
  steps.push("deploy all Prisma migrations");
  await run(process.execPath, ["scripts/bootstrap.mjs"], commonEnvironment);
  steps.push("bootstrap facility, roles, administrator and catalogue");

  const facility = (await pg.query(`SELECT "id", "code" FROM "Facility" WHERE "code" = 'MMS'`)).rows[0];
  const admin = (await pg.query(`SELECT "id", "passwordHash" FROM "User" WHERE "facilityId" = $1 AND "email" = 'admin@mwein.local'`, [facility.id])).rows[0];
  const otherFacilityId = randomUUID();
  const receptionUserId = randomUUID();
  const otherReceptionUserId = randomUUID();
  const laboratoryUserId = randomUUID();
  const temporaryUserId = randomUUID();
  const systemOnlyUserId = randomUUID();
  await pg.query(`INSERT INTO "Facility" ("id", "code", "name", "updatedAt") VALUES ($1, 'OTHER', 'Other Test Facility', CURRENT_TIMESTAMP)`, [otherFacilityId]);
  const otherDiagnosticReviewerId = randomUUID();
  await pg.query(`INSERT INTO "User" ("id", "facilityId", "email", "displayName", "passwordHash", "mustChangePassword", "updatedAt") VALUES ($1, $2, 'diagnostic.other@example.test', 'Synthetic other-facility clinician', $3, false, CURRENT_TIMESTAMP)`, [otherDiagnosticReviewerId, otherFacilityId, admin.passwordHash]);
  await pg.query(`INSERT INTO "UserRole" ("userId", "roleId") SELECT $1, "id" FROM "Role" WHERE "code" = 'CLINICIAN'`, [otherDiagnosticReviewerId]);
  await pg.query(
    `INSERT INTO "User" ("id", "facilityId", "email", "displayName", "passwordHash", "mustChangePassword", "updatedAt") VALUES
      ($1, $2, 'shared.user@example.test', 'MMS reception', $3, false, CURRENT_TIMESTAMP),
      ($4, $5, 'shared.user@example.test', 'Other reception', $3, false, CURRENT_TIMESTAMP),
      ($6, $2, 'laboratory@example.test', 'MMS laboratory', $3, false, CURRENT_TIMESTAMP),
      ($7, $2, 'temporary@example.test', 'Temporary account', $3, true, CURRENT_TIMESTAMP)`,
    [receptionUserId, facility.id, admin.passwordHash, otherReceptionUserId, otherFacilityId, laboratoryUserId, temporaryUserId],
  );
  await pg.query(
    `INSERT INTO "UserRole" ("userId", "roleId") VALUES
      ($1, (SELECT "id" FROM "Role" WHERE "code" = 'RECEPTION')),
      ($2, (SELECT "id" FROM "Role" WHERE "code" = 'RECEPTION')),
      ($3, (SELECT "id" FROM "Role" WHERE "code" = 'LABORATORY')),
      ($4, (SELECT "id" FROM "Role" WHERE "code" = 'RECEPTION'))`,
    [receptionUserId, otherReceptionUserId, laboratoryUserId, temporaryUserId],
  );
  await pg.query(
    `INSERT INTO "User" ("id", "facilityId", "email", "displayName", "passwordHash", "mustChangePassword", "updatedAt")
     VALUES ($1, $2, 'system.only@example.test', 'System-only administrator', $3, false, CURRENT_TIMESTAMP)`,
    [systemOnlyUserId, facility.id, admin.passwordHash],
  );
  await pg.query(
    `INSERT INTO "UserRole" ("userId", "roleId") VALUES ($1, (SELECT "id" FROM "Role" WHERE "code" = 'SYSTEM_ADMIN'))`,
    [systemOnlyUserId],
  );
  for (const [email, displayName, roleCode] of [
    ["privacy@example.test", "MMS privacy officer", "DATA_PROTECTION_OFFICER"],
    ["hr.admin@example.test", "MMS HR administrator", "HR_ADMIN"],
    ["nurse@example.test", "MMS nurse", "NURSE"],
    ["clinician@example.test", "MMS clinician", "CLINICIAN"],
    ["reception@example.test", "MMS reception", "RECEPTION"],
    ["clinician.cover@example.test", "MMS clinician cover", "CLINICIAN_COVER"],
    ["mfa.staff@example.test", "MFA test clinician", "CLINICIAN"],
    ["mfa.lock@example.test", "MFA lock test clinician", "CLINICIAN"],
    ["mfa.recover@example.test", "MFA recovery test clinician", "CLINICIAN"],
    ["mfa.admin@example.test", "MFA recovery administrator", "FACILITY_ADMIN"],
    ["mfa.enforcement@example.test", "Mandatory MFA test clinician", "CLINICIAN"],
    ["imaging@example.test", "MMS imaging", "IMAGING"],
    ["pharmacy@example.test", "MMS pharmacy manager", "PHARMACY_MANAGER"],
    ["billing@example.test", "MMS billing", "BILLING"],
    ["medical.director@example.test", "MMS medical director", "MEDICAL_DIRECTOR"],
    ["finance.manager@example.test", "MMS finance manager", "FINANCE_MANAGER"],
    ["facility.admin@example.test", "MMS facility administrator", "FACILITY_ADMIN"],
  ]) {
    const roleUserId = randomUUID();
    await pg.query(`INSERT INTO "User" ("id", "facilityId", "email", "displayName", "passwordHash", "mustChangePassword", "updatedAt") VALUES ($1, $2, $3, $4, $5, false, CURRENT_TIMESTAMP)`, [roleUserId, facility.id, email, displayName, admin.passwordHash]);
    await pg.query(`INSERT INTO "UserRole" ("userId", "roleId") VALUES ($1, (SELECT "id" FROM "Role" WHERE "code" = $2))`, [roleUserId, roleCode]);
  }
  await pg.query(
    `INSERT INTO "UserRole" ("userId", "roleId")
     SELECT $1, "id" FROM "Role"
     WHERE "code" IN ('RECEPTION', 'NURSE', 'CLINICIAN', 'LABORATORY', 'IMAGING', 'PHARMACY_MANAGER', 'BILLING', 'FINANCE_MANAGER', 'MEDICAL_DIRECTOR', 'DATA_PROTECTION_OFFICER')
     ON CONFLICT DO NOTHING`,
    [admin.id],
  );
  const otherPrivacyUserId = randomUUID();
  await pg.query(`INSERT INTO "User" ("id", "facilityId", "email", "displayName", "passwordHash", "mustChangePassword", "updatedAt") VALUES ($1, $2, 'privacy@example.test', 'Other facility privacy officer', $3, false, CURRENT_TIMESTAMP)`, [otherPrivacyUserId, otherFacilityId, admin.passwordHash]);
  await pg.query(`INSERT INTO "UserRole" ("userId", "roleId") SELECT $1, "id" FROM "Role" WHERE "code" = 'DATA_PROTECTION_OFFICER'`, [otherPrivacyUserId]);
  steps.push("seed duplicate-email tenants and least-privilege roles");
  const medicine = (
    await pg.query(
      `SELECT "id" FROM "CatalogItem" WHERE "facilityId" = $1 AND "code" = 'PARACETAMOL_500'`,
      [facility.id],
    )
  ).rows[0];
  assert(facility && medicine, "Bootstrap did not create the E2E facility and medicine");
  const storeId = randomUUID();
  const batchId = randomUUID();
  const locationBalanceId = randomUUID();
  const expiryDate = new Date();
  expiryDate.setUTCFullYear(expiryDate.getUTCFullYear() + 2);
  await pg.query(
    `INSERT INTO "Store" ("id", "facilityId", "code", "name") VALUES ($1, $2, 'MAIN', 'Main pharmacy')`,
    [storeId, facility.id],
  );
  await pg.query(
    `INSERT INTO "InventoryBatch" ("id", "catalogItemId", "batchNumber", "expiryDate", "quantityReceived", "quantityAvailable", "unitCost")
     VALUES ($1, $2, 'E2E-PARA-001', $3, 100, 100, 2.50)`,
    [batchId, medicine.id, expiryDate.toISOString().slice(0, 10)],
  );
  await pg.query(
    `INSERT INTO "InventoryLocationBalance" ("id", "storeId", "batchId", "quantity", "updatedAt")
     VALUES ($1, $2, $3, 100, CURRENT_TIMESTAMP)`,
    [locationBalanceId, storeId, batchId],
  );
  steps.push("seed isolated pharmacy stock fixture");

  origin = `http://127.0.0.1:${appPort}`;
  const productionServer = process.env.E2E_PRODUCTION === "1";
  nextProcess = spawn(process.execPath, [nextCli, productionServer ? "start" : "dev", ...(productionServer ? [] : ["--webpack"]), "--hostname", "127.0.0.1", "-p", String(appPort)], {
    cwd: root,
    env: {
      ...process.env,
      DATABASE_URL: applicationDatabaseUrl,
      AUTH_SECRET: authSecret,
      APP_ORIGIN: origin,
      MFA_REQUIRED: "false",
      NODE_ENV: productionServer ? "production" : "development",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  childProcesses.add(nextProcess);
  console.log("E2E: waiting for application health (60-second deadline)");
  nextProcess.stdout.on("data", (chunk) => (nextOutput += chunk));
  nextProcess.stderr.on("data", (chunk) => (nextOutput += chunk));
  await waitForServer(origin, nextProcess).catch((error) => {
    throw new Error(`${error.message}\n${nextOutput}`);
  });
  steps.push("start application and verify database health");

  const missingOrigin = await fetch(`${origin}/api/auth/login`, {
    signal: AbortSignal.timeout(30_000),
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ facilityCode: "MMS", email: "admin@mwein.local", password: adminPassword }),
  });
  assert(missingOrigin.status === 403, "A cross-origin mutation without an Origin header was accepted");
  steps.push("reject mutation requests without the configured application origin");

  if (process.env.E2E_KEEP_TEMPORARY_PASSWORD !== "1") {
    const temporaryLogin = await authenticate("MMS", "temporary@example.test");
    assert(temporaryLogin.body.user.mustChangePassword === true, "Temporary account was not forced to change its password");
    const temporaryBlocked = await requestWithCookie("/api/visits", temporaryLogin.cookie);
    assert(temporaryBlocked.response.status === 403, "Temporary account could access records before changing its password");
    const permanentPassword = "Mwein-E2E-Permanent-Password-2026!";
    const changedPassword = await requestWithCookie("/api/auth/password", temporaryLogin.cookie, {
      method: "POST",
      body: JSON.stringify({ currentPassword: adminPassword, newPassword: permanentPassword }),
    });
    assert(changedPassword.response.ok, `Temporary password replacement failed: ${JSON.stringify(changedPassword.body)}`);
    const temporaryAllowed = await requestWithCookie("/api/visits", temporaryLogin.cookie);
    assert(temporaryAllowed.response.ok, "Account remained blocked after replacing its temporary password");
    steps.push("enforce temporary-password replacement before record access");
  }

  const systemOnlyLogin = await authenticate("MMS", "system.only@example.test");
  const systemOnlyClinical = await requestWithCookie("/api/visits", systemOnlyLogin.cookie);
  const systemOnlyAdministration = await requestWithCookie("/api/admin/overview", systemOnlyLogin.cookie);
  assert(systemOnlyClinical.response.status === 403, "A system-administrator-only account could open clinical visits");
  assert(systemOnlyAdministration.response.ok, "A system-administrator-only account could not open administration");
  steps.push("keep system-administrator-only accounts out of clinical records");

  const login = await api("authenticate system administrator", "/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ facilityCode: "MMS", email: "admin@mwein.local", password: adminPassword }),
  });
  sessionCookie = login.response.headers.get("set-cookie")?.split(";")[0] || "";
  assert(sessionCookie, "Login did not issue a session cookie");

  const identityBoundary = await api("verify workforce identity boundary", "/api/admin/identity");
  assert(identityBoundary.body.configuration.configured === false && identityBoundary.body.roles.every((item) => item.code !== "SYSTEM_ADMIN"), "Identity boundary was enabled without OIDC or exposed system-administrator mapping");
  const catalogueBeforeSchedule = await api("load catalogue pricing", "/api/catalog");
  const scheduledItem = catalogueBeforeSchedule.body.items.find(item => item.code === "PARACETAMOL_500");
  assert(scheduledItem, "Seeded medicine was absent from the catalogue");
  const scheduledUnitPrice = Number(scheduledItem.unitPrice) + 5;
  const scheduledDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  await api("schedule effective catalogue price", "/api/catalog", {
    method: "PATCH",
    body: JSON.stringify({
      ...scheduledItem,
      unitPrice: scheduledUnitPrice,
      priceEffectiveFrom: scheduledDate,
      priceChangeReason: "E2E approved future tariff test",
    }),
  });
  const catalogueAfterSchedule = await api("verify scheduled catalogue price", "/api/catalog");
  const scheduledResult = catalogueAfterSchedule.body.items.find(item => item.id === scheduledItem.id);
  assert(Number(scheduledResult.unitPrice) === Number(scheduledItem.unitPrice), "Future tariff changed today's catalogue price");
  assert(Number(scheduledResult.upcomingPrice?.unitPrice) === scheduledUnitPrice, "Future tariff was not retained in the price schedule");
  const safetyDraft = await api("create governed medication safety draft", "/api/admin/medication-safety", { method: "POST", body: JSON.stringify({ action: "CREATE_DRAFT", code: "E2E-SAFETY", version: "1.0", severity: "WARNING", primaryConceptId: "paracetamol", sourceReference: "E2E governed protocol version 1", rule: { kind: "ALLERGY", message: "E2E governed allergy test warning." } }) });
  const medicalDirector = await authenticate("MMS", "medical.director@example.test");
  const safetyApproval = await requestWithCookie("/api/admin/medication-safety", medicalDirector.cookie, { method: "POST", body: JSON.stringify({ action: "APPROVE", id: safetyDraft.body.rule.id, reason: "Independent E2E clinical governance review completed" }) });
  assert(safetyApproval.response.ok && safetyApproval.body.rule.status === "APPROVED", `Independent medication-rule approval failed: ${JSON.stringify(safetyApproval.body)}`);
  steps.push("verify two-person medication safety governance");
  const operationsEvidence = await api("record operations evidence", "/api/admin/operations-evidence", { method: "POST", body: JSON.stringify({ action: "CREATE", kind: "AUDIT_EXPORT", status: "SUCCESS", title: "E2E verified audit export", occurredAt: new Date().toISOString(), evidenceReference: "e2e://audit-export/checksum", notes: "Integration-test evidence only" }) });
  const facilityAdministrator = await authenticate("MMS", "facility.admin@example.test");
  const evidenceVerification = await requestWithCookie("/api/admin/operations-evidence", facilityAdministrator.cookie, { method: "POST", body: JSON.stringify({ action: "VERIFY", id: operationsEvidence.body.record.id, note: "Independent E2E verification complete" }) });
  assert(evidenceVerification.response.ok && evidenceVerification.body.record.verifiedAt, `Operations evidence verification failed: ${JSON.stringify(evidenceVerification.body)}`);
  steps.push("verify two-person operations evidence register");

  const patientResult = await api("register patient", "/api/patients", {
    method: "POST",
    body: JSON.stringify({
      givenName: "Amina",
      familyName: "E2E Patient",
      dateOfBirth: "1992-04-14",
      sexAtBirth: "FEMALE",
      phone: "+254700000001",
      shaNumber: "SHA-E2E-0001",
      county: "Nairobi",
      subcounty: "Westlands",
      preferredLanguage: "English",
      treatmentConsent: true,
      electronicRecordConsent: true,
      messagingConsent: true,
    }),
  });
  const patient = patientResult.body.patient;
  assert(patient.patientNumber?.startsWith("MMS-"), "Patient number was not assigned");
  const dependantResult = await api("register dependant sharing guardian phone", "/api/patients", {
    method: "POST",
    body: JSON.stringify({
      registrationMode: "GUARDIAN_ASSISTED", givenName: "Child", familyName: "E2E Patient", estimatedAgeYears: 4,
      sexAtBirth: "MALE", phone: "+254700000001", county: "Nairobi", subcounty: "Westlands",
      treatmentConsent: true, electronicRecordConsent: true, messagingConsent: false,
      representativeName: "Amina E2E Patient", representativeRelationship: "Parent",
    }),
  });
  assert(dependantResult.response.status === 201 && dependantResult.body.patient.identityStatus === "REPRESENTATIVE_ASSERTED", "Shared guardian phone was treated as a unique identity");
  const unidentifiedResult = await api("register unidentified emergency patient", "/api/patients", {
    method: "POST",
    body: JSON.stringify({ registrationMode: "EMERGENCY_UNKNOWN", lawfulBasis: "VITAL_INTERESTS", emergencyReason: "Patient arrived unconscious without identification" }),
  });
  assert(unidentifiedResult.response.status === 201 && unidentifiedResult.body.patient.identityStatus === "UNIDENTIFIED" && unidentifiedResult.body.patient.restricted === true, "Emergency registration invented identity or failed to restrict the record");
  steps.push("verify shared guardian contact and unidentified emergency registration");
  const unknownId = unidentifiedResult.body.patient.id;
  const identityCorrection = { givenName: "Identified", familyName: "Emergency Test", estimatedAgeYears: 40, sexAtBirth: "UNKNOWN", identifierType: "OTHER", identifierValue: "E2E-RECONCILE-001", evidenceType: "REPRESENTATIVE_DOCUMENT", evidenceReference: "E2E-IDENTITY-EVIDENCE", reason: "Representative presented identity evidence for review" };
  const corrected = await api("document emergency identity without national verification", `/api/patients/${unknownId}/identity-reconciliation`, { method: "POST", body: JSON.stringify(identityCorrection) });
  assert(corrected.body.patient.identityStatus === "DOCUMENTED" && corrected.body.patient.restricted === true, "Reconciliation invented national verification or cleared restrictions");
  const conflict = await requestWithCookie(`/api/patients/${patient.id}/identity-reconciliation`, sessionCookie, { method: "POST", body: JSON.stringify(identityCorrection) });
  assert(conflict.response.status === 409, "Duplicate identifier assignment was permitted");
  const reversedIdentity = await api("reverse latest identity correction with retained provenance", `/api/patients/${unknownId}/identity-reconciliation`, { method: "POST", body: JSON.stringify({ action: "REVERSE", recordId: corrected.body.reconciliation.id, reason: "Evidence attributed to wrong person; reviewed reversal" }) });
  assert(reversedIdentity.body.patient.identityStatus === "UNIDENTIFIED" && reversedIdentity.body.patient.restricted, "Reversal did not restore the emergency identity safely");
  const historyIdentity = await api("read identity correction history", `/api/patients/${unknownId}/identity-reconciliation`);
  assert(historyIdentity.body.history[0].reversedAt && !historyIdentity.body.history[0].reversible, "Reversal history was not retained");

  await verifyPrivacy({ api, requestWithCookie, authenticate, patient, assert, steps, origin, pg });
  const retiredRights = await requestWithCookie("/api/admin/patient-rights", sessionCookie);
  const deniedRights = await requestWithCookie("/api/admin/patient-rights", systemOnlyLogin.cookie);
  const disabledExchange = await requestWithCookie("/api/admin/exchange", sessionCookie, { method: "POST", body: JSON.stringify({ action: "SEND", id: randomUUID() }) });
  assert(retiredRights.response.status === 410 && deniedRights.response.status === 403, "Duplicate rights workflow exposed records or bypassed privacy permission");
  assert(disabledExchange.response.status === 503, "Unvalidated exchange transport was enabled");
  steps.push("verify duplicate rights workflow is retired and draft exchange cannot send");

  await pg.query(`UPDATE "CatalogPriceVersion" SET "unitPrice" = 650 WHERE "catalogItemId" IN (SELECT "id" FROM "CatalogItem" WHERE "facilityId" = $1 AND "code" = 'CONSULT-OUTPATIENT')`, [facility.id]);
  const shaCancellationVisit = await api("open visit for SHA eligibility outcome", "/api/visits", {
    method: "POST",
    body: JSON.stringify({ patientId: patient.id, clinic: "Outpatient", priority: "ROUTINE", visitType: "WALK_IN" }),
  });
  assert(Number(shaCancellationVisit.body.visit.invoice.items[0].unitPrice) === 650 && shaCancellationVisit.body.visit.invoice.items[0].priceVersionId, "Check-in did not use the clinic tariff and price version");
  await pg.query(`UPDATE "CatalogPriceVersion" SET "unitPrice" = 500 WHERE "catalogItemId" IN (SELECT "id" FROM "CatalogItem" WHERE "facilityId" = $1 AND "code" = 'CONSULT-OUTPATIENT')`, [facility.id]);
  await verifyCancellationTransaction({ pg, visitId: shaCancellationVisit.body.visit.id, actorId: admin.id, facilityId: facility.id, assert, steps,
    request: () => requestWithCookie(`/api/visits/${shaCancellationVisit.body.visit.id}/cancel`, sessionCookie, {
    method: "POST",
    body: JSON.stringify({
      reasonCode: "SHA_BENEFIT_OR_ELIGIBILITY",
      shaOutcome: "BENEFIT_NOT_COVERED",
      shaEligibilityReference: "SHA-ELIG-E2E-0001",
      details: "Routine service was not available under the verified benefit; patient advised on alternatives.",
    }),
    }),
  });
  const cancelledState = (await pg.query(
    `SELECT v."status" AS "visitStatus", i."status" AS "invoiceStatus", c."shaOutcome", c."shaEligibilityReference", c."policyVersion",
            (SELECT COUNT(*)::int FROM "QueueEntry" q WHERE q."visitId" = v."id" AND q."status" = 'CANCELLED') AS "cancelledQueues"
     FROM "Visit" v
     JOIN "Invoice" i ON i."visitId" = v."id"
     JOIN "VisitCancellation" c ON c."visitId" = v."id"
     WHERE v."id" = $1`,
    [shaCancellationVisit.body.visit.id],
  )).rows[0];
  assert(cancelledState.visitStatus === "CANCELLED" && cancelledState.invoiceStatus === "VOID", "Cancellation did not close the visit and void its invoice");
  assert(cancelledState.shaOutcome === "BENEFIT_NOT_COVERED" && cancelledState.shaEligibilityReference === "SHA-ELIG-E2E-0001" && cancelledState.policyVersion, "SHA cancellation evidence was not retained");
  assert(cancelledState.cancelledQueues === 1, "Cancellation left an active queue entry");
  const closedConsultation = await requestWithCookie(`/api/visits/${shaCancellationVisit.body.visit.id}/consultation`, sessionCookie, {
    method: "POST",
    body: JSON.stringify({ action: "SAVE_NOTES", expectedRevision: null, data: { chiefComplaint: "Stale screen", historyPresentingIllness: "Attempt after cancellation", generalExamination: "Not performed", disposition: "OUTPATIENT" } }),
  });
  assert(closedConsultation.response.status === 409, "A cancelled visit accepted consultation changes");

  const emergencyVisit = await api("open emergency visit for SHA safeguard", "/api/visits", {
    method: "POST",
    body: JSON.stringify({ patientId: patient.id, clinic: "Emergency", priority: "EMERGENCY", visitType: "EMERGENCY" }),
  });
  const emergencyShaCancellation = await requestWithCookie(`/api/visits/${emergencyVisit.body.visit.id}/cancel`, sessionCookie, {
    method: "POST",
    body: JSON.stringify({
      reasonCode: "SHA_BENEFIT_OR_ELIGIBILITY",
      shaOutcome: "COVERAGE_INACTIVE",
      shaEligibilityReference: "SHA-ELIG-E2E-EMERGENCY",
      details: "Emergency eligibility safeguard test.",
    }),
  });
  assert(emergencyShaCancellation.response.status === 409 && emergencyShaCancellation.body.reason?.includes("Do not delay"), "SHA eligibility was allowed to cancel emergency care");
  await api("redirect emergency visit without using eligibility as a barrier", `/api/visits/${emergencyVisit.body.visit.id}/cancel`, {
    method: "POST",
    body: JSON.stringify({ reasonCode: "CLINICAL_REDIRECTION", details: "Transferred to a higher-acuity emergency department with handover documented." }),
  });
  steps.push("verify governed cancellation and SHA emergency-care safeguard");

  const adolescentResult = await api("register adolescent ANC patient", "/api/patients", {
    method: "POST",
    body: JSON.stringify({
      givenName: "Safiya",
      familyName: "ANC Safety",
      estimatedAgeYears: 14,
      sexAtBirth: "FEMALE",
      phone: "+254700000014",
      county: "Nairobi",
      subcounty: "Westlands",
      preferredLanguage: "English",
      treatmentConsent: true,
      electronicRecordConsent: true,
      messagingConsent: false,
    }),
  });
  const adolescent = adolescentResult.body.patient;
  const unconfirmedAnc = await requestWithCookie("/api/visits", sessionCookie, {
    method: "POST",
    body: JSON.stringify({ patientId: adolescent.id, clinic: "ANC", priority: "ROUTINE", visitType: "WALK_IN" }),
  });
  assert(unconfirmedAnc.response.status === 422, "ANC admitted a patient without pregnancy confirmation");
  steps.push("block unconfirmed routine ANC admission");
  const negativeAnc = await requestWithCookie("/api/visits", sessionCookie, {
    method: "POST",
    body: JSON.stringify({ patientId: adolescent.id, clinic: "ANC", priority: "ROUTINE", visitType: "WALK_IN", ancEvidence: { result: "NEGATIVE", method: "FACILITY_LAB", testedAt: new Date().toISOString().slice(0, 10), evidenceReference: "UPT-E2E-NEGATIVE", consentConfirmed: true } }),
  });
  assert(negativeAnc.response.status === 422, "ANC admitted a patient with a negative pregnancy test");
  steps.push("route negative pregnancy tests away from routine ANC");
  const adolescentAnc = await api("admit confirmed adolescent to ANC with safeguarding review", "/api/visits", {
    method: "POST",
    body: JSON.stringify({ patientId: adolescent.id, clinic: "ANC", priority: "ROUTINE", visitType: "WALK_IN", ancEvidence: { result: "POSITIVE", method: "FACILITY_LAB", testedAt: new Date().toISOString().slice(0, 10), evidenceReference: "UPT-E2E-POSITIVE", consentConfirmed: true } }),
  });
  assert(adolescentAnc.body.visit.ancAdmissionEvidence?.safeguardingReviewRequired === true, "Confirmed pregnant adolescent was not flagged for confidential safeguarding review");
  const ancLnmpDate = new Date();
  ancLnmpDate.setUTCDate(ancLnmpDate.getUTCDate() - 70);
  const ancLnmp = ancLnmpDate.toISOString().slice(0, 10);
  const expectedAncEddDate = new Date(`${ancLnmp}T00:00:00.000Z`);
  expectedAncEddDate.setUTCDate(expectedAncEddDate.getUTCDate() + 280);
  const adolescentTriage = await api("calculate and retain ANC dating from LNMP", `/api/visits/${adolescentAnc.body.visit.id}/triage`, {
    method: "POST",
    body: JSON.stringify({
      chiefComplaint: "Routine confirmed pregnancy ANC booking",
      temperatureC: 36.7,
      pulseBpm: 82,
      respiratoryRate: 17,
      systolicBp: 112,
      diastolicBp: 72,
      oxygenSaturation: 98,
      weightKg: 52,
      heightCm: 158,
      painScore: 0,
      consciousness: "ALERT",
      triageCategory: "PRIORITY",
      pregnancyStatus: "PREGNANT",
      lastMenstrualPeriod: ancLnmp,
      notes: "Confidential adolescent ANC triage",
    }),
  });
  assert(adolescentTriage.body.visit.triage.estimatedDeliveryDate.slice(0, 10) === expectedAncEddDate.toISOString().slice(0, 10), "Triage EDD was not calculated as LNMP plus 280 days");
  assert(adolescentTriage.body.visit.triage.gestationalAgeWeeks === 10 && [0, 1].includes(adolescentTriage.body.visit.triage.gestationalAgeDays), "Triage gestational age was not calculated from LNMP using the facility date");
  const missingSafeguarding = await requestWithCookie("/api/service-points", sessionCookie, {
    method: "POST",
    body: JSON.stringify({
      action: "SAVE_ASSESSMENT", expectedRevision: null,
      visitId: adolescentAnc.body.visit.id,
      servicePoint: "ANC",
      templateVersion: "KE-ANC-2026.5",
      data: { gravida: "1", para: "0", abortions: "0", livingChildren: "0", lmp: ancLnmp, edd: "1900-01-01", gestationWeeks: "99", dangerSigns: "Reviewed — none reported", birthPreparedness: "Initial counselling started", carePlan: "Continue ANC and clinical review" },
      riskLevel: "INCREASED",
    }),
  });
  assert(missingSafeguarding.response.status === 422, "Adolescent ANC assessment saved without the required safeguarding assessment and action");
  steps.push("require confidential clinician safeguarding documentation for under-15 ANC");
  const implausibleObstetricHistory = await requestWithCookie("/api/service-points", sessionCookie, {
    method: "POST",
    body: JSON.stringify({
      action: "SAVE_ASSESSMENT", expectedRevision: null,
      visitId: adolescentAnc.body.visit.id,
      servicePoint: "ANC",
      templateVersion: "KE-ANC-2026.5",
      data: { gravida: "31", para: "30", abortions: "0", livingChildren: "30", lmp: ancLnmp, edd: "1900-01-01", gestationWeeks: "99", dangerSigns: "Reviewed — none reported", safeguardingAssessment: "Private, non-judgemental immediate-safety assessment completed", safeguardingAction: "Senior clinical review and facility child-protection pathway initiated", birthPreparedness: "Initial counselling started", carePlan: "Continue ANC and clinical review" },
      riskLevel: "HIGH",
    }),
  });
  assert(implausibleObstetricHistory.response.status === 422 && implausibleObstetricHistory.body.reason?.includes("Gravida cannot exceed 30"), "ANC accepted an implausible gravida above the configured capture limit");
  steps.push("block implausible obstetric counts and explain the allowed range");
  const adolescentAssessment = await api("canonicalize structured ANC dating from LNMP", "/api/service-points", {
    method: "POST",
    body: JSON.stringify({
      action: "SAVE_ASSESSMENT", expectedRevision: null,
      visitId: adolescentAnc.body.visit.id,
      servicePoint: "ANC",
      templateVersion: "KE-ANC-2026.5",
      data: { gravida: "1", para: "0", abortions: "0", livingChildren: "0", lmp: ancLnmp, edd: "1900-01-01", gestationWeeks: "99", dangerSigns: "Reviewed — none reported", safeguardingAssessment: "Private, non-judgemental immediate-safety assessment completed", safeguardingAction: "Senior clinical review and facility child-protection pathway initiated", birthPreparedness: "Initial counselling started", carePlan: "Continue ANC and clinical review" },
      riskLevel: "INCREASED",
    }),
  });
  assert(adolescentAssessment.body.record.data.edd === expectedAncEddDate.toISOString().slice(0, 10), "Structured ANC EDD trusted a client value instead of recalculating from LNMP");
  assert(adolescentAssessment.body.record.data.gestationWeeks === "10" && ["0", "1"].includes(adolescentAssessment.body.record.data.gestationDays), "Structured ANC gestational age did not use the shared LNMP calculation");
  const ancQueues = await api("load adolescent ANC queue state", "/api/queues");
  const adolescentConsultationQueue = ancQueues.body.entries.find(entry => entry.visitId === adolescentAnc.body.visit.id && entry.servicePoint === "CONSULTATION" && entry.status === "IN_PROGRESS");
  assert(adolescentConsultationQueue, "Adolescent ANC assessment did not retain its consultation queue state");
  await api("transfer adolescent ANC for continued managed care", "/api/queues", {
    method: "POST",
    body: JSON.stringify({ action: "TRANSFER", queueEntryId: adolescentConsultationQueue.id, targetServicePoint: "BILLING", reason: "E2E workflow handoff after ANC dating and safeguarding checks" }),
  });

  const appointmentTime = new Date(Date.now() + 7 * 86400000);
  await verifyAssessmentLifecycle({ pg, api, request: (path, options) => requestWithCookie(path, sessionCookie, options), authenticate, requestWithCookie, relatedPatientId: patient.id, assert, steps });
  await verifyAssessmentRevision({ pg, databaseKind: databaseBackend.kind, api, request: (path, options) => requestWithCookie(path, sessionCookie, options), assert, steps });
  await verifyAssessmentHistory({ pg, api, request: (path, options) => requestWithCookie(path, sessionCookie, options), authenticate, requestWithCookie, assert, steps });
  const capturedAssessment = await verifyAssessmentCapture({ pg, api, request: (path, options) => requestWithCookie(path, sessionCookie, options), assert, steps });
  await verifyAssessmentHistoryDisclosure({ pg, request: (path, options) => requestWithCookie(path, sessionCookie, options), authenticate, requestWithCookie, assert, steps, ...capturedAssessment });
  appointmentTime.setUTCHours(7, 0, 0, 0);
  const appointmentResult = await api("book follow-up appointment", "/api/appointments", { method: "POST", body: JSON.stringify({ patientId: patient.id, scheduledAt: appointmentTime.toISOString(), clinic: "Outpatient", notes: "E2E follow-up" }) });
  const appointmentId = appointmentResult.body.appointment.id;
  const reminder = await api("prepare consented appointment reminder", `/api/appointments/${appointmentId}/reminder`, { method: "POST" });
  assert(reminder.body.contact === "+254700000001" && reminder.body.message, "Appointment reminder was not prepared for the consented contact");
  await pg.query(`UPDATE "Consent" SET "expiresAt" = CURRENT_TIMESTAMP - INTERVAL '1 day' WHERE "patientId" = $1 AND type = 'MESSAGING' AND "withdrawnAt" IS NULL`, [patient.id]);
  const expiredReminder = await requestWithCookie(`/api/appointments/${appointmentId}/reminder`, sessionCookie, { method: "POST" });
  assert(expiredReminder.response.status === 422, "Expired consent still allowed reminder preparation");
  await pg.query(`UPDATE "Consent" SET "expiresAt" = NULL WHERE "patientId" = $1 AND type = 'MESSAGING'`, [patient.id]);
  steps.push("verify expired consent blocks appointment reminders");
  await api("withdraw appointment messaging consent", `/api/patients/${patient.id}/consents`, { method: "POST", body: JSON.stringify({ action: "WITHDRAW", type: "MESSAGING", noticeVersion: "MWEIN-PRIVACY-2026-01", lawfulBasis: "CONSENT", reason: "Patient opted out during the E2E consent lifecycle test" }) });
  const reminderAfterWithdrawal = await requestWithCookie(`/api/appointments/${appointmentId}/reminder`, sessionCookie, { method: "POST" });
  assert(reminderAfterWithdrawal.response.status === 422, "Reminder preparation ignored withdrawn messaging consent");
  steps.push("verify consent withdrawal immediately blocks reminders");
  const rescheduledTime = new Date(appointmentTime.getTime() + 86400000);
  await api("reschedule follow-up appointment", `/api/appointments/${appointmentId}/status`, { method: "PATCH", body: JSON.stringify({ action: "RESCHEDULE", scheduledAt: rescheduledTime.toISOString(), reason: "Patient requested a different clinic day" }) });
  const appointments = await api("verify appointment reminder history", "/api/appointments?scope=all");
  assert(appointments.body.appointments.some(item => item.id === appointmentId && item.reminderDeliveries.length === 1), "Reminder delivery history was not retained after rescheduling");
  const prematureNoShow = await requestWithCookie(`/api/appointments/${appointmentId}/status`, sessionCookie, { method: "PATCH", body: JSON.stringify({ status: "NO_SHOW" }) });
  assert(prematureNoShow.response.status === 422, "A future appointment was marked missed");
  await pg.query(`UPDATE "Appointment" SET "scheduledAt" = CURRENT_TIMESTAMP - INTERVAL '1 day' WHERE id = $1`, [appointmentId]);
  steps.push("reject premature no-show before simulating a missed appointment");
  await api("mark missed follow-up appointment", `/api/appointments/${appointmentId}/status`, { method: "PATCH", body: JSON.stringify({ status: "NO_SHOW" }) });

  const visitResult = await api("open outpatient visit", "/api/visits", {
    method: "POST",
    body: JSON.stringify({
      patientId: patient.id,
      clinic: "Outpatient",
      priority: "ROUTINE",
      visitType: "WALK_IN",
    }),
  });
  const visit = visitResult.body.visit;
  const invoice = visit.invoice;

  await api("complete triage", `/api/visits/${visit.id}/triage`, {
    method: "POST",
    body: JSON.stringify({
      chiefComplaint: "Headache and fatigue without an immediate red flag",
      temperatureC: 36.8,
      pulseBpm: 78,
      respiratoryRate: 16,
      systolicBp: 118,
      diastolicBp: 76,
      oxygenSaturation: 98,
      weightKg: 64,
      heightCm: 165,
      painScore: 3,
      consciousness: "ALERT",
      triageCategory: "ROUTINE",
      pregnancyStatus: "NOT_PREGNANT",
      notes: "Stable for routine consultation",
    }),
  });

  await api("pause consultation service point", "/api/queues", { method: "POST", body: JSON.stringify({ action: "SET_PAUSED", servicePoint: "CONSULTATION", paused: true, reason: "E2E operational pause check" }) });
  const pausedCall = await requestWithCookie("/api/queues", sessionCookie, { method: "POST", body: JSON.stringify({ action: "CALL_NEXT", servicePoint: "CONSULTATION" }) });
  assert(pausedCall.response.status === 409, "A paused service point called the next patient");
  await api("resume consultation service point", "/api/queues", { method: "POST", body: JSON.stringify({ action: "SET_PAUSED", servicePoint: "CONSULTATION", paused: false }) });
  await api("set consultation queue target", "/api/queues", { method: "POST", body: JSON.stringify({ action: "SET_TARGET", servicePoint: "CONSULTATION", targetMinutes: 25 }) });
  const calledQueue = await api("call next consultation by priority", "/api/queues", { method: "POST", body: JSON.stringify({ action: "CALL_NEXT", servicePoint: "CONSULTATION" }) });
  await api("start called consultation", "/api/queues", { method: "POST", body: JSON.stringify({ action: "START", queueEntryId: calledQueue.body.entry.id }) });

  const savedConsultation = await api("save consultation notes", `/api/visits/${visit.id}/consultation`, {
    method: "POST",
    body: JSON.stringify({
      action: "SAVE_NOTES", expectedRevision: null,
      data: {
        chiefComplaint: "Headache and fatigue",
        complaints: [
          { complaint: "Headache", durationValue: 2, durationUnit: "DAYS" },
          { complaint: "Fatigue", durationValue: 2, durationUnit: "DAYS" },
        ],
        historyPresentingIllness: "Intermittent mild headache and fatigue for two days without red-flag symptoms.",
        symptomDuration: "2 days",
        reviewOfSystems: "No vomiting, weakness or visual disturbance.",
        pastMedicalHistory: "No known chronic condition.",
        currentMedicines: "None reported.",
        familySocialHistory: "No material risk reported.",
        generalExamination: "Well appearing and clinically stable.",
        systemicExamination: "Neurological examination grossly normal.",
        plan: "Supportive care, safety-net advice and referral record.",
        followUpDate: new Date(Date.now() + 7 * 86400000).toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" }),
        disposition: "OUTPATIENT",
      },
    }),
  });

  await api("record primary ICD-11 diagnosis", `/api/visits/${visit.id}/consultation`, {
    method: "POST",
    body: JSON.stringify({
      action: "SAVE_DIAGNOSIS", expectedRevision: savedConsultation.body.draftRevision,
      data: {
        code: "MG30.0",
        title: "Acute headache",
        selectionToken: diagnosisSelectionToken({
          facilityId: facility.id,
          code: "MG30.0",
          title: "Acute headache",
          source: "Facility history",
        }),
        type: "FINAL",
        primary: true,
      },
    }),
  });

  const referralResult = await api("create referral", "/api/referrals", {
    method: "POST",
    body: JSON.stringify({
      visitId: visit.id,
      idempotencyKey: randomUUID(),
      type: "EXTERNAL",
      referringDepartment: "General OPD",
      reason: "Specialist review if symptoms persist",
      clinicalSummary: "Stable adult with a two-day intermittent headache and no current red flags.",
      diagnosisSummary: "MG30.0 · Acute headache",
      urgency: "ROUTINE",
      attachments: [],
      receivingFacility: "E2E Referral Hospital",
      receivingDepartment: "Medical outpatient clinic",
    }),
  });
  await api("send referral", `/api/referrals/${referralResult.body.referral.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "SENT" }),
  });

  const submittedPrescription = await api("submit prescription", `/api/visits/${visit.id}/consultation`, {
    method: "POST",
    body: JSON.stringify({
      action: "SAVE_PRESCRIPTION",
      data: {
        submit: true,
        idempotencyKey: randomUUID(),
        prescriptions: [
          {
            medicineCode: "PARACETAMOL_500",
            indication: "Acute headache",
            dose: "500 mg",
            doseQuantity: 1,
            route: "Oral",
            frequency: "Twice daily",
            frequencyPerDay: 2,
            duration: "5 days",
            durationDays: 5,
            startDate: new Date().toISOString().slice(0, 10),
            quantity: 10,
            quantityConfirmed: true,
            instructions: "Take one tablet twice daily after food for five days.",
            doseTiming: "SCHEDULED",
            refillsAllowed: 1,
          },
        ],
      },
    }),
  });

  assert(submittedPrescription.body.warnings.some(warning => warning.startsWith("Allergy history has not been recorded")), "Prescribing for a patient without an allergy history did not prompt the prescriber");
  steps.push("prompt the prescriber when the allergy history has never been taken");
  const signSnapshot = await api("read consultation revision before signing", `/api/visits/${visit.id}/consultation`);
  const signEncounter = signSnapshot.body.visit.encounters[0];
  const signRevision = `${signEncounter.id}:${signEncounter.updatedAt}`;
  await api("sign consultation", `/api/visits/${visit.id}/consultation`, {
    method: "POST",
    body: JSON.stringify({ action: "SIGN", expectedRevision: signRevision, data: { disposition: "OUTPATIENT" } }),
  });

  const problemResult = await api("record longitudinal patient problem", `/api/patients/${patient.id}/problems`, {
    method: "POST",
    body: JSON.stringify({ description: "Recurrent headache", codeSystem: "ICD-11 MMS", code: "MG30.0" }),
  });
  const clinicalHistory = await api("load longitudinal clinical history", `/api/patients/${patient.id}/history?exclude=${visit.id}`);
  assert(clinicalHistory.body.problems.some((problem) => problem.id === problemResult.body.problem.id && problem.clinicalStatus === "ACTIVE"), "Longitudinal problem did not persist across the patient record");
  assert(clinicalHistory.body.timeline.some((event) => event.type === "APPOINTMENT"), "Longitudinal patient timeline omitted appointment events");
  assert(clinicalHistory.body.timeline.some((event) => event.type === "VISIT" && event.detail.includes("SHA eligibility or benefit outcome") && event.detail.includes("BENEFIT NOT COVERED")), "Longitudinal history omitted the documented SHA cancellation outcome");

  const [mmsReception, otherReception, laboratory] = await Promise.all([
    authenticate("MMS", "shared.user@example.test"),
    authenticate("OTHER", "shared.user@example.test"),
    authenticate("MMS", "laboratory@example.test"),
  ]);
  assert(mmsReception.body.user.facility.code === "MMS", "Tenant-aware login selected the wrong facility");
  assert(otherReception.body.user.facility.code === "OTHER", "Same-email login crossed tenant boundaries");
  const otherVisits = await requestWithCookie("/api/visits", otherReception.cookie);
  assert(otherVisits.response.ok && otherVisits.body.visits.length === 0, "A user could see another facility's active visit");

  const receptionVisits = await requestWithCookie("/api/visits", mmsReception.cookie);
  const receptionVisit = receptionVisits.body.visits.find((item) => item.id === visit.id);
  assert(receptionVisit, "Reception did not receive the operational visit queue");
  assert(!("reason" in receptionVisit) && !("triage" in receptionVisit) && !("encounters" in receptionVisit) && !("orders" in receptionVisit) && !("invoice" in receptionVisit), "Reception received clinical or financial visit details");
  assert(!("contacts" in receptionVisit.patient) && !("identifiers" in receptionVisit.patient) && !("allergies" in receptionVisit.patient), "Reception queue received unnecessary patient details");
  const historyDenied = await requestWithCookie(`/api/patients/${patient.id}/history`, mmsReception.cookie);
  assert(historyDenied.response.status === 403, "Reception could open longitudinal clinical history");

  const laboratoryVisits = await requestWithCookie("/api/visits", laboratory.cookie);
  const laboratoryVisit = laboratoryVisits.body.visits.find((item) => item.id === visit.id);
  assert(laboratoryVisit, "Laboratory did not receive the operational visit queue");
  assert(!("triage" in laboratoryVisit) && !("encounters" in laboratoryVisit) && !("invoice" in laboratoryVisit), "Laboratory received unrelated clinical or billing details");
  assert((laboratoryVisit.orders || []).every((order) => order.type === "LABORATORY"), "Laboratory received another department's orders");
  steps.push("verify tenant isolation and role-scoped visit projections");

  const activeVisits = await api("load pharmacy work queue", "/api/visits");
  const queuedVisit = activeVisits.body.visits.find((item) => item.id === visit.id);
  const medicationOrder = queuedVisit?.orders.find((order) => order.type === "MEDICATION");
  assert(queuedVisit?.status === "AWAITING_PHARMACY", "Visit did not enter the pharmacy queue");
  assert(medicationOrder, "Prescription was not available in the pharmacy queue");

  const dispensingPlan = await api(
    "verify FEFO dispensing plan",
    `/api/orders/${medicationOrder.id}/dispense?quantity=10`,
  );
  assert(dispensingPlan.body.available === 100, "Seeded stock was not available to dispense");
  assert(dispensingPlan.body.allocation?.[0]?.batchNumber === "E2E-PARA-001", "FEFO did not select the expected batch");

  // Owner rule: a cash patient pays before pharmacy supplies medicine (emergencies exempt).
  const unpaidSupply = await requestWithCookie(`/api/orders/${medicationOrder.id}/dispense`, sessionCookie, { method: "POST", body: JSON.stringify({ action: "DISPENSE", idempotencyKey: randomUUID(), quantity: 4, counsellingCompleted: true, notes: "Attempt before payment." }) });
  assert(unpaidSupply.response.status === 402 && /send the patient to the cashier/.test(unpaidSupply.body.reason || unpaidSupply.body.error), `Pharmacy supplied an unpaid cash prescription: ${unpaidSupply.response.status}`);
  const cashierQueue = (await pg.query(`SELECT COUNT(*)::int AS count FROM "QueueEntry" WHERE "visitId" = $1 AND "servicePoint" = 'BILLING' AND "status" IN ('WAITING', 'CALLED', 'IN_PROGRESS')`, [visit.id])).rows[0].count;
  assert(cashierQueue === 1, "Submitting a cash prescription did not send the patient to the cashier");
  steps.push("refuse unpaid cash medicine supply and route the patient to the cashier");
  const cashierShift = await api("open cashier shift", "/api/billing/shifts", { method: "POST", body: JSON.stringify({ action: "OPEN", openingFloat: 1000 }) });

  const paymentKey = randomUUID();
  const paymentRequest = {
    method: "POST",
    body: JSON.stringify({ method: "CASH", amount: 550, idempotencyKey: paymentKey }),
  };
  const payment = await verifyFinancialAbort({ pg, databaseKind: databaseBackend.kind, action: "PAYMENT_RECEIVED", facilityId: facility.id, actorId: admin.id, entityId: invoice.id, successStatus: 201, assert, steps,
    request: () => requestWithCookie(`/api/invoices/${invoice.id}/payments`, sessionCookie, paymentRequest) });
  const paymentReplay = await requestWithCookie(`/api/invoices/${invoice.id}/payments`, sessionCookie, {
    method: "POST", body: JSON.stringify({ method: "CASH", amount: 550, idempotencyKey: paymentKey }),
  });
  assert(paymentReplay.response.status === 200 && paymentReplay.body.payment.id === payment.body.payment.id, "Cash retry created a second receipt or failed to replay");
  const paymentConflict = await requestWithCookie(`/api/invoices/${invoice.id}/payments`, sessionCookie, {
    method: "POST", body: JSON.stringify({ method: "CASH", amount: 549, idempotencyKey: paymentKey }),
  });
  assert(paymentConflict.response.status === 409, "Payment replay key accepted changed details");
  steps.push("verify payment replay and reject changed payment details");
  assert(payment.body.visitCompleted === false, "Payment bypassed clinician discharge");
  assert(payment.body.balance === 0, "Invoice retained a balance after full payment");
  const releasedCashierQueue = (await pg.query(`SELECT COUNT(*)::int AS count FROM "QueueEntry" WHERE "visitId" = $1 AND "servicePoint" = 'BILLING' AND "status" IN ('WAITING', 'CALLED', 'IN_PROGRESS')`, [visit.id])).rows[0].count;
  assert(releasedCashierQueue === 0, "Advance payment did not return the patient from the cashier to pharmacy");
  steps.push("collect cash for prescribed medicine before supply and return the patient to pharmacy");
  const dispensingPath = `/api/orders/${medicationOrder.id}/dispense`;
  const partialRequest = { action: "DISPENSE", idempotencyKey: randomUUID(), quantity: 4, counsellingCompleted: true, notes: "Synthetic partial supply counselling recorded." };
  const concurrentSupply = await Promise.all([1, 2].map(() => requestWithCookie(dispensingPath, sessionCookie, { method: "POST", body: JSON.stringify(partialRequest) })));
  assert(concurrentSupply.every(item => item.response.status === 200), "Concurrent dispensing retries did not both confirm");
  assert(concurrentSupply.filter(item => item.body.replayed).length === 1, "Concurrent supply was not replayed exactly once");
  assert(concurrentSupply.every(item => item.body.remainingQuantity === 6), "Partial supply balance is incorrect");
  const partialRows = (await pg.query(`SELECT "id" FROM "Dispensation" WHERE "idempotencyKey" = $1`, [partialRequest.idempotencyKey])).rows;
  assert(partialRows.length === 1, "Concurrent retry created duplicate supply records");
  const movementCount = (await pg.query(`SELECT COUNT(*)::int AS count FROM "StockMovement" WHERE "dispensationId" = $1`, [partialRows[0].id])).rows[0].count;
  assert(movementCount === 1, "Concurrent retry deducted stock more than once");
  const partialBilling = (await pg.query(`SELECT COUNT(*)::int AS count, SUM("quantity")::float AS quantity FROM "InvoiceItem" WHERE "orderId" = $1`, [medicationOrder.id])).rows[0];
  assert(partialBilling.count === 1 && partialBilling.quantity === 4, "Concurrent partial supply billed more than once");
  const changedSupply = await requestWithCookie(dispensingPath, sessionCookie, { method: "POST", body: JSON.stringify({ ...partialRequest, quantity: 3 }) });
  assert(changedSupply.response.status === 409, "Changed dispensing payload reused an existing key");
  const pharmacyStaff = await authenticate("MMS", "pharmacy@example.test");
  const actorMismatch = await requestWithCookie(dispensingPath, pharmacyStaff.cookie, { method: "POST", body: JSON.stringify(partialRequest) });
  assert(actorMismatch.response.status === 409, "Another staff member confirmed the original supply key");
  const deniedSupply = await requestWithCookie(dispensingPath, mmsReception.cookie, { method: "POST", body: JSON.stringify(partialRequest) });
  assert(deniedSupply.response.status === 403, "Reception replayed a dispensing request");
  const replayEvents = (await pg.query(`SELECT "action" FROM "AuditEvent" WHERE "entityType" = 'Dispensation' AND "entityId" = $1`, [partialRows[0].id])).rows;
  assert(replayEvents.some(item => item.action === "DISPENSING_REQUEST_RECORDED") && replayEvents.some(item => item.action === "DISPENSING_REPLAY_CONFIRMED"), "Supply and replay receipts were not retained");
  steps.push("verify concurrent partial-supply retries, actor-bound payloads and audit receipts");

  const finalSupplyRequest = {
    method: "POST",
    body: JSON.stringify({
      action: "DISPENSE",
      idempotencyKey: randomUUID(),
      quantity: 6,
      counsellingCompleted: true,
      notes: "Dose, route, duration and return precautions explained.",
    }),
  };
  const dispensation = await verifyFinancialAbort({ pg, databaseKind: databaseBackend.kind, action: "MEDICATION_DISPENSED", facilityId: facility.id, actorId: admin.id, entityId: medicationOrder.id, successStatus: 200, assert, steps,
    request: () => requestWithCookie(dispensingPath, sessionCookie, finalSupplyRequest) });
  assert(dispensation.body.dispenseStatus === "DISPENSED", "Medicine was not fully dispensed");
  assert(JSON.stringify(dispensation.body.refill) === JSON.stringify({ refillNumber: null, refillsAllowed: 1, remaining: 1 }), `Dispensing label refill state was wrong after the original supply (${JSON.stringify(dispensation.body.refill)})`);

  const forecast = await api("generate stock forecast and reorder worklist", "/api/inventory/forecast?days=90");
  assert(forecast.body.forecasts.some(item => item.code === "PARACETAMOL_500" && item.consumed === 10), "Stock forecast omitted recorded medicine consumption");

  const shaPreflight = await api("review SHA claim readiness without submitting", `/api/invoices/${invoice.id}/claims/preflight`, {
    method: "POST",
    body: JSON.stringify({
      memberNumber: "SHA-E2E-0001",
      coveredItemIds: invoice.items.map(item => item.id),
      shaPreparation: {
        fund: "PHF",
        emergency: false,
        eligibilityReference: "E2E-ELIGIBILITY-001",
        preauthorisationRequired: false,
      },
    }),
  });
  assert(shaPreflight.body.preflight.draftReady === true, "Complete SHA draft preparation was not ready to save");
  assert(shaPreflight.body.preflight.submissionReady === false && shaPreflight.body.preflight.externalHoldCount === 2, "Unsigned contract and unavailable gateway did not keep SHA submission on external hold");

  const dischargeDenied = await requestWithCookie(`/api/visits/${visit.id}/discharge`, mmsReception.cookie, { method: "POST", body: JSON.stringify({ outcome: "OUTPATIENT", details: "Test discharge attempted by reception" }) });
  assert(dischargeDenied.response.status === 403, "Reception could perform clinical discharge");
  const foreignDischarge = await requestWithCookie(`/api/visits/${visit.id}/discharge`, otherReception.cookie, { method: "POST", body: JSON.stringify({ outcome: "OUTPATIENT", details: "Test cross-facility closure attempt" }) });
  assert([403, 404].includes(foreignDischarge.response.status), "Cross-facility closure was allowed");
  await api("clinician closes visit separately from payment", `/api/visits/${visit.id}/discharge`, { method: "POST", body: JSON.stringify({ outcome: "OUTPATIENT", details: "Stable for outpatient follow-up; counselling and review plan documented" }) });
  const repeatClosure = await requestWithCookie(`/api/visits/${visit.id}/discharge`, sessionCookie, { method: "POST", body: JSON.stringify({ outcome: "RECOVERED", details: "Attempt to overwrite final outcome" }) });
  assert(repeatClosure.response.status === 409, "Final clinical outcome could be overwritten");
  await api("financial completion after clinical closure", `/api/visits/${visit.id}/complete`, { method: "POST" });
  const closureState = (await pg.query('SELECT v."clinicallyClosedAt", d."outcome" FROM "Visit" v JOIN "VisitDisposition" d ON d."visitId"=v."id" WHERE v."id"=$1', [visit.id])).rows[0];
  assert(closureState.clinicallyClosedAt && closureState.outcome === "OUTPATIENT", "Outpatient discharge was incorrectly recorded as recovery");
  const submittedShift = await api("submit cashier shift reconciliation", "/api/billing/shifts", { method: "POST", body: JSON.stringify({ action: "SUBMIT", id: cashierShift.body.shift.id, countedCash: 1550 }) });
  assert(Number(submittedShift.body.shift.variance) === 0, "Cashier shift did not reconcile expected cash");
  const financeManager = await authenticate("MMS", "finance.manager@example.test");
  const approvedShift = await requestWithCookie("/api/billing/shifts", financeManager.cookie, { method: "POST", body: JSON.stringify({ action: "APPROVE", id: cashierShift.body.shift.id, reason: "Independent E2E cash review" }) });
  assert(approvedShift.response.ok && approvedShift.body.shift.status === "APPROVED", `Cashier shift approval failed: ${JSON.stringify(approvedShift.body)}`);
  steps.push("verify independent cashier shift reconciliation");
  const reportDate = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
  const operationsReport = await api("verify department operational reporting", `/api/reports/operations?from=${reportDate}&to=${reportDate}`);
  assert(operationsReport.body.departments.queues.some(item => item.servicePoint === "CONSULTATION"), "Queue performance was missing from operational reporting");
  assert(operationsReport.body.departments.cashiers.some(item => item.cashier === "Mwein System Administrator" && item.confirmed > 0), "Cashier payment attribution was missing from operational reporting");
  const followUps = await api("load recall and follow-up worklists", "/api/follow-ups");
  assert(followUps.body.worklists.appointments.some(item => item.id === appointmentId), "Missed appointment was absent from the recall worklist");
  // A clinician's signed review date becomes one booked appointment, then leaves the unbooked list.
  const plannedFollowUp = followUps.body.worklists.clinical.find(item => item.visitId === visit.id);
  assert(plannedFollowUp, "The signed consultation's review date was absent from clinical follow-ups");
  const followUpBody = scheduledAt => JSON.stringify({ patientId: patient.id, sourceEncounterId: plannedFollowUp.id, clinic: "Outpatient", scheduledAt });
  const followUpTime = new Date(new Date(plannedFollowUp.followUpAt).getTime() + 9 * 3600000).toISOString();
  const otherPatientFollowUp = await requestWithCookie("/api/appointments", sessionCookie, { method: "POST", body: JSON.stringify({ patientId: (await pg.query(`SELECT "id" FROM "Patient" WHERE "id" <> $1 AND "active" LIMIT 1`, [patient.id])).rows[0].id, sourceEncounterId: plannedFollowUp.id, clinic: "Outpatient", scheduledAt: followUpTime }) });
  assert(otherPatientFollowUp.response.status === 404, `Another patient's appointment linked this follow-up plan: ${otherPatientFollowUp.response.status}`);
  const bookedFollowUp = await api("book clinical follow-up from the signed plan", "/api/appointments", { method: "POST", body: followUpBody(followUpTime) });
  const secondFollowUp = await requestWithCookie("/api/appointments", sessionCookie, { method: "POST", body: followUpBody(new Date(new Date(followUpTime).getTime() + 3600000).toISOString()) });
  assert(secondFollowUp.response.status === 409, `The same follow-up plan was booked twice: ${secondFollowUp.response.status}`);
  const followUpsAfterBooking = await api("confirm booked follow-up leaves the unbooked list", "/api/follow-ups");
  assert(!followUpsAfterBooking.body.worklists.clinical.some(item => item.id === plannedFollowUp.id), "A booked clinical follow-up was still listed as unbooked");
  const followUpLink = (await pg.query(`SELECT a."sourceEncounterId", (SELECT COUNT(*)::int FROM "AuditEvent" e WHERE e."entityId" = a."id"::text AND e."action" = 'FOLLOW_UP_APPOINTMENT_BOOKED') AS audits FROM "Appointment" a WHERE a."id" = $1`, [bookedFollowUp.body.appointment.id])).rows[0];
  assert(followUpLink.sourceEncounterId === plannedFollowUp.id && followUpLink.audits === 1, "The follow-up booking was not linked to its plan or not audited");
  const dataQuality = await api("scan facility data quality", "/api/admin/data-quality");
  assert(typeof dataQuality.body.summary.incompleteVisits === "number", "Data-quality workbench did not return operational issue counts");

  const state = (
    await pg.query(
      `SELECT v."status" AS "visitStatus", i."status" AS "invoiceStatus",
              b."quantityAvailable"::text AS "batchQuantity",
              lb."quantity"::text AS "storeQuantity",
              (SELECT COUNT(*)::int FROM "Referral" r WHERE r."visitId" = v."id" AND r."status" = 'SENT') AS "sentReferrals",
              (SELECT COUNT(*)::int FROM "Dispensation" d JOIN "Prescription" p ON p."id" = d."prescriptionId" JOIN "ClinicalOrder" o ON o."id" = p."orderId" WHERE o."visitId" = v."id" AND d."status" IN ('DISPENSED', 'PARTIALLY_DISPENSED')) AS "dispensations",
              (SELECT COUNT(*)::int FROM "MedicationSafetyAssessment" msa JOIN "Prescription" p ON p."id" = msa."prescriptionId" JOIN "ClinicalOrder" o ON o."id" = p."orderId" WHERE o."visitId" = v."id" AND msa."outcome" = 'PASS') AS "safetyAssessments",
              (SELECT COUNT(*)::int FROM "InvoiceItem" line WHERE line."invoiceId" = i."id" AND line."catalogItemId" IS NOT NULL AND line."priceVersionId" IS NOT NULL) AS "versionedCharges",
              (SELECT COUNT(*)::int FROM "AccountingJournal" j WHERE j."sourceType" = 'STOCK_MOVEMENT') AS "inventoryJournals"
       FROM "Visit" v
       JOIN "Invoice" i ON i."visitId" = v."id"
       JOIN "InventoryBatch" b ON b."id" = $2
       JOIN "InventoryLocationBalance" lb ON lb."batchId" = b."id" AND lb."storeId" = $3
       WHERE v."id" = $1`,
      [visit.id, batchId, storeId],
    )
  ).rows[0];
  assert(state.visitStatus === "COMPLETED", `Final visit status was ${state.visitStatus}`);
  assert(state.invoiceStatus === "PAID", `Final invoice status was ${state.invoiceStatus}`);
  assert(state.versionedCharges >= 1, "Catalogue charges were not linked to their effective price version");
  assert(Number(state.batchQuantity) === 90 && Number(state.storeQuantity) === 90, "Dispensing did not decrement both stock balances");
  assert(state.sentReferrals === 1, "Sent referral was not persisted");
  assert(state.dispensations === 2, "Partial and final dispensation traces were not persisted exactly once");
  assert(state.safetyAssessments === 1, "Approved medication safety assessment was not persisted");
  assert(state.inventoryJournals === 2, "Partial and final dispensing accounting journals were not posted exactly once");
  steps.push("verify final clinical, referral, stock, accounting, billing and closure state");

  // Pharmacy refill against the prescriber's single authorised refill.
  const refillCheckIn = await api("check in a medicine-refill visit", "/api/visits", {
    method: "POST",
    body: JSON.stringify({ patientId: patient.id, clinic: "Medicine refill", priority: "ROUTINE", visitType: "WALK_IN" }),
  });
  const refillVisit = refillCheckIn.body.visit;
  const refillQueue = (await pg.query(`SELECT v."status", q."servicePoint" FROM "Visit" v JOIN "QueueEntry" q ON q."visitId" = v."id" WHERE v."id" = $1`, [refillVisit.id])).rows;
  assert(refillQueue.length === 1 && refillQueue[0].status === "AWAITING_PHARMACY" && refillQueue[0].servicePoint === "PHARMACY", "Refill check-in did not go straight to pharmacy");
  const refillsPath = `/api/visits/${refillVisit.id}/refills`;
  const refillList = await requestWithCookie(refillsPath, pharmacyStaff.cookie);
  const paracetamolRefill = refillList.body.refills?.find(item => item.medicine === medicationOrder.displayName);
  assert(refillList.response.ok && paracetamolRefill?.eligible === true && paracetamolRefill.used === 0 && paracetamolRefill.remaining === 1, "Authorised refill was not offered to pharmacy");
  const receptionRefills = await requestWithCookie(refillsPath, mmsReception.cookie);
  assert(receptionRefills.response.status === 403, "Reception could list refills");
  const refillRequest = { prescriptionId: paracetamolRefill.prescriptionId, idempotencyKey: randomUUID() };
  const issuedRefills = await Promise.all([1, 2].map(() => requestWithCookie(refillsPath, pharmacyStaff.cookie, { method: "POST", body: JSON.stringify(refillRequest) })));
  assert(issuedRefills.every(item => item.response.status === 200) && new Set(issuedRefills.map(item => item.body.orderId)).size === 1, "Concurrent refill retries did not resolve to one refill");
  const secondRefill = await requestWithCookie(refillsPath, pharmacyStaff.cookie, { method: "POST", body: JSON.stringify({ ...refillRequest, idempotencyKey: randomUUID() }) });
  assert(secondRefill.response.status === 409, "A second refill was issued while the first was waiting");
  const refillOrderId = issuedRefills[0].body.orderId;
  const refillRow = (await pg.query(`SELECT p."refillNumber", p."refillOfId", p."refillsAllowed", p."quantity"::float AS quantity, o."orderedById", o."status" FROM "Prescription" p JOIN "ClinicalOrder" o ON o."id" = p."orderId" WHERE o."id" = $1`, [refillOrderId])).rows[0];
  assert(refillRow.refillNumber === 1 && refillRow.refillOfId === paracetamolRefill.prescriptionId && refillRow.refillsAllowed === 0 && refillRow.quantity === 10 && refillRow.status === "REQUESTED", "Refill order did not copy the authorised prescription");
  // Cash patients pay for a refill before pharmacy supplies it (owner rule); issuing the refill sends them to the cashier.
  const unpaidRefill = await requestWithCookie(`/api/orders/${refillOrderId}/dispense`, pharmacyStaff.cookie, { method: "POST", body: JSON.stringify({ action: "DISPENSE", idempotencyKey: randomUUID(), quantity: 10, counsellingCompleted: true, notes: "Attempt before payment." }) });
  assert(unpaidRefill.response.status === 402 && /send the patient to the cashier/.test(unpaidRefill.body.reason || unpaidRefill.body.error), `Pharmacy supplied an unpaid cash refill: ${unpaidRefill.response.status}`);
  const refillCashier = (await pg.query(`SELECT COUNT(*)::int AS count FROM "QueueEntry" WHERE "visitId" = $1 AND "servicePoint" = 'BILLING' AND "status" IN ('WAITING', 'CALLED', 'IN_PROGRESS')`, [refillVisit.id])).rows[0].count;
  assert(refillCashier === 1, "Issuing a cash refill did not send the patient to the cashier");
  const refillDue = (await pg.query(
    `SELECT i."id", (SELECT COALESCE(SUM(ii."quantity" * ii."unitPrice"), 0) FROM "InvoiceItem" ii WHERE ii."invoiceId" = i."id" AND (ii."serviceCode" LIKE 'CONSULT-%' OR ii."serviceCode" LIKE 'LAB-%' OR ii."serviceCode" LIKE 'MED-%'))
        + (SELECT COALESCE(SUM(o."quotedUnitPrice" * p."quantity"), 0) FROM "ClinicalOrder" o JOIN "Prescription" p ON p."orderId" = o."id" WHERE o."id" = $2) AS due
     FROM "Invoice" i WHERE i."visitId" = $1`, [refillVisit.id, refillOrderId])).rows[0];
  const refillPayment = await requestWithCookie(`/api/invoices/${refillDue.id}/payments`, sessionCookie, { method: "POST", body: JSON.stringify({ method: "MPESA", amount: Number(refillDue.due), externalReference: "E2E-REFILL-PAY", idempotencyKey: randomUUID() }) });
  assert(refillPayment.response.status === 201, `Refill advance payment failed: ${refillPayment.response.status} ${JSON.stringify(refillPayment.body)}`);
  const refillCashierAfter = (await pg.query(`SELECT COUNT(*)::int AS count FROM "QueueEntry" WHERE "visitId" = $1 AND "servicePoint" = 'BILLING' AND "status" IN ('WAITING', 'CALLED', 'IN_PROGRESS')`, [refillVisit.id])).rows[0].count;
  assert(refillCashierAfter === 0, "Refill payment did not return the patient from the cashier to pharmacy");
  steps.push("refuse an unpaid cash refill, collect payment and return the patient to pharmacy");
  const refillSupply = await requestWithCookie(`/api/orders/${refillOrderId}/dispense`, pharmacyStaff.cookie, { method: "POST", body: JSON.stringify({ action: "DISPENSE", idempotencyKey: randomUUID(), quantity: 10, counsellingCompleted: true, notes: "Synthetic refill counselling recorded." }) });
  assert(refillSupply.response.ok && refillSupply.body.dispenseStatus === "DISPENSED", "Refill was not supplied through normal dispensing");
  assert(JSON.stringify(refillSupply.body.refill) === JSON.stringify({ refillNumber: 1, refillsAllowed: 1, remaining: 0 }), `Dispensing label refill state was wrong after the refill (${JSON.stringify(refillSupply.body.refill)})`);
  steps.push("return the refill state for the dispensing label after the original supply and after the last refill");
  const afterRefill = (await pg.query(`SELECT v."status", (SELECT COUNT(*)::int FROM "QueueEntry" q WHERE q."visitId" = v."id" AND q."servicePoint" = 'BILLING' AND q."status" IN ('WAITING', 'CALLED', 'IN_PROGRESS')) AS billing, (SELECT COUNT(*)::int FROM "QueueEntry" q WHERE q."visitId" = v."id" AND q."servicePoint" = 'CONSULTATION') AS consultation, (SELECT COUNT(*)::int FROM "InvoiceItem" line JOIN "Invoice" i ON i."id" = line."invoiceId" WHERE i."visitId" = v."id" AND line."orderId" = $2) AS charges FROM "Visit" v WHERE v."id" = $1`, [refillVisit.id, refillOrderId])).rows[0];
  assert(afterRefill.status === "AWAITING_PAYMENT" && afterRefill.billing === 1 && afterRefill.consultation === 0 && afterRefill.charges === 1, `Refill visit did not go from pharmacy to billing (${JSON.stringify(afterRefill)})`);
  const usedUp = await requestWithCookie(refillsPath, pharmacyStaff.cookie);
  const usedUpRow = usedUp.body.refills.find(item => item.prescriptionId === paracetamolRefill.prescriptionId);
  assert(usedUpRow.eligible === false && usedUpRow.used === 1 && /All authorised refills/.test(usedUpRow.reason), "Used-up refill was still offered");
  const refillAudit = (await pg.query(`SELECT COUNT(*)::int AS count FROM "AuditEvent" WHERE "action" = 'PRESCRIPTION_REFILL_ISSUED' AND "entityId" = $1`, [refillOrderId])).rows[0].count;
  assert(refillAudit === 1, "Refill issue was not audited exactly once");
  // Minimum gap and expiry: give the original a second refill with limits, then ask again on the same visit.
  const original = paracetamolRefill.prescriptionId;
  await pg.query(`UPDATE "Prescription" SET "refillsAllowed" = 2, "refillIntervalDays" = 28 WHERE "id" = $1`, [original]);
  const tooSoon = (await requestWithCookie(refillsPath, pharmacyStaff.cookie)).body.refills.find(item => item.prescriptionId === original);
  const kenyaToday = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
  const gapEnd = new Date(`${kenyaToday}T00:00:00Z`); gapEnd.setUTCDate(gapEnd.getUTCDate() + 28);
  assert(tooSoon.eligible === false && tooSoon.nextRefillFrom === gapEnd.toISOString().slice(0, 10) && /Too soon/.test(tooSoon.reason), `Minimum refill gap was not applied (${JSON.stringify(tooSoon)})`);
  const gapIssue = await requestWithCookie(refillsPath, pharmacyStaff.cookie, { method: "POST", body: JSON.stringify({ prescriptionId: original, idempotencyKey: randomUUID() }) });
  assert(gapIssue.response.status === 409, "A refill was issued inside the minimum gap");
  // Book the next refill appointment from pharmacy inside the allowed window, then prepare its reminder.
  const bookingPath = `/api/visits/${refillVisit.id}/refill-appointments`;
  const booking = (await requestWithCookie(bookingPath, pharmacyStaff.cookie)).body.refills.find(item => item.prescriptionId === original);
  assert(booking?.window.bookable && booking.window.from === tooSoon.nextRefillFrom && booking.booked === null, `Refill booking window did not follow the minimum gap (${JSON.stringify(booking)})`);
  const early = await requestWithCookie(bookingPath, pharmacyStaff.cookie, { method: "POST", body: JSON.stringify({ prescriptionId: original, date: kenyaToday }) });
  assert(early.response.status === 422, "A refill appointment was booked inside the minimum gap");
  const booked = await requestWithCookie(bookingPath, pharmacyStaff.cookie, { method: "POST", body: JSON.stringify({ prescriptionId: original, date: booking.window.from }) });
  assert(booked.response.status === 201 && booked.body.appointment.clinic === "Medicine refill" && booked.body.appointment.refillPrescriptionId === original && !/paracetamol/i.test(booked.body.appointment.notes || ""), `Refill appointment was not booked (${JSON.stringify(booked.body)})`);
  const twice = await requestWithCookie(bookingPath, pharmacyStaff.cookie, { method: "POST", body: JSON.stringify({ prescriptionId: original, date: booking.window.to }) });
  assert(twice.response.status === 409, "A second open refill appointment was booked");
  const deniedBooking = await requestWithCookie(bookingPath, mmsReception.cookie, { method: "POST", body: JSON.stringify({ prescriptionId: original, date: booking.window.from }) });
  assert(deniedBooking.response.status === 403, "Reception booked a refill from the pharmacy endpoint");
  const refillAppointmentId = booked.body.appointment.id;
  const badMove = await requestWithCookie(`/api/appointments/${refillAppointmentId}/status`, sessionCookie, { method: "PATCH", body: JSON.stringify({ action: "RESCHEDULE", scheduledAt: new Date(Date.now() + 2 * 86400000).toISOString(), reason: "Synthetic early reschedule attempt" }) });
  assert(badMove.response.status === 422, "A refill appointment was moved inside the minimum gap");
  const otherClinic = await requestWithCookie(`/api/appointments/${refillAppointmentId}/status`, sessionCookie, { method: "PATCH", body: JSON.stringify({ action: "RESCHEDULE", scheduledAt: booked.body.appointment.scheduledAt, clinic: "Outpatient", reason: "Synthetic clinic change attempt" }) });
  assert(otherClinic.response.status === 422, "A refill appointment was moved to another clinic");
  await pg.query(`INSERT INTO "Consent" ("id", "patientId", "type", "granted", "recordedById") VALUES (gen_random_uuid(), $1, 'MESSAGING', true, $2)`, [patient.id, admin.id]);
  const refillReminderResult = await api("prepare medicine refill reminder", `/api/appointments/${refillAppointmentId}/reminder`, { method: "POST" });
  assert(/medicine refill is due at/.test(refillReminderResult.body.message) && !/paracetamol|tablet/i.test(refillReminderResult.body.message), "Refill reminder text was wrong or named the medicine");
  const bookedView = (await requestWithCookie(bookingPath, pharmacyStaff.cookie)).body.refills.find(item => item.prescriptionId === original);
  assert(bookedView.booked?.id === refillAppointmentId && bookedView.booked.reminderPrepared === true, "Pharmacy did not see the booked refill and its reminder");
  await pg.query(`UPDATE "Appointment" SET "status" = 'CANCELLED' WHERE "id" = $1`, [refillAppointmentId]);
  await pg.query(`UPDATE "Consent" SET "withdrawnAt" = CURRENT_TIMESTAMP WHERE "patientId" = $1 AND type = 'MESSAGING' AND "withdrawnAt" IS NULL`, [patient.id]);
  steps.push("book the next refill appointment from pharmacy inside the refill limits, block early or duplicate bookings and moves, and prepare a reminder that does not name the medicine");
  await pg.query(`UPDATE "Prescription" SET "refillIntervalDays" = NULL, "startDate" = CURRENT_DATE - 2, "refillValidUntil" = CURRENT_DATE - 2 WHERE "id" = $1`, [original]);
  const expired = (await requestWithCookie(refillsPath, pharmacyStaff.cookie)).body.refills.find(item => item.prescriptionId === original);
  assert(expired.eligible === false && /Refills expired on/.test(expired.reason), `Expired refills were still offered (${JSON.stringify(expired)})`);
  const expiredIssue = await requestWithCookie(refillsPath, pharmacyStaff.cookie, { method: "POST", body: JSON.stringify({ prescriptionId: original, idempotencyKey: randomUUID() }) });
  assert(expiredIssue.response.status === 409, "A refill was issued after expiry");
  steps.push("refuse refills inside the prescriber's minimum gap and after refill expiry");
  // Read-only refill history for the patient, from any pharmacy visit.
  const historyPath = `/api/visits/${refillVisit.id}/refill-history`;
  const pharmacyUserId = (await pg.query(`SELECT "id" FROM "User" WHERE "email" = 'pharmacy@example.test'`)).rows[0].id;
  const disclosuresBefore = (await pg.query(`SELECT COUNT(*)::int AS count FROM "AuditEvent" WHERE "action" = 'SENSITIVE_DATA_ACCESSED' AND "reason" = 'DISPENSING_DETAILS' AND "userId" = $1`, [pharmacyUserId])).rows[0].count;
  const history = await requestWithCookie(historyPath, pharmacyStaff.cookie);
  const historyRow = history.body.prescriptions?.find(item => item.prescriptionId === original);
  assert(history.response.ok && historyRow?.state === "Expired" && historyRow.used === 1 && historyRow.remaining === 1 && historyRow.refillsAllowed === 2, `Refill history summary was wrong (${JSON.stringify(historyRow)})`);
  assert(historyRow.supplies.length === 2 && historyRow.supplies[0].label === "Original supply" && historyRow.supplies[0].status === "SUPPLIED"
    && historyRow.supplies[1].label === "Refill 1" && historyRow.supplies[1].status === "SUPPLIED" && historyRow.supplies[1].dispensedQuantity === 10
    && historyRow.supplies[1].visitNumber === refillVisit.visitNumber && historyRow.supplies[1].dispensedBy, `Refill history supplies were wrong (${JSON.stringify(historyRow.supplies)})`);
  assert(historyRow.appointments.some(item => item.status === "CANCELLED"), "Refill history did not show the refill appointment");
  const disclosuresAfter = (await pg.query(`SELECT COUNT(*)::int AS count FROM "AuditEvent" WHERE "action" = 'SENSITIVE_DATA_ACCESSED' AND "reason" = 'DISPENSING_DETAILS' AND "userId" = $1`, [pharmacyUserId])).rows[0].count;
  assert(disclosuresAfter === disclosuresBefore + 1, "Viewing refill history was not recorded as a disclosure");
  assert((await requestWithCookie(historyPath, mmsReception.cookie)).response.status === 403, "Reception could read refill history");
  const historyRefillCount = (await pg.query(`SELECT COUNT(*)::int AS count FROM "Prescription" WHERE "refillOfId" = $1`, [original])).rows[0].count;
  assert(historyRefillCount === 1, "Reading refill history changed refills");
  steps.push("show pharmacy the patient's refill history (each supply, who supplied it, appointments, expired state) read-only, recorded as a disclosure, and refused to reception");
  // The same refill history in the patient's clinical record, for staff who read longitudinal history.
  const recordHistoryPath = `/api/patients/${patient.id}/refill-history`;
  const recordHistory = await requestWithCookie(recordHistoryPath, medicalDirector.cookie);
  const recordRow = recordHistory.body.prescriptions?.find(item => item.prescriptionId === original);
  assert(recordHistory.response.ok && JSON.stringify(recordRow) === JSON.stringify(historyRow), `Clinical record refill history differed from pharmacy (${JSON.stringify(recordRow)})`);
  const recordAccess = (await pg.query(`SELECT "reason" FROM "AuditEvent" WHERE "action" = 'CLINICAL_RECORDS_ACCESSED' AND "reason" LIKE '%"REFILL_HISTORY"%' ORDER BY "occurredAt" DESC LIMIT 1`)).rows[0];
  assert(recordAccess && JSON.parse(recordAccess.reason).resources.some(item => item.type === "Patient" && item.id === patient.id)
    && JSON.parse(recordAccess.reason).resources.some(item => item.type === "ClinicalOrder" && item.id === refillOrderId), "Clinical record refill history access was not audited with the patient and orders");
  assert((await requestWithCookie(recordHistoryPath, pharmacyStaff.cookie)).response.status === 403, "Pharmacy read refill history through the clinical record");
  assert((await requestWithCookie(recordHistoryPath, mmsReception.cookie)).response.status === 403, "Reception read refill history through the clinical record");
  steps.push("show the same refill history in the patient's clinical record to staff with longitudinal history access, audited, and refused to pharmacy and reception");
  // The printed prescription reads only the refills behind one visit's medicines.
  const printedRecord = await requestWithCookie(`${recordHistoryPath}?visitId=${visit.id}`, medicalDirector.cookie);
  const visitOriginals = (await pg.query(`SELECT DISTINCT COALESCE(p."refillOfId", p."id") AS id FROM "Prescription" p JOIN "ClinicalOrder" o ON o."id" = p."orderId" WHERE o."visitId" = $1 AND (p."refillOfId" IS NOT NULL OR p."refillsAllowed" > 0)`, [visit.id])).rows.map(row => row.id).sort();
  assert(printedRecord.response.ok && JSON.stringify(printedRecord.body.prescriptions.map(item => item.prescriptionId).sort()) === JSON.stringify(visitOriginals)
    && JSON.stringify(printedRecord.body.prescriptions.find(item => item.prescriptionId === original)) === JSON.stringify(historyRow), `Printed prescription refill record was not scoped to the visit (${JSON.stringify(printedRecord.body)})`);
  const unrelatedVisit = await requestWithCookie(`${recordHistoryPath}?visitId=${randomUUID()}`, medicalDirector.cookie);
  assert(unrelatedVisit.response.status === 404, "A refill record was returned for a visit that is not this patient's");
  const printedAccess = (await pg.query(`SELECT "reason" FROM "AuditEvent" WHERE "action" = 'CLINICAL_RECORDS_ACCESSED' AND "reason" LIKE '%"REFILL_HISTORY"%' ORDER BY "occurredAt" DESC LIMIT 1`)).rows[0];
  assert(JSON.parse(printedAccess.reason).resources.some(item => item.type === "Visit" && item.id === visit.id), "Printed prescription refill record access did not name the visit");
  steps.push("scope the printed prescription's refill record to the visit's medicines, refuse other visits and audit the visit");
  // The visit summary carries the refill history of the medicines on that visit, for both the prescribing and the refill visit.
  const summaryFor = async visitId => (await requestWithCookie(`/api/visit-summaries?visitId=${visitId}`, medicalDirector.cookie)).body.summaries?.[0];
  const prescribingSummary = await summaryFor(visit.id);
  const refillSummary = await summaryFor(refillVisit.id);
  for (const [label, summary] of [["prescribing", prescribingSummary], ["refill", refillSummary]]) {
    const entry = summary?.refillHistory?.find(item => item.prescriptionId === original);
    assert(JSON.stringify(entry) === JSON.stringify(historyRow), `The ${label} visit summary did not carry the refill history (${JSON.stringify(summary?.refillHistory)})`);
  }
  const summaryAccess = (await pg.query(`SELECT "reason" FROM "AuditEvent" WHERE "action" = 'CLINICAL_RECORDS_ACCESSED' AND "reason" LIKE '%"VISIT_SUMMARIES"%' ORDER BY "occurredAt" DESC LIMIT 1`)).rows[0];
  assert(summaryAccess && JSON.parse(summaryAccess.reason).resources.some(item => item.type === "ClinicalOrder" && item.id === refillOrderId), "Visit summary access did not audit the refill orders it disclosed");
  steps.push("show the refill history of a visit's medicines in the visit summary for the prescribing and the refill visit, with the refill orders audited");
  // A refill served by pharmacy alone has no consultation: billing closes it once it is paid,
  // without a clinician signing or discharging anything.
  const refillComplete = await requestWithCookie(`/api/visits/${refillVisit.id}/complete`, sessionCookie, { method: "POST" });
  assert(refillComplete.response.ok && refillComplete.body.visit.status === "COMPLETED", `A paid refill-only visit could not be completed: ${refillComplete.response.status} ${JSON.stringify(refillComplete.body)}`);
  const closedRefill = (await pg.query(`SELECT v."status", v."clinicallyClosedAt", (SELECT COUNT(*)::int FROM "Encounter" e WHERE e."visitId" = v."id") AS encounters,
      (SELECT COUNT(*)::int FROM "QueueEntry" q WHERE q."visitId" = v."id" AND q."status" IN ('WAITING', 'CALLED', 'IN_PROGRESS')) AS open,
      (SELECT COUNT(*)::int FROM "AuditEvent" a WHERE a."entityId" = v."id"::text AND a."action" = 'VISIT_COMPLETED' AND a."afterHash" LIKE 'REFILL_ONLY:%') AS audited
    FROM "Visit" v WHERE v."id" = $1`, [refillVisit.id])).rows[0];
  assert(closedRefill.status === "COMPLETED" && closedRefill.clinicallyClosedAt === null && closedRefill.encounters === 0 && closedRefill.open === 0 && closedRefill.audited === 1,
    `Refill completion left the wrong state (${JSON.stringify(closedRefill)})`);
  steps.push("complete a paid refill-only visit from billing without inventing a consultation, closing its queues and auditing it once");
  steps.push("check in a medicine refill, issue the authorised refill once under concurrent retries, supply it through pharmacy, route to billing and stop further refills");
  for (const outcome of ["RECOVERED", "OUTPATIENT", "DECEASED", "REFERRED", "AGAINST_MEDICAL_ADVICE", "OTHER"]) {
    const closureId = randomUUID(); const encounterId = randomUUID();
    await pg.query(`INSERT INTO "Visit" ("id", "facilityId", "patientId", "visitNumber", "clinic", "visitType", "status", "reason", "updatedAt") VALUES ($1,$2,$3,$4,'Outpatient','WALK_IN','ADMITTED','Isolated closure regression',now())`, [closureId, facility.id, patient.id, `E2E-CLOSE-${outcome}`]);
    await pg.query(`INSERT INTO "Encounter" ("id", "visitId", "clinicianId", "status", "signedAt", "updatedAt") VALUES ($1,$2,$3,'SIGNED',now(),now())`, [encounterId, closureId, admin.id]);
    if (outcome === "REFERRED") {
      const referralMissing = await requestWithCookie(`/api/visits/${closureId}/discharge`, sessionCookie, { method: "POST", body: JSON.stringify({ outcome, details: "Referral closure without a receiving handover" }) });
      assert(referralMissing.response.status === 409, "Referral closure accepted missing handover");
      const referral = await api("prepare closure referral", "/api/referrals", { method: "POST", body: JSON.stringify({ visitId: closureId, idempotencyKey: randomUUID(), type: "EXTERNAL", referringDepartment: "General OPD", reason: "Isolated referral closure test", clinicalSummary: "Synthetic clinical handover for integration test", diagnosisSummary: "Synthetic test diagnosis", urgency: "ROUTINE", attachments: [], receivingFacility: "E2E Referral Hospital", receivingDepartment: "Medical outpatient clinic" }) });
      await api("send closure referral", `/api/referrals/${referral.body.referral.id}`, { method: "PATCH", body: JSON.stringify({ status: "SENT" }) });
    }
    const closed = await api(`close signed visit with ${outcome} independently of an invoice`, `/api/visits/${closureId}/discharge`, { method: "POST", body: JSON.stringify({ outcome, details: "Isolated test: clinical circumstances, counselling and handover documented" }) });
    assert(closed.body.visit.status === "DISCHARGED" && closed.body.disposition.outcome === outcome && closed.body.visit.clinicallyClosedAt, `Closure did not preserve ${outcome}`);
    const staleWrite = await requestWithCookie(`/api/visits/${closureId}/consultation`, sessionCookie, { method: "POST", body: JSON.stringify({ action: "SAVE_NOTES", expectedRevision: null, data: { chiefComplaint: "Stale edit", historyPresentingIllness: "Closed record", generalExamination: "Not examined", disposition: "OUTPATIENT" } }) });
    assert(staleWrite.response.status === 409, "Discharged encounter accepted new clinical notes");
  }

  const overdueId = randomUUID(); const overdueQueue = randomUUID();
  await pg.query(`INSERT INTO "Visit" ("id", "facilityId", "patientId", "visitNumber", "clinic", "visitType", "status", "reason", "updatedAt") VALUES ($1,$2,$3,'E2E-OVERDUE','Outpatient','WALK_IN','AWAITING_TRIAGE','Isolated overdue regression',now())`, [overdueId, facility.id, patient.id]);
  await pg.query(`INSERT INTO "QueueEntry" ("id", "visitId", "servicePoint", "priority", "enteredAt") VALUES ($1,$2,'TRIAGE','ROUTINE',now())`, [overdueQueue, overdueId]);
  const earlyCancel = await requestWithCookie(`/api/visits/${overdueId}/cancel`, sessionCookie, { method: "POST", body: JSON.stringify({ reasonCode: "OVERDUE_UNPROCESSED", details: "Attendance reviewed before cancellation" }) });
  assert(earlyCancel.response.status === 409, "Fresh visit accepted an overdue cancellation reason");
  await pg.query(`UPDATE "QueueEntry" SET "enteredAt"=$2 WHERE "id"=$1`, [overdueQueue, new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()]);
  await api("record overdue escalation without automatic reprioritisation", "/api/queues", { method: "POST", body: JSON.stringify({ action: "ESCALATE", queueEntryId: overdueQueue, reason: "Service lead contacted to review overdue attendance" }) });
  await api("cancel reviewed overdue unprocessed visit", `/api/visits/${overdueId}/cancel`, { method: "POST", body: JSON.stringify({ reasonCode: "OVERDUE_UNPROCESSED", details: "Attendance reviewed: patient left before care" }) });

  const deathId = randomUUID(); const deathEncounter = randomUUID(); const unstartedOrder = randomUUID();
  await pg.query(`INSERT INTO "Visit" ("id", "facilityId", "patientId", "visitNumber", "clinic", "visitType", "status", "reason", "updatedAt") VALUES ($1,$2,$3,'E2E-DEATH-SIGN','Outpatient','WALK_IN','UNDER_CONSULTATION','Isolated exception-signing regression',now())`, [deathId, facility.id, patient.id]);
  await pg.query(`INSERT INTO "Encounter" ("id", "visitId", "clinicianId", "status", "plan", "updatedAt") VALUES ($1,$2,$3,'DRAFT',$4,now())`, [deathEncounter, deathId, admin.id, JSON.stringify({ plan: "Synthetic test: circumstances and next steps documented" })]);
  await pg.query(`INSERT INTO "Diagnosis" ("id", "encounterId", "type", "description", "code", "primary") VALUES ($1,$2,'FINAL','Synthetic test diagnosis','MG30.0',true)`, [randomUUID(), deathEncounter]);
  await pg.query(`INSERT INTO "ClinicalOrder" ("id", "visitId", "orderedById", "type", "displayName") VALUES ($1,$2,$3,'MEDICATION','Synthetic unstarted medicine')`, [unstartedOrder, deathId, admin.id]);
  const deathSnapshot = await api("read exceptional consultation revision", `/api/visits/${deathId}/consultation`);
  const deathSaved = deathSnapshot.body.visit.encounters[0];
  const deathRevision = `${deathSaved.id}:${deathSaved.updatedAt}`;
  const deathData = { disposition: "DECEASED", dispositionDetails: "Synthetic mortality test: circumstances and handover recorded" };
  const unsignedDeath = await requestWithCookie(`/api/visits/${deathId}/consultation`, sessionCookie, { method: "POST", body: JSON.stringify({ action: "SIGN", expectedRevision: deathRevision, data: deathData }) });
  assert(unsignedDeath.response.status === 409, "Exceptional signing silently discarded pending orders");
  await api("sign exceptional outcome with explicit unstarted-order cancellation", `/api/visits/${deathId}/consultation`, { method: "POST", body: JSON.stringify({ action: "SIGN", expectedRevision: deathRevision, data: { ...deathData, cancelPendingOrders: true } }) });
  const deathState = (await pg.query(`SELECT v."status", (SELECT "status" FROM "ClinicalOrder" WHERE "id"=$2) AS "orderStatus", (SELECT COUNT(*)::int FROM "QueueEntry" WHERE "visitId"=v."id" AND "status" IN ('WAITING','CALLED','IN_PROGRESS')) AS "activeQueues" FROM "Visit" v WHERE v."id"=$1`, [deathId, unstartedOrder])).rows[0];
  assert(deathState.status === "DISCHARGED" && deathState.orderStatus === "CANCELLED" && deathState.activeQueues === 1, "Exceptional closure did not retain exactly one administrative review task");
  const deathTasks = await pg.query(`SELECT "servicePoint" FROM "QueueEntry" WHERE "visitId"=$1 AND status IN ('WAITING','CALLED','IN_PROGRESS')`, [deathId]);
  assert(deathTasks.rows.every(task => task.servicePoint === "BILLING"), "Deceased patient remained in an ordinary care queue");

  const { verifyPrescriptionList } = await import("./e2e-prescription-list.mjs");
  await verifyPrescriptionList({ pg, api, requestWithCookie, authenticate, sessionCookie, facility, patient, admin, assert, steps });

  const { verifyPrescribingDefaults } = await import("./e2e-prescribing-defaults.mjs");
  await verifyPrescribingDefaults({ pg, api, requestWithCookie, authenticate, sessionCookie, facility, patient, admin, assert, steps });

  const { verifyClinicRegistry } = await import("./e2e-clinic-registry.mjs");
  await verifyClinicRegistry({ pg, requestWithCookie, sessionCookie, authenticate, facility, otherFacilityId, assert, steps });
  const { verifyInvoiceDiscounts } = await import("./e2e-invoice-discounts.mjs");
  await verifyInvoiceDiscounts({ pg, requestWithCookie, authenticate, facility, assert, steps });
  const { verifyTodayQueues } = await import("./e2e-today-queues.mjs");
  await verifyTodayQueues({ pg, requestWithCookie, authenticate, facility, assert, steps });
  const { verifyConsultationChargeReplay } = await import("./e2e-consultation-charge.mjs");
  await verifyConsultationChargeReplay({ pg, requestWithCookie, sessionCookie, authenticate, facility, assert, steps });
  const { verifyFamilyPlanningConsultation } = await import("./e2e-fp-consultation.mjs");
  await verifyFamilyPlanningConsultation({ pg, requestWithCookie, sessionCookie, authenticate, facility, assert, steps });
  const { verifyAncEpisodes } = await import("./e2e-anc-episodes.mjs");
  await verifyAncEpisodes({ pg, requestWithCookie, authenticate, facility, assert, steps });
  const { verifyPncLinkage } = await import("./e2e-pnc-linkage.mjs");
  await verifyPncLinkage({ pg, requestWithCookie, authenticate, facility, assert, steps });
  // Child welfare clinic, immunization doses, growth and register (MWEIN_HMIS §7).
  await verifyChildWelfare({ pg, requestWithCookie, authenticate, facility, assert, steps });
  // MOH 405 ANC and postnatal register exports, draft layout until verified (MWEIN_HMIS §12).
  await verifyRegisterExports({ pg, requestWithCookie, authenticate, facility, origin, assert, steps });
  await verifySummaryReports({ pg, requestWithCookie, authenticate, facility, origin, assert, steps });
  const { verifyCashPrepayment } = await import("./e2e-prepayment.mjs");
  await verifyCashPrepayment({ pg, requestWithCookie, sessionCookie, facility, admin, assert, steps });
  const { verifyAllergyRecord } = await import("./e2e-allergies.mjs");
  await verifyAllergyRecord({ pg, requestWithCookie, authenticate, facility, otherFacilityId, admin, assert, steps });
  const { verifyPatientJourney, verifyConcurrentResultHandoff } = await import("./e2e-patient-journey.mjs");
  await verifyPatientJourney({ pg, api, requestWithCookie, sessionCookie, facility, patient, admin, assert, steps });
  await verifyConcurrentResultHandoff({ pg, requestWithCookie, sessionCookie, facility, admin, assert, steps });
  const { verifyTriageReleaseReview } = await import("./e2e-triage-release-review.mjs");
  await verifyTriageReleaseReview({ pg, requestWithCookie, sessionCookie, facility, patient, assert, steps });
  const { verifyTriageObservationReview } = await import("./e2e-triage-observation-review.mjs");
  await verifyTriageObservationReview({ pg, requestWithCookie, sessionCookie, facility, patient, assert, steps });

  await verifySupplyDocuments({ pg, api, requestWithCookie, authenticate, sessionCookie, facility, medicine, storeId, otherFacilityId, assert, steps });

  const { verifyPayerCoverage } = await import("./e2e-payer-coverage.mjs");
  await verifyPayerCoverage({ pg, requestWithCookie, authenticate, facility, otherFacilityId, admin, assert, steps });
  await verifyDocumentNumbering({ pg, requestWithCookie, sessionCookie, facility, admin, assert, steps });
  const auditExport = await requestWithCookie("/api/admin/audit/export", sessionCookie);
  assert(auditExport.response.ok, `Audit export failed: ${JSON.stringify(auditExport.body)}`);
  assert(auditExport.body.chain.valid === true && Number(auditExport.body.chain.eventCount) > 0, "Audit export did not verify its serialized chain");
  assert(auditExport.response.headers.get("x-audit-export-sha256")?.length === 64, "Audit export omitted its SHA-256 digest");
  const accessEvents = auditExport.body.events.filter((event) => event.action === "CLINICAL_RECORDS_ACCESSED");
  assert(accessEvents.some((event) => JSON.parse(event.reason).context === "PATIENT_HISTORY"), "Patient history disclosure was missing from the retained audit chain");
  assert(accessEvents.some((event) => JSON.parse(event.reason).context === "VISIT_WORKLIST"), "Visit worklist disclosure was missing from the retained audit chain");
  assert(auditExport.body.events.some(event => event.action === "SENSITIVE_DATA_ACCESSED" && event.reason === "OPERATIONS_READ:supply-document-print"), "Supply print requests were missing from the retained audit chain");
  assert(auditExport.body.events.filter(event => event.action === "GOODS_RECEIPT_POSTED").length === 3, "Goods receipt posting evidence was missing or duplicated in the audit chain");
  assert(accessEvents.every((event) => event.userId && event.sessionId && event.facilityId === facility.id), "Read audit events omitted their actor/session/facility boundary");
  steps.push("verify clinical access events are retained with actor, session and facility");
  steps.push("verify facility audit chain and export digest");

  let throttled = false;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const denied = await requestWithCookie("/api/auth/login", "", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.55" },
      body: JSON.stringify({ facilityCode: "MMS", email: "unknown@example.test", password: "definitely-wrong" }),
    });
    throttled = denied.response.status === 429;
  }
  assert(throttled, "Repeated invalid sign-in attempts were not throttled");
  steps.push("verify persistent sign-in throttling");

  const productionReadiness = await requestWithCookie("/api/ready", "");
  assert(productionReadiness.response.status === 503 && productionReadiness.body.status === "blocked", "Production readiness did not fail closed without approvals and external controls");
  assert(Object.keys(productionReadiness.body).join(",") === "status", "Public readiness exposed internal control details");
  steps.push("verify production readiness fails closed without exposing internal controls");

  if (productionServer) {
    const mfaPort = await availablePort();
    const mfaOrigin = `http://127.0.0.1:${mfaPort}`;
    const mfaServer = spawn(process.execPath, [nextCli, "start", "--hostname", "127.0.0.1", "-p", String(mfaPort)], {
      cwd: root,
      env: { ...process.env, DATABASE_URL: applicationDatabaseUrl, AUTH_SECRET: authSecret, APP_ORIGIN: mfaOrigin, MFA_REQUIRED: "true", NODE_ENV: "production" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    childProcesses.add(mfaServer);
    mfaServer.stdout.on("data", () => {}); mfaServer.stderr.on("data", () => {});
    try {
      await waitForServer(mfaOrigin, mfaServer);
      await verifyMandatoryMfa({ origin: mfaOrigin, pg, password: adminPassword, assert, steps });
    } finally { await stopChild(mfaServer); childProcesses.delete(mfaServer); }
  }

  if (process.env.E2E_TWO_PRESCRIPTIONS === "1" || process.argv.includes("--two-prescriptions")) {
    const { verifyEncounterPharmacy } = await import("./e2e-encounter-pharmacy.mjs");
    await verifyEncounterPharmacy({ pg, facility, admin, storeId, origin, adminPassword });
    steps.push("save two prescriptions through the encounter and dispense both through pharmacy with correct stock and charges after retry");
  }
  console.log(`Outpatient E2E passed (${steps.length} checks)`);
  steps.forEach((step, index) => console.log(`${index + 1}. ${step}`));
  if (process.env.E2E_HOLD === "1") {
    const browserClosureId = randomUUID();
    await pg.query(`INSERT INTO "Visit" ("id", "facilityId", "patientId", "visitNumber", "clinic", "visitType", "status", "reason", "updatedAt") VALUES ($1,$2,$3,'E2E-BROWSER-CLOSE','Outpatient','WALK_IN','ADMITTED','Browser closure regression',now())`, [browserClosureId, facility.id, patient.id]);
    await pg.query(`INSERT INTO "Encounter" ("id", "visitId", "clinicianId", "status", "signedAt", "updatedAt") VALUES ($1,$2,$3,'SIGNED',now(),now())`, [randomUUID(), browserClosureId, admin.id]);
    console.log(`Browser fixture ready at ${origin}`);
    await new Promise((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
  }
} catch (error) {
  // Print before cleanup: a broken socket shutdown must not hide the original failure.
  console.error(error);
  // Preserve bounded diagnostic codes without dumping credentials or server payloads.
  const diagnosticCodes = [...new Set(nextOutput.match(/\b(?:P\d{4}|ECONNRESET|ECONNREFUSED|ETIMEDOUT|40P01|40001|25P02)\b/g) || [])];
  console.error("Isolated application diagnostic codes", JSON.stringify(diagnosticCodes));
  process.exitCode = 1;
} finally {
  const cleanupDeadline = setTimeout(() => {
    console.error("E2E cleanup exceeded 10 seconds; terminating the isolated fixture");
    process.exit(1);
  }, 10_000);
  cleanupDeadline.unref();
  for (const child of childProcesses) await stopChild(child);
  await databaseBackend?.close();
  clearTimeout(cleanupDeadline);
}
