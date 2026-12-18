import { randomUUID } from "node:crypto";

// Only called by the isolated synthetic workflow fixture. Clinic registry (MWEIN_HMIS §4):
// facility clinics, closing a clinic to check-in, emergencies never refused, audited changes.
export async function verifyClinicRegistry({ pg, requestWithCookie, sessionCookie, authenticate, facility, otherFacilityId, assert, steps }) {
  const reception = await authenticate("MMS", "reception@example.test");
  const listed = await requestWithCookie("/api/clinics", reception.cookie);
  const byCode = Object.fromEntries((listed.body.clinics || []).map(clinic => [clinic.code, clinic]));
  assert(listed.response.ok && byCode.OPD?.name === "General Outpatient Clinic" && byCode.OPD.active && byCode.OPD.operatingHours === "24 hours" && byCode.OPD.tariffCode === "CONSULT-OUTPATIENT", `Clinic registry did not list the General Outpatient Clinic: ${JSON.stringify(byCode.OPD)}`);
  assert(byCode.NCD && !byCode.NCD.active && byCode.NCD.checkInName === null, "A clinic without a built module was open");
  assert(byCode.CWC && !byCode.CWC.active && byCode.CWC.checkInName === "Child Welfare" && byCode.CWC.tariffCode === "CONSULT-CWC", "Child welfare did not start closed with its tariff code");
  assert(byCode.FP && byCode.FP.active && byCode.FP.checkInName === "Family Planning" && byCode.FP.consultationRule === "ON_CLINICIAN_REQUEST", `Family Planning should be open with its consultation rule: ${JSON.stringify(byCode.FP)}`);
  assert(Object.values(byCode).filter(clinic => clinic.code !== "FP").every(clinic => clinic.consultationRule === "AT_CHECK_IN"), "A clinic other than Family Planning stopped charging its consultation at check-in");
  const denied = await requestWithCookie("/api/clinics/PAEDS", reception.cookie, { method: "PATCH", body: JSON.stringify({ active: false, reason: "Reception may not close clinics" }) });
  assert(denied.response.status === 403, "Reception could change the clinic registry");
  steps.push("list the facility clinic registry and refuse changes without catalogue rights");

  const patientId = randomUUID();
  await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","estimatedAgeYears","updatedAt") VALUES ($1,$2,$3,$4,lower($4),'MALE',6,now())`, [patientId, facility.id, `E2E-CLINIC-${patientId.slice(0, 8)}`, "Synthetic Clinic Registry Child"]);
  const closed = await requestWithCookie("/api/clinics/PAEDS", sessionCookie, { method: "PATCH", body: JSON.stringify({ active: false, operatingHours: "Mon-Fri 8am-5pm", reason: "Synthetic: paediatrician on leave" }) });
  assert(closed.response.ok && closed.body.clinic.active === false, `Administrator could not close a clinic: ${JSON.stringify(closed.body)}`);
  const refused = await requestWithCookie("/api/visits", reception.cookie, { method: "POST", body: JSON.stringify({ idempotencyKey: randomUUID(), patientId, clinic: "Paediatrics", priority: "ROUTINE", visitType: "WALK_IN" }) });
  assert(refused.response.status === 409 && /not open for check-in/.test(refused.body.error || ""), `A closed clinic accepted a routine check-in: ${refused.response.status} ${JSON.stringify(refused.body)}`);
  const visitsAfterRefusal = (await pg.query(`SELECT COUNT(*)::int AS count FROM "Visit" WHERE "patientId" = $1`, [patientId])).rows[0].count;
  assert(visitsAfterRefusal === 0, "A refused check-in still created a visit");
  const emergencyClose = await requestWithCookie("/api/clinics/EMERGENCY", sessionCookie, { method: "PATCH", body: JSON.stringify({ active: false, reason: "Synthetic attempt to close emergency" }) });
  assert(emergencyClose.response.status === 422, "Emergency could be switched off");
  const unbuilt = await requestWithCookie("/api/clinics/NCD", sessionCookie, { method: "PATCH", body: JSON.stringify({ active: true, reason: "Synthetic attempt to open NCD early" }) });
  assert(unbuilt.response.status === 422 && /not built yet/.test(unbuilt.body.error || ""), "A clinic without a module could be opened");
  const unpriced = await requestWithCookie("/api/clinics/CWC", sessionCookie, { method: "PATCH", body: JSON.stringify({ active: true, reason: "Synthetic attempt to open child welfare unpriced" }) });
  assert(unpriced.response.status === 422 && /active KES item/.test(unpriced.body.error || ""), "Child welfare opened without a priced consultation");
  steps.push("close a clinic to routine check-in, keep emergency open and keep unbuilt clinics closed");

  const emergency = await requestWithCookie("/api/visits", reception.cookie, { method: "POST", body: JSON.stringify({ idempotencyKey: randomUUID(), patientId, clinic: "Paediatrics", priority: "EMERGENCY", visitType: "EMERGENCY" }) });
  assert(emergency.response.status === 201, `An emergency was refused at a closed clinic: ${emergency.response.status} ${JSON.stringify(emergency.body)}`);
  const recorded = (await pg.query(`SELECT "clinic", "clinicCode" FROM "Visit" WHERE "id" = $1`, [emergency.body.visit.id])).rows[0];
  assert(recorded.clinic === "Paediatrics" && recorded.clinicCode === "PAEDS", `Visit clinic code was not recorded: ${JSON.stringify(recorded)}`);
  const cancelled = await requestWithCookie(`/api/visits/${emergency.body.visit.id}/cancel`, sessionCookie, { method: "POST", body: JSON.stringify({ reasonCode: "PATIENT_LEFT_BEFORE_CARE", details: "Synthetic registry check visit closed before care." }) });
  assert(cancelled.response.ok, `Registry check visit could not be cancelled: ${cancelled.response.status} ${JSON.stringify(cancelled.body)}`);
  const reopened = await requestWithCookie("/api/clinics/PAEDS", sessionCookie, { method: "PATCH", body: JSON.stringify({ active: true, reason: "Synthetic: paediatrician back" }) });
  assert(reopened.response.ok && reopened.body.clinic.active === true, `Clinic could not be reopened: ${JSON.stringify(reopened.body)}`);
  const audits = (await pg.query(`SELECT COUNT(*)::int AS count FROM "AuditEvent" WHERE "action" = 'CLINIC_SERVICE_UPDATED' AND "facilityId" = $1`, [facility.id])).rows[0].count;
  assert(audits === 2, `Clinic changes were not audited exactly once each (${audits})`);
  const otherRows = (await pg.query(`SELECT COUNT(*)::int AS count FROM "ClinicService" WHERE "facilityId" = $1 AND "operatingHours" = 'Mon-Fri 8am-5pm'`, [otherFacilityId])).rows[0].count;
  assert(otherRows === 0, "A clinic change leaked into another facility");
  steps.push("record the visit clinic code, admit emergencies at a closed clinic and audit each registry change within the facility");
}
