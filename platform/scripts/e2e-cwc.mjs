import { randomUUID } from "node:crypto";

// Only called by the isolated synthetic workflow fixture. Child Welfare and Immunization
// (MWEIN_HMIS §7): the clinic opens only once its consultation price exists, the immunization
// schedule is used only once it is switched on, and each dose is recorded once with its batch.
export async function verifyChildWelfare({ pg, requestWithCookie, authenticate, facility, assert, steps }) {
  const admin = await authenticate("MMS", "facility.admin@example.test");
  const director = await authenticate("MMS", "medical.director@example.test");
  const reception = await authenticate("MMS", "reception@example.test");
  const clinician = await authenticate("MMS", "clinician@example.test");
  const isoDay = offset => { const day = new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" })}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + offset); return day.toISOString().slice(0, 10); };
  const json = (method, body) => ({ method, body: JSON.stringify(body) });

  // The clinic starts closed: opening it needs its consultation price first.
  const openClinic = () => requestWithCookie("/api/clinics/CWC", admin.cookie, json("PATCH", { active: true, reason: "Synthetic: child welfare clinic priced and ready" }));
  const early = await openClinic();
  assert(early.response.status === 422 && /active KES item/.test(early.body.error || ""), `Child welfare opened before its price existed: ${early.response.status} ${JSON.stringify(early.body)}`);
  const priced = await requestWithCookie("/api/catalog", admin.cookie, json("POST", { category: "PROCEDURE", code: "CONSULT-CWC", name: "Child welfare consultation (synthetic price)", unitPrice: 100, active: true }));
  assert(priced.response.status === 201 || priced.response.status === 200, `The child welfare price could not be created: ${priced.response.status} ${JSON.stringify(priced.body)}`);
  const opened = await openClinic();
  assert(opened.response.status === 200 && opened.body.clinic?.active === true, `Child welfare did not open once priced: ${opened.response.status} ${JSON.stringify(opened.body)}`);
  steps.push("open the child welfare clinic only after an administrator creates its consultation price");

  // A baby, 50 days old, checks in at Child Welfare.
  const babyId = randomUUID();
  await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","dateOfBirth","updatedAt") VALUES ($1,$2,$3,$4,lower($4),'MALE',$5,now())`,
    [babyId, facility.id, `E2E-CWC-${babyId.slice(0, 8)}`, "Synthetic CWC Baby", isoDay(-50)]);
  const checkIn = await requestWithCookie("/api/visits", reception.cookie, json("POST", { idempotencyKey: randomUUID(), patientId: babyId, clinic: "Child Welfare", priority: "ROUTINE", visitType: "WALK_IN" }));
  assert(checkIn.response.status === 201, `Child welfare check-in failed: ${checkIn.response.status} ${JSON.stringify(checkIn.body)}`);
  const visitId = checkIn.body.visit.id;
  const charge = (await pg.query(`SELECT ii."serviceCode", ii."unitPrice" FROM "InvoiceItem" ii JOIN "Invoice" i ON i.id = ii."invoiceId" WHERE i."visitId" = $1`, [visitId])).rows;
  assert(charge.length === 1 && charge[0].serviceCode === "CONSULT-CWC" && Number(charge[0].unitPrice) === 100, `Child welfare check-in did not charge its consultation once: ${JSON.stringify(charge)}`);
  steps.push("charge the child welfare consultation once at check-in from the administrator's price");

  // Without a switched-on schedule the record shows doses only.
  const record = () => requestWithCookie(`/api/patients/${babyId}/immunizations`, clinician.cookie);
  const listed = await requestWithCookie("/api/care-schedules?kind=IMMUNIZATION", director.cookie);
  assert(listed.response.ok, `Immunization schedules could not be listed: ${listed.response.status}`);
  let active = listed.body.schedules.find(item => item.status === "ACTIVE");
  if (!active) {
    const before = await record();
    assert(before.response.ok && before.body.scheduleActive === false && before.body.schedule.length === 0, `A draft schedule was used before it was switched on: ${JSON.stringify(before.body)}`);
    let draft = listed.body.schedules.find(item => item.status === "DRAFT");
    if (!draft) {
      const created = await requestWithCookie("/api/care-schedules", director.cookie, json("POST", { kind: "IMMUNIZATION" }));
      assert(created.response.status === 201, `Immunization draft could not be started: ${created.response.status} ${JSON.stringify(created.body)}`);
      draft = created.body.schedule;
    }
    const switched = await requestWithCookie(`/api/care-schedules/${draft.id}/activate`, director.cookie, json("POST", { approvalNote: "Synthetic: checked against the KEPI schedule by the medical director", confirm: true }));
    assert(switched.response.status === 200, `Immunization schedule could not be switched on: ${switched.response.status} ${JSON.stringify(switched.body)}`);
    active = switched.body.schedule;
  }
  const withSchedule = await record();
  const rows = withSchedule.body.schedule ?? [];
  const penta1 = rows.find(row => row.vaccineCode === "PENTA" && row.doseNumber === 1);
  assert(withSchedule.body.scheduleActive === true && penta1?.status === "DUE" && rows.find(row => row.vaccineCode === "OPV" && row.doseNumber === 0)?.status === "OVERDUE",
    `The switched-on schedule did not show the birth polio dose overdue and Penta 1 due at 50 days: ${JSON.stringify(rows.slice(0, 4))}`);
  steps.push("use the immunization schedule only once a clinical-safety administrator switches it on");

  // Doses: BCG from the child health booklet, Penta 1 given here today with its batch.
  const dose = (cookie, body) => requestWithCookie("/api/immunizations", cookie, json("POST", { visitId, ...body }));
  assert((await dose(reception.cookie, { givenHere: false, vaccineCode: "BCG", vaccineName: "BCG", doseNumber: 1, givenOn: isoDay(-50) })).response.status === 403, "Reception recorded a vaccine dose");
  const beforeBirth = await dose(clinician.cookie, { givenHere: false, vaccineCode: "BCG", vaccineName: "BCG", doseNumber: 1, givenOn: isoDay(-51) });
  assert(beforeBirth.response.status === 422, `A dose dated before birth was accepted: ${beforeBirth.response.status}`);
  const bcg = await dose(clinician.cookie, { givenHere: false, vaccineCode: "BCG", vaccineName: "BCG", doseNumber: 1, givenOn: isoDay(-50), givenElsewhereAt: "Synthetic birth hospital" });
  assert(bcg.response.status === 201, `BCG from the booklet could not be recorded: ${bcg.response.status} ${JSON.stringify(bcg.body)}`);
  const expired = await dose(clinician.cookie, { givenHere: true, scheduleItemId: penta1.itemId, vaccineCode: "PENTA", vaccineName: penta1.vaccineName, doseNumber: 1, givenOn: isoDay(0), batchNumber: "SYN-PENTA-OLD", batchExpiry: isoDay(-1) });
  assert(expired.response.status === 422, `An expired batch was accepted: ${expired.response.status}`);
  const penta = { givenHere: true, scheduleItemId: penta1.itemId, vaccineCode: "PENTA", vaccineName: penta1.vaccineName, doseNumber: 1, givenOn: isoDay(0), batchNumber: "SYN-PENTA-001", batchExpiry: isoDay(200), site: penta1.site, route: penta1.route };
  const given = await dose(clinician.cookie, penta);
  assert(given.response.status === 201, `Penta 1 could not be given: ${given.response.status} ${JSON.stringify(given.body)}`);
  const duplicate = await dose(clinician.cookie, { ...penta, batchNumber: "SYN-PENTA-002" });
  assert(duplicate.response.status === 409, `Penta 1 was recorded twice: ${duplicate.response.status}`);
  let edited = false;
  try { await pg.query(`UPDATE "ImmunizationDose" SET "batchNumber" = 'SYN-CHANGED' WHERE id = $1`, [given.body.dose.id]); edited = true; } catch { /* refused */ }
  assert(!edited, "The database allowed a recorded dose's batch to be changed");
  const audited = (await pg.query(`SELECT count(*)::int AS n FROM "AuditEvent" WHERE "entityId" = ANY($1) AND action = 'IMMUNIZATION_DOSE_RECORDED'`, [[bcg.body.dose.id, given.body.dose.id]])).rows[0].n;
  assert(audited === 2, `Expected two dose audit events, found ${audited}`);
  steps.push("record BCG from the child health booklet and Penta 1 given here with its batch, once each, refusing doses before birth, expired batches and edits");

  // A wrong entry is marked entered in error, then the dose can be recorded again.
  const wrong = await dose(clinician.cookie, { givenHere: false, vaccineCode: "OPV", vaccineName: "Oral polio vaccine", doseNumber: 0, givenOn: isoDay(-49) });
  assert(wrong.response.status === 201, `Booklet OPV 0 could not be recorded: ${wrong.response.status}`);
  const marked = await requestWithCookie(`/api/immunizations/${wrong.body.dose.id}/entered-in-error`, clinician.cookie, json("POST", { reason: "Synthetic: booklet date misread" }));
  assert(marked.response.status === 200, `The wrong dose could not be marked entered in error: ${marked.response.status} ${JSON.stringify(marked.body)}`);
  const again = await requestWithCookie(`/api/immunizations/${wrong.body.dose.id}/entered-in-error`, clinician.cookie, json("POST", { reason: "Synthetic: second mark" }));
  assert(again.response.status === 409, `A dose was marked entered in error twice: ${again.response.status}`);
  steps.push("mark a wrong dose entered in error once, keeping it in storage but out of the schedule");

  // Growth for this visit; saving again updates the same measurement.
  const growth = body => requestWithCookie(`/api/visits/${visitId}/growth`, clinician.cookie, json("PUT", body));
  const impossible = await growth({ weightKg: 120 });
  assert(impossible.response.status === 400 || impossible.response.status === 422, `An impossible weight was accepted: ${impossible.response.status}`);
  const weighed = await growth({ weightKg: 4.6, lengthCm: 56 });
  const reweighed = await growth({ weightKg: 4.7, lengthCm: 56, muacCm: 11.5 });
  const growthRows = (await pg.query(`SELECT "weightKg" FROM "GrowthMeasurement" WHERE "visitId" = $1`, [visitId])).rows;
  assert(weighed.response.ok && reweighed.response.ok && growthRows.length === 1 && Number(growthRows[0].weightKg) === 4.7, `Growth was not kept once per visit: ${JSON.stringify(growthRows)}`);
  steps.push("record one growth measurement per child welfare visit, within plausible ranges");

  // Register.
  assert((await requestWithCookie("/api/cwc/register", reception.cookie)).response.status === 403, "Reception opened the child welfare register");
  const register = await requestWithCookie("/api/cwc/register?view=overdue", clinician.cookie);
  const row = register.body.children?.find(item => item.id === babyId);
  assert(register.response.ok && register.body.scheduleActive && row && row.dosesGiven === 2 && row.lastWeight?.kg === 4.7 && row.overdue.some(label => /Oral polio vaccine \(birth dose\)/.test(label))
    && row.nextDose && !/BCG|DPT-HepB-Hib \(pentavalent\) dose 1/.test(row.nextDose.label),
  `Child welfare register row is wrong: ${JSON.stringify(row)}`);
  const disclosed = (await pg.query(`SELECT count(*)::int AS n FROM "AuditEvent" WHERE action = 'SENSITIVE_DATA_ACCESSED' AND reason = 'CWC_REGISTER' AND "facilityId" = $1`, [facility.id])).rows[0].n;
  assert(disclosed >= 1, "Opening the child welfare register was not recorded as a disclosure");
  steps.push("list the child under 5 in the child welfare register with doses given, last weight, overdue doses and the next dose, recording the disclosure");
  return { visitId, babyId, scheduleId: active.id };
}
