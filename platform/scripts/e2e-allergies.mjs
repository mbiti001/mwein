import { randomUUID } from "node:crypto";

// Allergy record end to end against the isolated database. Synthetic data only.
export async function verifyAllergyRecord({ pg, requestWithCookie, authenticate, facility, otherFacilityId, admin, assert, steps }) {
  const user = async (facilityId, email, roles) => {
    await pg.query(`INSERT INTO "User" ("id","facilityId","email","displayName","passwordHash","mustChangePassword","updatedAt") VALUES ($1,$2,$3,$4,$5,false,now())`, [randomUUID(), facilityId, email, `Synthetic ${email}`, admin.passwordHash]);
    await pg.query(`INSERT INTO "UserRole" ("userId","roleId") SELECT u.id, r.id FROM "User" u, "Role" r WHERE u.email = $1 AND r.code = ANY($2::text[])`, [email, roles]);
    return (await authenticate(facilityId === facility.id ? "MMS" : "OTHER", email)).cookie;
  };
  const nurse = await user(facility.id, "allergy.nurse@example.test", ["NURSE"]);
  const pharmacist = await user(facility.id, "allergy.pharmacy@example.test", ["PHARMACY"]);
  const reception = await user(facility.id, "allergy.reception@example.test", ["RECEPTION"]);
  const foreignNurse = await user(otherFacilityId, "allergy.other@example.test", ["NURSE"]);
  const call = (cookie, path, method = "GET", body) => requestWithCookie(path, cookie, body === undefined ? { method } : { method, body: JSON.stringify(body) });
  const ok = (result, label) => { assert(result.response.ok, `${label} failed (${result.response.status}): ${JSON.stringify(result.body)}`); return result.body; };
  const patientId = randomUUID();
  await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","estimatedAgeYears","updatedAt") VALUES ($1,$2,$3,$4,$4,'FEMALE',41,now())`, [patientId, facility.id, `E2E-ALLERGY-${patientId.slice(0, 8)}`, "Synthetic allergy patient"]);
  const base = `/api/patients/${patientId}/allergies`;
  const penicillin = { substance: "Synthetic amoxicillin", category: "DRUG", severity: "SEVERE", verification: "CONFIRMED", reaction: "Facial swelling" };

  let record = ok(await call(nurse, base), "read empty allergy record");
  assert(record.status === "NOT_RECORDED" && record.active.length === 0, "New patient did not start with allergies not recorded");
  assert((await call(reception, base)).response.status === 403, "Reception read clinical allergy details");
  assert((await call(foreignNurse, base)).response.status === 404, "Another facility read the allergy record");

  ok(await call(nurse, `${base}/status`, "PUT", { status: "NO_KNOWN_ALLERGIES" }), "record no known allergies");
  record = ok(await call(nurse, base), "read NKA record");
  assert(record.status === "NO_KNOWN_ALLERGIES" && record.statusReviewedBy, "No known allergies was not attributed");
  steps.push("record an attributed 'no known allergies' assertion; reception and other facilities cannot read allergies");

  const created = ok(await call(pharmacist, base, "POST", penicillin), "pharmacist records allergy").allergy;
  record = ok(await call(nurse, base), "read recorded allergy");
  assert(record.status === "ALLERGIES_RECORDED" && record.active.length === 1, "A new allergy did not replace no known allergies");
  assert((await call(nurse, base, "POST", { ...penicillin, substance: "synthetic AMOXICILLIN" })).response.status === 409, "Duplicate active allergy accepted");
  assert((await call(nurse, `${base}/status`, "PUT", { status: "NO_KNOWN_ALLERGIES" })).response.status === 409, "No known allergies recorded over an active allergy");
  assert((await call(pharmacist, `${base}/${created.id}`, "PATCH", { reason: "REFUTED", note: "Pharmacy should not remove warnings" })).response.status === 403, "Pharmacy removed an allergy warning");
  steps.push("pharmacy can add but not remove allergies; duplicates and contradictory 'no known allergies' are refused");

  let edited = false;
  try { await pg.query(`UPDATE "Allergy" SET "severity"='MILD' WHERE id=$1`, [created.id]); } catch { edited = true; }
  assert(edited, "Database allowed an allergy to be edited in place");

  ok(await call(nurse, `${base}/${created.id}`, "PATCH", { reason: "ENTERED_IN_ERROR", note: "Synthetic: recorded against the wrong patient" }), "end allergy");
  record = ok(await call(nurse, base), "read history");
  assert(record.status === "NOT_RECORDED" && record.active.length === 0 && record.history.length === 1 && record.history[0].endReason === "ENTERED_IN_ERROR", "Ended allergy was not kept in history or the status was not reset");
  assert((await call(nurse, `${base}/${created.id}`, "PATCH", { reason: "RESOLVED", note: "Second end attempt" })).response.status === 409, "Allergy ended twice");

  const audit = await pg.query(`SELECT action, "afterHash" FROM "AuditEvent" WHERE "entityId" = ANY($1::text[]) ORDER BY sequence`, [[patientId, created.id]]);
  const actions = audit.rows.map(row => row.action);
  for (const action of ["PATIENT_NO_KNOWN_ALLERGIES_RECORDED", "PATIENT_NO_KNOWN_ALLERGIES_SUPERSEDED", "PATIENT_ALLERGY_RECORDED", "PATIENT_ALLERGY_ENDED", "PATIENT_ALLERGY_STATUS_RESET"])
    assert(actions.includes(action), `Missing allergy audit event ${action}`);
  assert(!JSON.stringify(audit.rows).toLowerCase().includes("amoxicillin"), "Allergy substance text leaked into the audit trail");
  steps.push("end an allergy with a reason, keep it in history, reset the status and audit every change without substance text");
}
