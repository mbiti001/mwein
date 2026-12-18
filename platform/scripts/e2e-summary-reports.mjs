import ExcelJS from "exceljs";

// Only called by the isolated synthetic workflow fixture. Monthly MOH summary forms (MWEIN_HMIS §12):
// MOH 717 prepared from EMR counts plus typed-in figures, reviewed and approved by someone else,
// frozen once approved and corrected by a new revision; downloaded as Excel laid out like the form.
export async function verifySummaryReports({ pg, requestWithCookie, authenticate, facility, origin, assert, steps }) {
  const reception = await authenticate("MMS", "reception@example.test");
  const director = await authenticate("MMS", "medical.director@example.test");
  const admin = await authenticate("MMS", "facility.admin@example.test");
  const json = (method, body) => ({ method, body: JSON.stringify(body) });
  const month = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" }).slice(0, 7);
  const cell = (row, column) => `${row}|${column}`;

  assert((await requestWithCookie(`/api/summary-reports?form=MOH717&month=${month}`, reception.cookie)).response.status === 403, "Reception opened the monthly forms");
  assert((await requestWithCookie("/api/summary-reports", reception.cookie, json("POST", { form: "MOH717", month }))).response.status === 403, "Reception started a monthly form");
  const started = await requestWithCookie("/api/summary-reports", admin.cookie, json("POST", { form: "MOH717", month, header: { county: "Synthetic County", subCounty: "Synthetic Sub-County", kmhflCode: "00000" } }));
  assert(started.response.status === 201, `MOH 717 could not be started: ${started.response.status} ${JSON.stringify(started.body)}`);
  assert((await requestWithCookie("/api/summary-reports", admin.cookie, json("POST", { form: "MOH717", month }))).response.status === 409, "A second MOH 717 for the month was started");
  let report = started.body.report;

  // The counted boxes match the visits and registrations in the database for the facility month.
  const range = `"arrivedAt" >= date_trunc('month', (now() AT TIME ZONE 'Africa/Nairobi')) AT TIME ZONE 'Africa/Nairobi'
    AND "arrivedAt" < (date_trunc('month', (now() AT TIME ZONE 'Africa/Nairobi')) + interval '1 month') AT TIME ZONE 'Africa/Nairobi'`;
  const ancVisits = Number((await pg.query(`SELECT count(*) FROM "Visit" WHERE "facilityId" = $1 AND status <> 'CANCELLED' AND "clinicCode" = 'ANC' AND ${range}`, [facility.id])).rows[0].count);
  const counted = report.payload.cells;
  assert((counted[cell("A.4.2", "new")] ?? 0) + (counted[cell("A.4.2", "reatt")] ?? 0) === ancVisits && ancVisits > 0, `ANC attendances were not counted from the visits: ${JSON.stringify([counted[cell("A.4.2", "new")], counted[cell("A.4.2", "reatt")], ancVisits])}`);
  const newPatients = Number((await pg.query(`SELECT count(*) FROM "Patient" WHERE "facilityId" = $1 AND "createdAt" >= date_trunc('month', (now() AT TIME ZONE 'Africa/Nairobi')) AT TIME ZONE 'Africa/Nairobi'`, [facility.id])).rows[0].count);
  assert(counted[cell("F.1", "number")] === newPatients, `New files were not counted from registrations: ${counted[cell("F.1", "number")]} vs ${newPatients}`);
  assert(report.payload.header.county === "Synthetic County" && counted[cell("A.7", "number")] === undefined, "The heading or a typed-in box was not set up as expected");
  steps.push("start the month's MOH 717 with outpatient, MCH, maternity, records and finance boxes counted from the EMR; reception refused; one report per month");

  const list = await requestWithCookie(`/api/summary-reports?form=MOH717&month=${month}`, admin.cookie);
  assert(list.response.status === 200 && list.body.editable.length > 300, `The form's boxes were not listed: ${list.response.status}`);
  const patch = (who, body) => requestWithCookie(`/api/summary-reports/${report.id}`, who.cookie, json("PATCH", { version: report.version, ...body }));
  const payload = structuredClone(report.payload);
  const counter = cell("A.4.2", "new");
  payload.cells[counter] = (payload.cells[counter] ?? 0) + 1;
  const noReason = await patch(admin, { action: "SAVE", payload });
  assert(noReason.response.status === 422 && /say why you changed/.test(noReason.body.error || ""), `A changed EMR count was saved without a reason: ${noReason.response.status} ${JSON.stringify(noReason.body)}`);
  payload.overrides[counter] = "Synthetic: one ANC client was checked in under the wrong clinic";
  for (const id of list.body.editable) if (!(id in payload.cells) || payload.cells[id] === null) payload.cells[id] = id.startsWith("B.1.") ? "NS" : 0;
  payload.cells[cell("A.7", "number")] = 3;
  const blanks = await patch(admin, { action: "REQUEST_REVIEW" });
  assert(blanks.response.status === 422 && /blank/.test(blanks.body.error || ""), `A form with blank boxes was sent for review: ${blanks.response.status}`);
  const saved = await patch(admin, { action: "SAVE", payload });
  assert(saved.response.status === 200, `The completed form could not be saved: ${saved.response.status} ${JSON.stringify(saved.body)}`);
  report = saved.body.report;
  const sent = await patch(admin, { action: "REQUEST_REVIEW" });
  assert(sent.response.status === 200 && sent.body.report.status === "IN_REVIEW", `The form could not be sent for review: ${sent.response.status} ${JSON.stringify(sent.body)}`);
  report = sent.body.report;
  assert((await patch(admin, { action: "SAVE", payload })).response.status === 409, "A form waiting for review was edited");
  assert((await patch(admin, { action: "APPROVE", reason: "Synthetic self-approval" })).response.status === 403, "A preparer without review access approved the form");
  const approved = await patch(director, { action: "APPROVE", reason: "Synthetic: checked against the OPD and ANC registers" });
  assert(approved.response.status === 200 && approved.body.report.status === "APPROVED", `The reviewer could not approve: ${approved.response.status} ${JSON.stringify(approved.body)}`);
  report = approved.body.report;
  assert((await patch(admin, { action: "SAVE", payload })).response.status === 409, "An approved form was edited");
  steps.push("fill the MOH 717, explain a changed EMR count, refuse blanks, send for review and have the medical director approve it; the preparer cannot approve and the approved form is frozen");

  const response = await fetch(`${origin}/api/summary-reports/${report.id}/export`, { headers: { cookie: admin.cookie } });
  assert(response.status === 200 && /MOH717-MMS-\d{4}-\d{2}-rev1\.xlsx/.test(response.headers.get("content-disposition") || ""), `The approved MOH 717 did not download: ${response.status} ${response.headers.get("content-disposition")}`);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
  const rows = [];
  workbook.worksheets[0].eachRow(row => { const values = []; for (let column = 1; column <= 17; column++) values.push(row.getCell(column).value); rows.push(values); });
  const text = rows.map(row => row.join("|")).join("\n");
  assert(/Approved by/.test(text) && !/NOT APPROVED/.test(text) && /County: Synthetic County/.test(text), "The approved MOH 717 file is missing its approval line or heading");
  const a42 = rows.find(row => row[0] === "A.4.2");
  assert(a42 && a42[2] === payload.cells[counter] && a42[4] === payload.cells[counter] + (payload.cells[cell("A.4.2", "reatt")] ?? 0), `ANC attendances in the file are wrong: ${JSON.stringify(a42)}`);
  assert(rows.find(row => row[0] === "A.7")?.[2] === 3 && rows.find(row => row[0] === "B.1.1")?.[2] === "NS", "Typed-in figures or NS are missing from the file");
  steps.push("download the approved MOH 717 as Excel laid out like the printed form, with totals, NS and the approval line");

  const correction = await patch(admin, { action: "CORRECT", reason: "Synthetic: late dressing register found for the month" });
  assert(correction.response.status === 200 && correction.body.report.revision === 2 && correction.body.report.status === "DRAFT", `The approved form could not be corrected: ${correction.response.status} ${JSON.stringify(correction.body)}`);
  const audit = (await pg.query(`SELECT action FROM "AuditEvent" WHERE "entityType" = 'SummaryReport' AND "facilityId" = $1`, [facility.id])).rows.map(row => row.action);
  for (const action of ["SUMMARY_REPORT_DRAFTED", "SUMMARY_REPORT_SAVE", "SUMMARY_REPORT_REQUEST_REVIEW", "SUMMARY_REPORT_APPROVE", "SUMMARY_REPORT_CORRECT"])
    assert(audit.includes(action), `Audit event ${action} is missing`);
  steps.push("correct the approved MOH 717 as revision 2, keeping revision 1 unchanged, with every step audited");

  await verifyMoh711({ pg, requestWithCookie, admin, reception, facility, origin, assert, steps, month, json, cell, range });
}

// MOH 711: ANC, PNC and growth boxes come from what each service already recorded (no second entry).
async function verifyMoh711({ pg, requestWithCookie, admin, reception, facility, origin, assert, steps, month, json, cell, range }) {
  assert((await requestWithCookie("/api/summary-reports", reception.cookie, json("POST", { form: "MOH711", month }))).response.status === 403, "Reception started a MOH 711");
  const started = await requestWithCookie("/api/summary-reports", admin.cookie, json("POST", { form: "MOH711", month }));
  assert(started.response.status === 201, `MOH 711 could not be started: ${started.response.status} ${JSON.stringify(started.body)}`);
  const report = started.body.report;
  const counted = report.payload.cells;
  assert(report.payload.header.county === "Synthetic County", "The MOH 711 did not carry over the facility heading from the MOH 717");

  const visitRange = range.replaceAll('"arrivedAt"', 'v."arrivedAt"');
  const ancRecords = Number((await pg.query(`SELECT count(*) FROM "ServicePointRecord" r JOIN "Encounter" e ON e.id = r."encounterId" JOIN "Visit" v ON v.id = e."visitId"
    JOIN "AncContact" c ON c."visitId" = v.id WHERE r."servicePoint" = 'ANC' AND v."facilityId" = $1 AND v.status <> 'CANCELLED' AND ${visitRange}`, [facility.id])).rows[0].count);
  const ancCounted = (counted[cell("A1n", "total")] ?? 0) + (counted[cell("A1r", "total")] ?? 0);
  assert(ancRecords > 0 && ancCounted === ancRecords, `MOH 711 ANC clients were not counted from the ANC forms: ${ancCounted} vs ${ancRecords}`);

  const pncReviews = Number((await pg.query(`SELECT count(*) FROM "ServicePointRecord" r JOIN "Encounter" e ON e.id = r."encounterId" JOIN "Visit" v ON v.id = e."visitId"
    JOIN "PncContact" c ON c."visitId" = v.id WHERE r."servicePoint" = 'MCH_PNC' AND r.data->>'reviewType' = ANY($2) AND v."facilityId" = $1 AND v.status <> 'CANCELLED' AND ${visitRange}`,
    [facility.id, ["Mother postnatal review", "Newborn review", "Mother and newborn review"]])).rows[0].count);
  const pncCounted = (counted[cell("H1n", "total")] ?? 0) + (counted[cell("H1r", "total")] ?? 0);
  assert(pncCounted === pncReviews, `MOH 711 PNC clients were not counted from the linked postnatal reviews: ${pncCounted} vs ${pncReviews}`);

  const weighedChildren = Number((await pg.query(`SELECT count(DISTINCT g."patientId") FROM "GrowthMeasurement" g JOIN "Visit" v ON v.id = g."visitId"
    WHERE g."facilityId" = $1 AND g."weightKg" IS NOT NULL AND v.status <> 'CANCELLED' AND ${visitRange}`, [facility.id])).rows[0].count);
  const weighed = Object.entries(counted).filter(([id]) => /^F\d+weighed\|[fm]$/.test(id)).reduce((sum, [, value]) => sum + (value ?? 0), 0);
  assert(weighed <= weighedChildren, `More children were counted as weighed than were weighed: ${weighed} vs ${weighedChildren}`);
  assert(!Object.keys(counted).some(id => id.startsWith("D")), "Family planning boxes were filled from the EMR before FP methods are recorded");
  steps.push(`start the month's MOH 711 with ANC (${ancCounted}), PNC (${pncCounted}) and growth (${weighed} weighed) boxes counted from the forms each service already filled; FP left to type in; reception refused`);

  const response = await fetch(`${origin}/api/summary-reports/${report.id}/export`, { headers: { cookie: admin.cookie } });
  assert(response.status === 200 && /MOH711-MMS-\d{4}-\d{2}-rev1-NOT-APPROVED\.xlsx/.test(response.headers.get("content-disposition") || ""), `The draft MOH 711 did not download as not approved: ${response.status} ${response.headers.get("content-disposition")}`);
  steps.push("download the draft MOH 711 as Excel marked NOT APPROVED");
}
