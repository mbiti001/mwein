import { randomUUID } from "node:crypto";

// Only called by the isolated synthetic workflow fixture. One KES 500 consultation per visit
// (owner rule from the UX/UI brief): stable across a replayed check-in, queue transfers there
// and back, and payer changes (cash to SHA and back), and refused a second time in storage.
export async function verifyConsultationChargeReplay({ pg, requestWithCookie, sessionCookie, authenticate, facility, assert, steps }) {
  const reception = await authenticate("MMS", "reception@example.test");
  const billing = await authenticate("MMS", "billing@example.test");
  const patientId = randomUUID();
  await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","estimatedAgeYears","updatedAt") VALUES ($1,$2,$3,$4,lower($4),'MALE',41,now())`, [patientId, facility.id, `E2E-CONSULT-${patientId.slice(0, 8)}`, "Synthetic Consultation Charge Patient"]);
  const shaNumber = `SYNTH-SHA-${patientId.slice(0, 8)}`;
  await pg.query(`INSERT INTO "PatientIdentifier" (id,"patientId",type,value) VALUES ($1,$2,'SHA',$3)`, [randomUUID(), patientId, shaNumber]);
  const consultLines = async visitId => (await pg.query(`SELECT it."serviceCode", it.quantity::numeric AS quantity, it."unitPrice"::numeric AS price FROM "InvoiceItem" it JOIN "Invoice" i ON i.id = it."invoiceId" WHERE i."visitId" = $1 AND it."serviceCode" LIKE 'CONSULT-%'`, [visitId])).rows;
  const expectOne = async (visitId, when) => {
    const lines = await consultLines(visitId);
    assert(lines.length === 1 && Number(lines[0].quantity) === 1 && Number(lines[0].price) === 500, `Expected one KES 500 consultation ${when}, found ${JSON.stringify(lines)}`);
  };

  const key = randomUUID();
  const body = JSON.stringify({ idempotencyKey: key, patientId, clinic: "Outpatient", priority: "ROUTINE", visitType: "WALK_IN" });
  const [first, second] = await Promise.all([1, 2].map(() => requestWithCookie("/api/visits", reception.cookie, { method: "POST", body })));
  const created = [first, second].find(result => result.response.status === 201) ?? first;
  assert([first, second].every(result => [200, 201].includes(result.response.status)) && first.body.visit.id === second.body.visit.id, `Concurrent replayed check-ins did not resolve to one visit: ${first.response.status}/${second.response.status}`);
  const visitId = created.body.visit.id;
  await expectOne(visitId, "after a concurrent replayed check-in");
  const independent = await requestWithCookie("/api/visits", reception.cookie, { method: "POST", body: JSON.stringify({ idempotencyKey: randomUUID(), patientId, clinic: "Outpatient", priority: "ROUTINE", visitType: "WALK_IN" }) });
  assert(independent.response.status === 409 && independent.body.visit?.id === visitId, "A second check-in for an active visit was not routed to the existing visit");
  await expectOne(visitId, "after a second check-in attempt");
  steps.push("keep one KES 500 consultation across concurrent replayed and repeated check-ins");

  const activeEntry = async () => (await pg.query(`SELECT id, "servicePoint" FROM "QueueEntry" WHERE "visitId" = $1 AND status IN ('WAITING','CALLED','IN_PROGRESS') ORDER BY "enteredAt" DESC LIMIT 1`, [visitId])).rows[0];
  for (const target of ["CONSULTATION", "TRIAGE", "CONSULTATION"]) {
    const entry = await activeEntry();
    if (entry.servicePoint === target) continue;
    const moved = await requestWithCookie("/api/queues", sessionCookie, { method: "POST", body: JSON.stringify({ action: "TRANSFER", queueEntryId: entry.id, targetServicePoint: target, reason: "Synthetic transfer for charge replay check" }) });
    assert(moved.response.ok, `Queue transfer to ${target} failed: ${moved.response.status} ${JSON.stringify(moved.body)}`);
    await expectOne(visitId, `after a transfer to ${target}`);
  }
  steps.push("keep the same consultation charge across queue transfers to consultation, back to triage and again");

  const sha = (await pg.query(`SELECT id FROM "Payer" WHERE "facilityId" = $1 AND code = 'SHA'`, [facility.id])).rows[0];
  assert(sha, "The facility has no SHA payer record");
  const toSha = await requestWithCookie(`/api/visits/${visitId}/coverage`, billing.cookie, { method: "PUT", body: JSON.stringify({ coverage: { payerId: sha.id, memberNumber: shaNumber, shaFund: "PHF" }, reason: "Synthetic: patient presented SHA details" }) });
  assert(toSha.response.ok && toSha.body.mode === "SHA", `Payer change to SHA failed: ${toSha.response.status} ${JSON.stringify(toSha.body)}`);
  await expectOne(visitId, "after changing the payer to SHA (same tariff)");
  const toCash = await requestWithCookie(`/api/visits/${visitId}/coverage`, billing.cookie, { method: "PUT", body: JSON.stringify({ coverage: null, reason: "Synthetic: patient chose to pay cash" }) });
  assert(toCash.response.ok && toCash.body.mode === "CASH", `Payer change back to cash failed: ${toCash.response.status}`);
  await expectOne(visitId, "after changing the payer back to cash");
  const invoiceId = (await pg.query(`SELECT id FROM "Invoice" WHERE "visitId" = $1`, [visitId])).rows[0].id;
  let refused = false;
  try { await pg.query(`INSERT INTO "InvoiceItem" (id,"invoiceId","serviceCode",description,quantity,"unitPrice") VALUES (gen_random_uuid(),$1,'CONSULT-OUTPATIENT','Second consultation',1,500)`, [invoiceId]); } catch { refused = true; }
  assert(refused, "Storage accepted a second consultation charge on one visit");
  steps.push("keep the consultation charge and its KES 500 tariff through cash to SHA and back, and refuse a second one in storage");

  const cancelled = await requestWithCookie(`/api/visits/${visitId}/cancel`, reception.cookie, { method: "POST", body: JSON.stringify({ reasonCode: "PATIENT_LEFT_BEFORE_CARE", details: "Synthetic consultation charge check closed before care." }) });
  assert(cancelled.response.ok, `Consultation charge check visit could not be cancelled: ${cancelled.response.status} ${JSON.stringify(cancelled.body)}`);
}
