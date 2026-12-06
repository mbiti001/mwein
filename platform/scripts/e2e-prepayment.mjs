import { randomUUID } from "node:crypto";

// Only called by the isolated synthetic workflow fixture. Owner rule: cash patients pay
// before laboratory and pharmacy services; emergencies are exempt.
export async function verifyCashPrepayment({ pg, requestWithCookie, sessionCookie, facility, admin, assert, steps }) {
  async function seedVisit(label, priority, visitType) {
    const patientId = randomUUID(), visitId = randomUUID(), invoiceId = randomUUID(), orderId = randomUUID();
    await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","updatedAt") VALUES ($1,$2,$3,$4,lower($4),'FEMALE',now())`, [patientId, facility.id, `E2E-PREPAY-${label}`, `Synthetic Prepay ${label}`]);
    await pg.query(`INSERT INTO "Visit" (id,"facilityId","patientId","visitNumber",clinic,"visitType",priority,status,reason,"updatedAt") VALUES ($1,$2,$3,$4,'Outpatient',$5,$6,'AWAITING_RESULTS','Synthetic prepayment check',now())`, [visitId, facility.id, patientId, `E2E-PREPAY-${label}`, visitType, priority]);
    await pg.query(`INSERT INTO "Invoice" (id,"patientId","visitId","invoiceNumber","updatedAt") VALUES ($1,$2,$3,$4,now())`, [invoiceId, patientId, visitId, `E2E-PREPAY-INV-${label}`]);
    await pg.query(`INSERT INTO "ClinicalOrder" (id,"visitId","orderedById",type,status,"displayName") VALUES ($1,$2,$3,'LABORATORY','REQUESTED','Synthetic haemoglobin')`, [orderId, visitId, admin.id]);
    await pg.query(`INSERT INTO "LaboratoryOrder" (id,"orderId","testCode","specimenType") VALUES ($1,$2,'PREPAY-HB','Blood')`, [randomUUID(), orderId]);
    await pg.query(`INSERT INTO "InvoiceItem" (id,"invoiceId","serviceCode",description,quantity,"unitPrice") VALUES ($1,$2,'CONSULT-OUTPATIENT','Outpatient consultation',1,500)`, [randomUUID(), invoiceId]);
    await pg.query(`INSERT INTO "InvoiceItem" (id,"invoiceId","orderId","serviceCode",description,quantity,"unitPrice") VALUES ($1,$2,$3,'LAB-PREPAY-HB','Haemoglobin',1,300)`, [randomUUID(), invoiceId, orderId]);
    return { invoiceId, orderId };
  }
  const collect = orderId => requestWithCookie(`/api/orders/${orderId}/specimen`, sessionCookie, { method: "POST", body: JSON.stringify({ action: "COLLECT", collectedAt: new Date().toISOString() }) });

  const cash = await seedVisit("CASH", "ROUTINE", "WALK_IN");
  const refused = await collect(cash.orderId);
  assert(refused.response.status === 402 && /KES 800\.00 is outstanding/.test(refused.body.reason || ""), `Laboratory collected an unpaid cash specimen: ${refused.response.status} ${JSON.stringify(refused.body)}`);
  const partial = await requestWithCookie(`/api/invoices/${cash.invoiceId}/payments`, sessionCookie, { method: "POST", body: JSON.stringify({ method: "MPESA", amount: 500, externalReference: "E2E-PREPAY-PART", idempotencyKey: randomUUID() }) });
  assert(partial.response.status === 201, `Part payment failed: ${JSON.stringify(partial.body)}`);
  const stillRefused = await collect(cash.orderId);
  assert(stillRefused.response.status === 402 && /KES 300\.00 is outstanding/.test(stillRefused.body.reason || ""), "Laboratory collected after only part payment");
  const rest = await requestWithCookie(`/api/invoices/${cash.invoiceId}/payments`, sessionCookie, { method: "POST", body: JSON.stringify({ method: "MPESA", amount: 300, externalReference: "E2E-PREPAY-REST", idempotencyKey: randomUUID() }) });
  assert(rest.response.status === 201, `Remaining payment failed: ${JSON.stringify(rest.body)}`);
  const collected = await collect(cash.orderId);
  assert(collected.response.ok, `Laboratory refused a paid cash specimen: ${JSON.stringify(collected.body)}`);
  steps.push("hold cash laboratory collection until consultation and test charges are paid");

  for (const [label, priority, visitType] of [["EMERGENCY", "EMERGENCY", "WALK_IN"], ["EMERGENCY-TYPE", "URGENT", "EMERGENCY"]]) {
    const emergency = await seedVisit(label, priority, visitType);
    const exempt = await collect(emergency.orderId);
    assert(exempt.response.ok, `Emergency specimen was held for payment: ${JSON.stringify(exempt.body)}`);
  }
  steps.push("exempt emergency visits from pay-before-service");
}
