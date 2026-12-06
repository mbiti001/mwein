import { randomUUID } from "node:crypto";

// Only called by the isolated synthetic workflow fixture. Invoice discounts (owner rule from the
// UX/UI brief): cash visits only, at most 10% cumulative of the charges, actor and reason recorded,
// reversal permanent and audited, and discounts reduce the balance exactly like a payment.
export async function verifyInvoiceDiscounts({ pg, requestWithCookie, authenticate, facility, assert, steps }) {
  const reception = await authenticate("MMS", "reception@example.test");
  const billing = await authenticate("MMS", "billing@example.test");
  const nurse = await authenticate("MMS", "nurse@example.test");
  const patientId = randomUUID();
  await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","estimatedAgeYears","updatedAt") VALUES ($1,$2,$3,$4,lower($4),'FEMALE',34,now())`, [patientId, facility.id, `E2E-DISC-${patientId.slice(0, 8)}`, "Synthetic Discount Patient"]);
  const checkIn = await requestWithCookie("/api/visits", reception.cookie, { method: "POST", body: JSON.stringify({ idempotencyKey: randomUUID(), patientId, clinic: "Outpatient", priority: "ROUTINE", visitType: "WALK_IN" }) });
  assert(checkIn.response.status === 201, `Discount check visit was not created: ${checkIn.response.status} ${JSON.stringify(checkIn.body)}`);
  const visitId = checkIn.body.visit.id;
  const invoice = (await pg.query(`SELECT i.id, sum(it.quantity * it."unitPrice")::numeric(14,2) AS charges FROM "Invoice" i JOIN "InvoiceItem" it ON it."invoiceId" = i.id WHERE i."visitId" = $1 GROUP BY i.id`, [visitId])).rows[0];
  assert(invoice && Number(invoice.charges) > 0, "Discount check visit has no charges");
  const charges = Number(invoice.charges);
  const cap = Math.floor(charges * 10) / 100;
  const give = (cookie, amount, reason = "Synthetic hardship approved by the manager", idempotencyKey = randomUUID()) =>
    requestWithCookie(`/api/invoices/${invoice.id}/discounts`, cookie, { method: "POST", body: JSON.stringify({ idempotencyKey, amount, reason }) });

  const denied = await give(nurse.cookie, 1);
  assert(denied.response.status === 403, `A nurse could give a discount: ${denied.response.status}`);
  const over = await give(billing.cookie, Math.round((cap + 0.01) * 100) / 100);
  assert(over.response.status === 422 && /capped at 10%/.test(over.body.error || ""), `A discount above 10% was accepted: ${over.response.status} ${JSON.stringify(over.body)}`);
  const firstKey = randomUUID();
  const first = await give(billing.cookie, Math.round(cap * 60) / 100, undefined, firstKey);
  assert(first.response.status === 201, `A discount within the cap was refused: ${first.response.status} ${JSON.stringify(first.body)}`);
  const replay = await give(billing.cookie, Math.round(cap * 60) / 100, undefined, firstKey);
  assert(replay.response.status === 200 && replay.body.discount.id === first.body.discount.id, "A repeated discount request was not replayed");
  const remaining = Math.round((cap - Math.round(cap * 60) / 100) * 100) / 100;
  const tooMuch = await give(billing.cookie, Math.round((remaining + 0.01) * 100) / 100);
  assert(tooMuch.response.status === 422, `Cumulative discounts above 10% were accepted: ${tooMuch.response.status}`);
  const second = await give(billing.cookie, remaining);
  assert(second.response.status === 201 && Math.abs(second.body.balance - (charges - cap)) < 0.005, `The exact 10% total was refused or miscounted: ${JSON.stringify(second.body)}`);
  steps.push("give cash-visit discounts up to exactly 10% cumulative, refuse 10.01% and nurse access, and replay a repeated request");

  const reversed = await requestWithCookie(`/api/invoices/${invoice.id}/discounts/${first.body.discount.id}/reverse`, billing.cookie, { method: "POST", body: JSON.stringify({ reason: "Synthetic: given in error" }) });
  assert(reversed.response.ok && Math.abs(reversed.body.balance - (charges - remaining)) < 0.005, `Discount reversal did not restore the balance: ${JSON.stringify(reversed.body)}`);
  const again = await requestWithCookie(`/api/invoices/${invoice.id}/discounts/${first.body.discount.id}/reverse`, billing.cookie, { method: "POST", body: JSON.stringify({ reason: "Synthetic: second reversal" }) });
  assert(again.response.status === 409, "A discount was reversed twice");
  const rows = (await pg.query(`SELECT "amount", "reversedAt", "reversedById", "createdById" FROM "InvoiceDiscount" WHERE "invoiceId" = $1 ORDER BY "createdAt"`, [invoice.id])).rows;
  assert(rows.length === 2 && rows[0].reversedAt && rows[0].reversedById && rows.every(row => row.createdById), "Discount history was not kept with actors");
  const audits = (await pg.query(`SELECT "action", COUNT(*)::int AS count FROM "AuditEvent" WHERE "entityId" = $1 AND "action" LIKE 'INVOICE_DISCOUNT_%' GROUP BY "action"`, [invoice.id])).rows;
  const auditCount = Object.fromEntries(audits.map(row => [row.action, row.count]));
  assert(auditCount.INVOICE_DISCOUNT_GIVEN === 2 && auditCount.INVOICE_DISCOUNT_REVERSED === 1, `Discount audit trail is wrong: ${JSON.stringify(auditCount)}`);
  steps.push("reverse a discount once with a reason, keep its history and audit each discount action");

  const worklist = await requestWithCookie("/api/visits", billing.cookie);
  const listed = (worklist.body.visits || []).find(visit => visit.id === visitId);
  const balanceAfterDiscount = Math.round((charges - remaining) * 100) / 100;
  assert(listed?.invoice?.discounts?.length === 2 && listed.prepayment && Math.abs(listed.prepayment.dueBeforeService - balanceAfterDiscount) < 0.005, `The cashier worklist did not reflect the discount: ${JSON.stringify(listed?.prepayment)}`);
  const overpay = await requestWithCookie(`/api/invoices/${invoice.id}/payments`, billing.cookie, { method: "POST", body: JSON.stringify({ idempotencyKey: randomUUID(), method: "MPESA", amount: Math.round((balanceAfterDiscount + 0.01) * 100) / 100, externalReference: `E2EDISC${patientId.slice(0, 6)}A` }) });
  assert(overpay.response.status === 422, `A payment above the discounted balance was accepted: ${overpay.response.status}`);
  const paid = await requestWithCookie(`/api/invoices/${invoice.id}/payments`, billing.cookie, { method: "POST", body: JSON.stringify({ idempotencyKey: randomUUID(), method: "MPESA", amount: balanceAfterDiscount, externalReference: `E2EDISC${patientId.slice(0, 6)}B` }) });
  assert(paid.response.status === 201 && paid.body.settled, `The discounted balance could not be settled: ${paid.response.status} ${JSON.stringify(paid.body)}`);
  const status = (await pg.query(`SELECT status FROM "Invoice" WHERE id = $1`, [invoice.id])).rows[0].status;
  assert(status === "PAID", `A discounted, fully paid invoice was ${status}`);
  const closed = await give(billing.cookie, 0.01);
  assert(closed.response.status === 409, "A discount was given on a paid invoice");
  const receipts = (await pg.query(`SELECT COALESCE(sum(amount),0)::numeric(14,2) AS total FROM "Payment" WHERE "invoiceId" = $1 AND status = 'CONFIRMED'`, [invoice.id])).rows[0].total;
  assert(Math.abs(Number(receipts) - balanceAfterDiscount) < 0.005, "Cash received included the discount");
  steps.push("count the discount in the cashier's balance, refuse overpayment, settle the rest and keep the discount out of cash received");

  // Leave the shared fixture as it was: reverse the payment and cancel the check visit.
  const paymentId = paid.body.payment.id;
  const undo = await requestWithCookie(`/api/payments/${paymentId}/reverse`, billing.cookie, { method: "POST", body: JSON.stringify({ reason: "Synthetic discount check cleanup" }) });
  assert(undo.response.ok, `Discount check payment could not be reversed: ${undo.response.status}`);
  const admin = await authenticate("MMS", "facility.admin@example.test");
  const cancelled = await requestWithCookie(`/api/visits/${visitId}/cancel`, admin.cookie, { method: "POST", body: JSON.stringify({ reasonCode: "PATIENT_LEFT_BEFORE_CARE", details: "Synthetic discount check visit closed before care." }) });
  assert(cancelled.response.ok, `Discount check visit could not be cancelled: ${cancelled.response.status} ${JSON.stringify(cancelled.body)}`);
}
