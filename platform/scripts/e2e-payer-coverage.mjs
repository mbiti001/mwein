import { randomUUID } from "node:crypto";

// Payer arrangements end to end against the isolated database: SHA cover, a private
// insurer with a contract-backed co-payment, cash, and a payer change. Synthetic data only.
export async function verifyPayerCoverage({ pg, requestWithCookie, authenticate, facility, otherFacilityId, admin, assert, steps }) {
  const run = randomUUID().slice(0, 8).toUpperCase();
  const shaNumber = `SHA-PAYER-${run}`;
  const insMember = `INS-PAYER-${run}`;
  const user = async (facilityId, email, roles) => {
    const id = randomUUID();
    await pg.query(`INSERT INTO "User" ("id","facilityId","email","displayName","passwordHash","mustChangePassword","updatedAt") VALUES ($1,$2,$3,$4,$5,false,now())`, [id, facilityId, email, `Synthetic ${email}`, admin.passwordHash]);
    await pg.query(`INSERT INTO "UserRole" ("userId","roleId") SELECT $1,"id" FROM "Role" WHERE "code" = ANY($2::text[])`, [id, roles]);
    return (await authenticate(facilityId === facility.id ? "MMS" : "OTHER", email)).cookie;
  };
  const finance = await user(facility.id, "payer.finance@example.test", ["RECEPTION", "BILLING", "FINANCE_MANAGER"]);
  const reception = await user(facility.id, "payer.reception@example.test", ["RECEPTION"]);
  const foreignBilling = await user(otherFacilityId, "payer.other@example.test", ["BILLING"]);
  const call = (cookie, path, method = "GET", body) => requestWithCookie(path, cookie, body === undefined ? { method } : { method, body: JSON.stringify(body) });
  const ok = (result, label) => { assert(result.response.ok, `${label} failed (${result.response.status}): ${JSON.stringify(result.body)}`); return result.body; };

  const patient = async (label, shaNumber) => {
    const id = randomUUID();
    await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","estimatedAgeYears","updatedAt") VALUES ($1,$2,$3,$4,$4,'FEMALE',34,now())`, [id, facility.id, `E2E-PAYER-${label}`, `synthetic payer ${label.toLowerCase()}`]);
    if (shaNumber) await pg.query(`INSERT INTO "PatientIdentifier" (id,"patientId",type,value) VALUES ($1,$2,'SHA',$3)`, [randomUUID(), id, shaNumber]);
    return id;
  };
  const checkIn = (cookie, patientId, coverage) => call(cookie, "/api/visits", "POST", { idempotencyKey: randomUUID(), patientId, clinic: "Outpatient", priority: "ROUTINE", visitType: "WALK_IN", ...(coverage ? { coverage } : {}) });
  const pay = (cookie, invoiceId, amount) => call(cookie, `/api/invoices/${invoiceId}/payments`, "POST", { idempotencyKey: randomUUID(), method: "MPESA", amount, externalReference: `E2E-PAYER-${randomUUID().slice(0, 8)}` });

  // Register and permissions.
  const register = ok(await call(finance, "/api/payers"), "read payer register");
  const sha = register.payers.find((payer) => payer.code === "SHA" && payer.type === "SHA");
  assert(sha?.active, "SHA was not registered as the statutory payer");
  assert((await call(reception, "/api/payers", "POST", { code: "NOPE", name: "Denied", type: "PRIVATE_INSURER" })).response.status === 403, "Reception registered a payer");
  const insurer = ok(await call(finance, "/api/payers", "POST", { code: "E2E-INS", name: "Synthetic Private Insurer", type: "PRIVATE_INSURER" }), "register private insurer").payer;
  steps.push("register SHA as statutory payer and a private insurer under payers.manage only");

  // A. SHA cover: nothing is collected from the patient; co-pay without a contract rule is refused.
  const shaPatient = await patient("SHA", shaNumber);
  const mismatched = await checkIn(reception, shaPatient, { payerId: sha.id, memberNumber: "SHA-E2E-9999" });
  assert(mismatched.response.status === 422, "SHA cover accepted a member number that differs from the patient record");
  assert((await call(finance, `/api/patients?q=E2E-PAYER-SHA`)).response.ok, "patient search failed");
  const shaVisit = ok(await checkIn(reception, shaPatient, { payerId: sha.id, memberNumber: shaNumber, shaFund: "PHF", eligibilityStatus: "VERIFIED_BY_STAFF", eligibilityReference: "ELIG-E2E-1" }), "check in with SHA cover").visit;
  assert(shaVisit.coverage?.payerId === sha.id, "SHA cover was not recorded at check-in");
  const shaLine = shaVisit.invoice.items[0];
  const shaLineTotal = Number(shaLine.quantity) * Number(shaLine.unitPrice);
  const earlyPayment = await pay(finance, shaVisit.invoice.id, 10);
  assert(earlyPayment.response.status === 409, "A covered patient was charged before the payer/patient split was decided");
  const shaCopay = await call(finance, `/api/invoices/${shaVisit.invoice.id}/shares`, "POST", { decisions: [{ invoiceItemId: shaLine.id, patientShareAmount: 100, reason: "SCHEME_COPAY" }] });
  assert(shaCopay.response.status === 422 && /contract rule/.test(shaCopay.body.error), "An SHA co-payment was accepted without an approved contract rule");
  const shaSplit = ok(await call(finance, `/api/invoices/${shaVisit.invoice.id}/shares`, "POST", { decisions: [{ invoiceItemId: shaLine.id, patientShareAmount: 0 }] }), "record full SHA cover").split;
  assert(shaSplit.payerResponsibility === shaLineTotal && shaSplit.patientResponsibility === 0, "SHA split did not assign the line to SHA");
  assert((await pay(finance, shaVisit.invoice.id, 10)).response.status === 422, "A patient paid for a service SHA covers in full");
  const unsignedClaim = await call(finance, `/api/invoices/${shaVisit.invoice.id}/claims`, "POST", { payer: "SHA", memberNumber: shaNumber, coveredItemIds: [shaLine.id], shaPreparation: { fund: "PHF", emergency: false, preauthorisationRequired: false } });
  assert(unsignedClaim.response.status === 409, "An SHA claim was prepared before the encounter was signed");
  assert((await call(reception, `/api/invoices/${shaVisit.invoice.id}/shares`, "POST", { decisions: [{ invoiceItemId: shaLine.id, patientShareAmount: 0 }] })).response.status === 403, "Reception changed a payer split");
  assert((await call(foreignBilling, `/api/visits/${shaVisit.id}/coverage`)).response.status === 404, "Another facility read this visit's cover");
  steps.push("SHA cover: bind to patient SHA number, refuse unruled co-payment and pre-split charges, keep cover facility-private");

  // B. Private insurer with a contract-backed co-payment.
  const insPatient = await patient("INS");
  const insVisit = ok(await checkIn(finance, insPatient, { payerId: insurer.id, memberNumber: insMember, schemeName: "Synthetic Gold", eligibilityStatus: "PENDING" }), "check in with private insurer").visit;
  const insLine = insVisit.invoice.items[0];
  const insTotal = Number(insLine.quantity) * Number(insLine.unitPrice);
  const copay = Math.min(100, Math.round(insTotal * 0.2 * 100) / 100);
  const unruled = await call(finance, `/api/invoices/${insVisit.invoice.id}/shares`, "POST", { decisions: [{ invoiceItemId: insLine.id, patientShareAmount: copay, reason: "SCHEME_COPAY" }] });
  assert(unruled.response.status === 422, "Insurer co-payment accepted before a contract rule existed");
  ok(await call(finance, `/api/payers/${insurer.id}/rules`, "POST", { reason: "SCHEME_COPAY", evidenceReference: "Synthetic scheme schedule s.4" }), "approve insurer co-payment rule");
  const insSplit = ok(await call(finance, `/api/invoices/${insVisit.invoice.id}/shares`, "POST", { decisions: [{ invoiceItemId: insLine.id, patientShareAmount: copay, reason: "SCHEME_COPAY" }] }), "record insurer co-payment").split;
  assert(Math.abs(insSplit.patientResponsibility - copay) < 0.001 && Math.abs(insSplit.payerResponsibility - (insTotal - copay)) < 0.001, "Co-payment split totals are wrong");
  assert((await pay(finance, insVisit.invoice.id, copay + 1)).response.status === 422, "Patient was charged more than the co-payment");
  ok(await pay(finance, insVisit.invoice.id, copay), "collect co-payment");
  const insClaim = ok(await call(finance, `/api/invoices/${insVisit.invoice.id}/claims`, "POST", { payer: "PRIVATE_INSURER", memberNumber: insMember, coveredItemIds: [insLine.id] }), "claim insurer share").claim;
  assert(Math.abs(Number(insClaim.amount) - (insTotal - copay)) < 0.001 && insClaim.payerId === insurer.id, "Claim did not carry only the insurer share");
  const claimLine = (await pg.query(`SELECT amount, "patientShareAmount" FROM "ClaimLine" WHERE "claimId" = $1`, [insClaim.id])).rows[0];
  assert(Math.abs(Number(claimLine.patientShareAmount) - copay) < 0.001, "Claim line did not record the patient co-payment");
  assert((await call(finance, `/api/invoices/${insVisit.invoice.id}/shares`, "POST", { decisions: [{ invoiceItemId: insLine.id, patientShareAmount: 0 }] })).response.status === 409, "A claimed line's split was changed");
  assert((await call(finance, `/api/visits/${insVisit.id}/coverage`, "PUT", { coverage: null, reason: "Attempted change after claim" })).response.status === 409, "Payer changed after a claim and payment");
  let triggerBlocked = false;
  try { await pg.query(`UPDATE "InvoiceItem" SET "patientShareAmount" = 0, "patientShareReason" = NULL WHERE id = $1`, [insLine.id]); } catch { triggerBlocked = true; }
  assert(triggerBlocked, "The database allowed a claimed line's split to change");
  steps.push("private insurer: co-payment only with an approved contract rule, patient pays exactly the co-payment, claim carries the insurer share, split locked once claimed");

  // C. Cash visit.
  const cashPatient = await patient("CASH");
  const cashVisit = ok(await checkIn(reception, cashPatient), "check in cash visit").visit;
  const cashView = ok(await call(finance, `/api/visits/${cashVisit.id}/coverage`), "read cash arrangement");
  assert(cashView.mode === "CASH" && cashView.split.patientBalance === cashView.split.total, "Cash visit was not wholly patient-pay");
  ok(await pay(finance, cashVisit.invoice.id, cashView.split.total), "collect cash-visit payment");
  steps.push("cash visit: patient pays the full invoice");

  // D. Payer change before money moves.
  const switchPatient = await patient("SWITCH");
  const switchVisit = ok(await checkIn(reception, switchPatient, { payerId: insurer.id, memberNumber: "INS-E2E-88" }), "check in for payer change").visit;
  assert((await call(reception, `/api/visits/${switchVisit.id}/coverage`, "PUT", { coverage: null, reason: "Patient chose to pay cash" })).response.status === 403, "Reception changed the payer");
  ok(await call(finance, `/api/visits/${switchVisit.id}/coverage`, "PUT", { coverage: null, reason: "Patient chose to pay cash" }), "switch visit to cash");
  const switched = ok(await call(finance, `/api/visits/${switchVisit.id}/coverage`), "read switched arrangement");
  assert(switched.mode === "CASH" && switched.history.length === 1 && switched.history[0].endReason === "Patient chose to pay cash", "Payer change history was not retained");
  steps.push("payer change before payment: ended cover retained with reason; billing permission required");

  // Audit evidence without member numbers.
  const events = (await pg.query(`SELECT action, "afterHash", reason FROM "AuditEvent" WHERE "facilityId" = $1 AND action = ANY($2::text[])`, [facility.id, ["VISIT_COVERAGE_RECORDED", "PATIENT_SHARE_DECIDED", "PAYER_CONTRIBUTION_RULE_APPROVED", "PAYER_REGISTERED", "VISIT_COVERAGE_ENDED", "VISIT_SET_TO_CASH"]])).rows;
  for (const action of ["VISIT_COVERAGE_RECORDED", "PATIENT_SHARE_DECIDED", "PAYER_CONTRIBUTION_RULE_APPROVED", "PAYER_REGISTERED", "VISIT_COVERAGE_ENDED", "VISIT_SET_TO_CASH"])
    assert(events.some((event) => event.action === action), `Audit event ${action} missing`);
  assert(!JSON.stringify(events).includes(shaNumber) && !JSON.stringify(events).includes(insMember), "Member numbers were written to the audit trail");
  steps.push("payer, cover, split and rule changes are in the audit chain without member numbers");
}
