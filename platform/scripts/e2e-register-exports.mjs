import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";

// Only called by the isolated synthetic workflow fixture. Register exports (MWEIN_HMIS §12): the
// MOH 405 ANC register and the postnatal register as Excel, in a draft layout until a reviewer
// verifies it against the printed register; patient-level, so limited and disclosed.
export async function verifyRegisterExports({ pg, requestWithCookie, authenticate, facility, origin, assert, steps }) {
  const reception = await authenticate("MMS", "reception@example.test");
  const clinician = await authenticate("MMS", "clinician@example.test");
  const director = await authenticate("MMS", "medical.director@example.test");
  const admin = await authenticate("MMS", "facility.admin@example.test");
  const isoDay = offset => { const day = new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" })}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + offset); return day.toISOString().slice(0, 10); };
  const json = (method, body) => ({ method, body: JSON.stringify(body) });
  const today = isoDay(0);

  // An ANC contact recorded with the structured tests and prevention given.
  const motherId = randomUUID();
  const name = `Synthetic Export Mother ${motherId.slice(0, 6)}`;
  await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","dateOfBirth","updatedAt") VALUES ($1,$2,$3,$4,lower($4),'FEMALE','1998-03-01',now())`,
    [motherId, facility.id, `E2E-REG-${motherId.slice(0, 8)}`, name]);
  const visit = await requestWithCookie("/api/visits", reception.cookie, json("POST", { idempotencyKey: randomUUID(), patientId: motherId, clinic: "ANC", priority: "ROUTINE", visitType: "WALK_IN",
    ancEvidence: { result: "POSITIVE", method: "FACILITY_LAB", testedAt: today, evidenceReference: "UPT-E2E-REG", consentConfirmed: true } }));
  assert(visit.response.status === 201, `ANC check-in failed: ${visit.response.status} ${JSON.stringify(visit.body)}`);
  const ancData = { gravida: "2", para: "1", abortions: "0", livingChildren: "1", lmp: isoDay(-140), edd: "1900-01-01", gestationWeeks: "1", dangerSigns: "Reviewed — none reported",
    hivTest: "Negative", syphilisTest: "Non-reactive", haemoglobin: "11.6", iptpDose: "SP dose 1", tetanusDose: "Td/TT dose 2", ifas: "Given", llin: "Given",
    birthPreparedness: "Synthetic birth plan", carePlan: "Synthetic care plan" };
  const save = data => requestWithCookie("/api/service-points", clinician.cookie, json("POST", {
    action: "SAVE_ASSESSMENT", expectedRevision: null, visitId: visit.body.visit.id, servicePoint: "ANC", templateVersion: "KE-ANC-2026.5", riskLevel: "ROUTINE", followUpAt: isoDay(28), data }));
  const refusedOption = await save({ ...ancData, hivTest: "Probably fine" });
  assert(refusedOption.response.status === 422 && /choose one of the listed options/.test(refusedOption.body.error || ""), `An HIV result outside the listed options was accepted: ${refusedOption.response.status} ${JSON.stringify(refusedOption.body)}`);
  const saved = await save(ancData);
  assert(saved.response.status === 200, `ANC assessment with structured fields failed: ${saved.response.status} ${JSON.stringify(saved.body)}`);
  const stored = (await pg.query(`SELECT r.data FROM "ServicePointRecord" r JOIN "Encounter" e ON e.id = r."encounterId" WHERE e."visitId" = $1`, [visit.body.visit.id])).rows[0]?.data;
  assert(stored?.hivTest === "Negative" && stored?.iptpDose === "SP dose 1" && Number(stored?.haemoglobin) === 11.6, `Structured ANC fields were not kept: ${JSON.stringify(stored)}`);
  steps.push("record HIV and syphilis tests, haemoglobin, IPTp-SP, Td/TT, IFAS and bed nets as structured ANC fields, refusing values outside the listed options");

  // Download: patient-level, so clinical record access is needed as well as clinical reports.
  const download = async (cookie, kind, from = today, to = today) => {
    const response = await fetch(`${origin}/api/reports/registers/${kind}?from=${from}&to=${to}`, { headers: { cookie } });
    const buffer = Buffer.from(await response.arrayBuffer());
    return { response, buffer };
  };
  const sheetOf = async buffer => { const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer); return workbook.worksheets[0]; };
  const rowsOf = sheet => {
    const headings = sheet.getRow(4).values.slice(1).map(String);
    const rows = [];
    for (let number = 5; number <= sheet.rowCount; number++) rows.push(Object.fromEntries(headings.map((heading, index) => [heading, sheet.getRow(number).getCell(index + 1).value])));
    return { headings, rows };
  };
  assert((await download(reception.cookie, "ANC_MOH405")).response.status === 403, "Reception downloaded the ANC register");
  assert((await download(admin.cookie, "ANC_MOH405")).response.status === 403, "A facility administrator without clinical record access downloaded the ANC register");
  assert((await download(director.cookie, "ANC_MOH405", isoDay(-400), today)).response.status === 422, "An export longer than a year was accepted");
  const draftExport = await download(director.cookie, "ANC_MOH405");
  assert(draftExport.response.status === 200 && draftExport.response.headers.get("x-register-layout") === "draft" && /DRAFT-LAYOUT\.xlsx/.test(draftExport.response.headers.get("content-disposition") || ""),
    `The ANC register did not export in the draft layout: ${draftExport.response.status} ${draftExport.response.headers.get("content-disposition")}`);
  const draftSheet = await sheetOf(draftExport.buffer);
  assert(/DRAFT LAYOUT – NOT FOR SUBMISSION/.test(String(draftSheet.getCell("A2").value)), "The draft export was not marked not for submission");
  const draftRows = rowsOf(draftSheet);
  const mother = draftRows.rows.find(row => row["Full names"] === name);
  assert(mother && mother["HIV test"] === "Negative" && mother["Syphilis test"] === "Non-reactive" && mother["IPTp-SP"] === "SP dose 1" && mother["No. of ANC visit"] === "1st" && mother["Age (years)"] >= 27 && mother["Next visit"] === isoDay(28),
    `The ANC register row is wrong: ${JSON.stringify(mother)}`);
  const disclosed = (await pg.query(`SELECT count(*)::int AS n FROM "AuditEvent" WHERE action = 'SENSITIVE_DATA_ACCESSED' AND reason = 'ANC_REGISTER_EXPORT' AND "facilityId" = $1`, [facility.id])).rows[0].n;
  assert(disclosed >= 1, "The ANC register export was not recorded as a disclosure");
  steps.push("export the MOH 405 ANC register as Excel in the draft layout, marked not for submission, only for staff with clinical reports and clinical record access, recording the disclosure");

  // Layout: prepared by the facility administrator, verified by the medical director.
  const draft = await requestWithCookie("/api/register-layouts", admin.cookie, json("POST", { kind: "ANC_MOH405" }));
  assert(draft.response.status === 201, `The ANC layout draft could not be started: ${draft.response.status} ${JSON.stringify(draft.body)}`);
  const layouts = await requestWithCookie("/api/register-layouts?kind=ANC_MOH405", admin.cookie);
  const stored405 = layouts.body.layouts.find(item => item.id === draft.body.layout.id);
  const columns = stored405.columns.map(item => item.source === "patientNumber" ? { ...item, heading: "ANC No." } : item);
  const badEdit = await requestWithCookie(`/api/register-layouts/${stored405.id}`, admin.cookie, json("PUT", { title: stored405.title, columns: [...columns, { source: "deliveryMode", heading: "Mode" }] }));
  assert(badEdit.response.status === 422, `A postnatal field was accepted in the ANC layout: ${badEdit.response.status}`);
  const edited = await requestWithCookie(`/api/register-layouts/${stored405.id}`, admin.cookie, json("PUT", { title: stored405.title, columns }));
  assert(edited.response.status === 200, `The ANC layout could not be edited: ${edited.response.status} ${JSON.stringify(edited.body)}`);
  const verifyBody = { verificationNote: "Synthetic: compared with the printed MOH 405 in use at ANC", confirm: true };
  assert((await requestWithCookie(`/api/register-layouts/${stored405.id}/verify`, admin.cookie, json("POST", verifyBody))).response.status === 403, "A preparer verified their own layout without review permission");
  const verified = await requestWithCookie(`/api/register-layouts/${stored405.id}/verify`, director.cookie, json("POST", verifyBody));
  assert(verified.response.status === 200, `The ANC layout could not be verified: ${verified.response.status} ${JSON.stringify(verified.body)}`);
  assert((await requestWithCookie(`/api/register-layouts/${stored405.id}`, admin.cookie, json("PUT", { title: stored405.title, columns }))).response.status === 409, "A verified layout was edited");
  const verifiedExport = await download(director.cookie, "ANC_MOH405");
  const verifiedSheet = await sheetOf(verifiedExport.buffer);
  const verifiedRows = rowsOf(verifiedSheet);
  assert(verifiedExport.response.headers.get("x-register-layout") === "verified-v1" && /verified by/.test(String(verifiedSheet.getCell("A2").value)) && verifiedRows.headings.includes("ANC No.")
    && verifiedRows.rows.some(row => row["Full names"] === name && row["ANC No."] === `E2E-REG-${motherId.slice(0, 8)}`), `The verified layout was not used: ${JSON.stringify(verifiedRows.headings)}`);
  const audit = (await pg.query(`SELECT action FROM "AuditEvent" WHERE "entityId" = $1 ORDER BY "occurredAt"`, [stored405.id])).rows.map(row => row.action);
  assert(["REGISTER_LAYOUT_DRAFTED", "REGISTER_LAYOUT_DRAFT_UPDATED", "REGISTER_LAYOUT_VERIFIED"].every(action => audit.includes(action)), `Layout changes were not audited: ${JSON.stringify(audit)}`);
  steps.push("prepare the ANC register layout, refuse fields of another register, verify it only with review permission and a note, freeze it, and export without the draft mark");

  // Postnatal register: a mother whose delivery 4 days ago is recorded here, and her linked baby.
  const newPatient = async (label, sex, dateOfBirth) => {
    const id = randomUUID();
    await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","dateOfBirth","updatedAt") VALUES ($1,$2,$3,$4,lower($4),$5,$6,now())`,
      [id, facility.id, `E2E-REGP-${id.slice(0, 8)}`, `Synthetic Export ${label} ${id.slice(0, 6)}`, sex, dateOfBirth]);
    return id;
  };
  const checkIn = async patientId => {
    const result = await requestWithCookie("/api/visits", reception.cookie, json("POST", { idempotencyKey: randomUUID(), patientId, clinic: "MCH / PNC", priority: "ROUTINE", visitType: "WALK_IN" }));
    assert(result.response.status === 201, `Postnatal check-in failed: ${result.response.status} ${JSON.stringify(result.body)}`);
    return result.body.visit.id;
  };
  const review = (visitId, reviewType) => requestWithCookie("/api/service-points", clinician.cookie, json("POST", {
    action: "SAVE_ASSESSMENT", expectedRevision: null, visitId, servicePoint: "MCH_PNC", templateVersion: "KE-MCH-PNC-2026.1", riskLevel: "ROUTINE",
    data: { reviewType, deliveryDate: isoDay(-4), maternalWellbeing: "Normal / stable", feeding: "Synthetic breastfeeding well", carePlan: "Synthetic postnatal plan" } }));
  const pncMother = await newPatient("PNC Mother", "FEMALE", "1996-05-10");
  const motherVisit = await checkIn(pncMother);
  const delivery = await requestWithCookie("/api/pnc/deliveries", clinician.cookie, json("POST", { visitId: motherVisit, deliveryDate: isoDay(-4), delivery: { mode: "CAESAREAN", place: "OTHER_HEALTH_FACILITY", liveBirths: 1, stillbirths: 0 } }));
  assert(delivery.response.status === 201, `The delivery could not be recorded: ${delivery.response.status} ${JSON.stringify(delivery.body)}`);
  assert((await review(motherVisit, "Mother postnatal review")).response.status === 200, "The mother's postnatal review could not be saved");
  const pncBaby = await newPatient("PNC Baby", "MALE", isoDay(-4));
  const linked = await requestWithCookie(`/api/anc/episodes/${delivery.body.episodeId}/newborns`, clinician.cookie, json("POST", { newbornPatientId: pncBaby }));
  assert(linked.response.status === 201, `The baby could not be linked: ${linked.response.status} ${JSON.stringify(linked.body)}`);
  const babyVisit = await checkIn(pncBaby);
  assert((await review(babyVisit, "Newborn review")).response.status === 200, "The newborn review could not be saved");
  const pnc = await download(director.cookie, "PNC_REGISTER");
  const pncRows = rowsOf(await sheetOf(pnc.buffer));
  const babyRow = pncRows.rows.find(row => String(row["Full names"]).includes(pncBaby.slice(0, 6)));
  const motherRow = pncRows.rows.find(row => String(row["Full names"]).includes(pncMother.slice(0, 6)));
  assert(pnc.response.status === 200 && pnc.response.headers.get("x-register-layout") === "draft" && babyRow && motherRow
    && babyRow["Mother / baby"] === "Baby" && String(babyRow["Mother (for baby)"]).includes(pncMother.slice(0, 6)) && babyRow["Days after delivery"] === 4 && babyRow["No. of PNC visit"] === "1st"
    && motherRow["Mother / baby"] === "Mother" && motherRow["Place of delivery"] === "Another health facility" && motherRow["Mode of delivery"] === "Caesarean section" && motherRow["Mother's condition"] === "Normal / stable",
  `The postnatal register export is wrong: ${pnc.response.status} ${JSON.stringify({ babyRow, motherRow })}`);
  steps.push("export the postnatal register as Excel with mother and baby rows, delivery details and visit numbers, in the draft layout until verified");

  for (const visitId of [visit.body.visit.id, motherVisit, babyVisit]) {
    const cancelled = await requestWithCookie(`/api/visits/${visitId}/cancel`, reception.cookie, json("POST", { reasonCode: "PATIENT_LEFT_BEFORE_CARE", details: "Synthetic register export check closed." }));
    assert(cancelled.response.ok, `Register export check visit could not be cancelled: ${cancelled.response.status} ${JSON.stringify(cancelled.body)}`);
  }
}
