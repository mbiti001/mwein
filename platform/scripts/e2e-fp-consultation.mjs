import { randomUUID } from "node:crypto";

// Only called by the isolated synthetic workflow fixture. Family Planning consultation exception
// (owner rule): walk-ins open with no consultation fee; a clinician may add the clinic's one
// KES 500 fee with an audited reason; it stays one line under retries and concurrent requests.
export async function verifyFamilyPlanningConsultation({ pg, requestWithCookie, sessionCookie, authenticate, facility, assert, steps }) {
  const reception = await authenticate("MMS", "reception@example.test");
  const clinician = await authenticate("MMS", "clinician@example.test");

  const closedCheckIn = async patientId => requestWithCookie("/api/visits", reception.cookie, { method: "POST", body: JSON.stringify({ idempotencyKey: randomUUID(), patientId, clinic: "Family Planning", priority: "ROUTINE", visitType: "WALK_IN" }) });
  const patientId = randomUUID();
  await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","estimatedAgeYears","updatedAt") VALUES ($1,$2,$3,$4,lower($4),'FEMALE',29,now())`, [patientId, facility.id, `E2E-FP-${patientId.slice(0, 8)}`, "Synthetic Family Planning Patient"]);
  const shut = await closedCheckIn(patientId);
  assert(shut.response.status === 409, `Family Planning accepted check-in before it was opened: ${shut.response.status}`);
  const opened = await requestWithCookie("/api/clinics/FP", sessionCookie, { method: "PATCH", body: JSON.stringify({ active: true, reason: "Synthetic: open Family Planning for the exception check" }) });
  assert(opened.response.ok, `Family Planning could not be opened: ${opened.response.status} ${JSON.stringify(opened.body)}`);
  steps.push("keep Family Planning closed until a facility administrator opens it");

  const checkedIn = await closedCheckIn(patientId);
  assert(checkedIn.response.status === 201, `Family Planning check-in failed: ${checkedIn.response.status} ${JSON.stringify(checkedIn.body)}`);
  const visitId = checkedIn.body.visit.id;
  const lines = async () => (await pg.query(`SELECT it.id, it."serviceCode", it.quantity::numeric AS quantity, it."unitPrice"::numeric AS price FROM "InvoiceItem" it JOIN "Invoice" i ON i.id = it."invoiceId" WHERE i."visitId" = $1 AND it."serviceCode" LIKE 'CONSULT-%'`, [visitId])).rows;
  assert((await lines()).length === 0, "A Family Planning walk-in was charged a consultation at check-in");
  const clinicCode = (await pg.query(`SELECT "clinicCode" FROM "Visit" WHERE id = $1`, [visitId])).rows[0].clinicCode;
  assert(clinicCode === "FP", `Family Planning visit has clinic code ${clinicCode}`);
  steps.push("open a Family Planning walk-in with no consultation fee");

  const add = (cookie, reason = "Synthetic: method side effects needed a clinical review") =>
    requestWithCookie(`/api/visits/${visitId}/consultation-charge`, cookie, { method: "POST", body: JSON.stringify({ reason }) });
  const denied = await add(reception.cookie);
  assert(denied.response.status === 403, `Reception added a consultation fee: ${denied.response.status}`);
  const vague = await add(clinician.cookie, "needed");
  assert(vague.response.status === 422, `A consultation fee was added without a proper reason: ${vague.response.status}`);
  const results = await Promise.all([1, 2, 3].map(() => add(clinician.cookie)));
  assert(results.every(result => [200, 201].includes(result.response.status)) && results.filter(result => result.response.status === 201).length === 1,
    `Concurrent clinician requests did not settle on one fee: ${results.map(result => result.response.status).join("/")}`);
  const charged = await lines();
  assert(charged.length === 1 && charged[0].serviceCode === "CONSULT-FAMILY PLANNING" && Number(charged[0].price) === 500 && Number(charged[0].quantity) === 1,
    `Expected one KES 500 Family Planning consultation, found ${JSON.stringify(charged)}`);
  assert(results.every(result => result.body.item.id === charged[0].id), "A clinician was shown a different fee from the one stored");
  const replay = await add(clinician.cookie);
  assert(replay.response.status === 200 && replay.body.alreadyCharged === true && (await lines()).length === 1, "Asking again added a second fee");
  const audits = (await pg.query(`SELECT reason FROM "AuditEvent" WHERE action = 'CONSULTATION_CHARGE_ADDED' AND "entityId" = $1`, [visitId])).rows;
  assert(audits.length === 1 && audits[0].reason === "Synthetic: method side effects needed a clinical review", `Expected one audited reason, found ${JSON.stringify(audits)}`);
  steps.push("let only a clinician add one KES 500 Family Planning consultation, with an audited reason, under concurrent and repeated requests");

  const prices = (await pg.query(`SELECT code, "unitPrice"::numeric AS price FROM "CatalogItem" WHERE "facilityId" = $1 AND code IN ('FP-IUCD-INSERTION','FP-IUCD-REMOVAL','FP-IMPLANT-REMOVAL') AND active`, [facility.id])).rows;
  const price = Object.fromEntries(prices.map(row => [row.code, Number(row.price)]));
  assert(price["FP-IUCD-INSERTION"] === 1500 && price["FP-IUCD-REMOVAL"] === 500 && price["FP-IMPLANT-REMOVAL"] === 500, `Family Planning procedure prices differ from the owner's tariff: ${JSON.stringify(price)}`);
  steps.push("price IUCD insertion at KES 1,500 and IUCD and implant removal at KES 500 each");

  // Leave the shared fixture as it was.
  const cancelled = await requestWithCookie(`/api/visits/${visitId}/cancel`, reception.cookie, { method: "POST", body: JSON.stringify({ reasonCode: "PATIENT_LEFT_BEFORE_CARE", details: "Synthetic Family Planning check closed." }) });
  assert(cancelled.response.ok, `Family Planning check visit could not be cancelled: ${cancelled.response.status} ${JSON.stringify(cancelled.body)}`);
  const closed = await requestWithCookie("/api/clinics/FP", sessionCookie, { method: "PATCH", body: JSON.stringify({ active: false, reason: "Synthetic: close Family Planning after the check" }) });
  assert(closed.response.ok, `Family Planning could not be closed again: ${closed.response.status}`);
}
