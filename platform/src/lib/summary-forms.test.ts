import { describe, expect, it } from "vitest";
import { MOH717 } from "./forms/moh717";
import { applyRecount, cellId, computeValues, flattenForm, formProblems, initialPayload, monthDays, requireComplete, summaryPayloadHash, validatePayload, type EmrSnapshot } from "./summary-forms";
import { countMoh717Deliveries, countMoh717Visits, moh717ClinicGroup, summaryWorkbook, NOT_APPROVED_BANNER } from "./summary-reports-db";
import ExcelJS from "exceljs";

const snapshot = (cells: Record<string, number> = {}): EmrSnapshot => ({ countedAt: "2026-12-01T00:00:00.000Z", cells, hints: {} });
const id = cellId;
const header = { county: "Busia", subCounty: "Test", kmhflCode: "00000" };

/** Every manual cell set to `value`, EMR cells to the snapshot. */
function filled(value: number | "NS" | "NR", snap = snapshot()) {
  const payload = initialPayload(MOH717, snap, header);
  for (const cell of flattenForm(MOH717)) if (cell.def.kind === "manual") payload.cells[cell.id] = value;
  return payload;
}

describe("MOH 717 definition", () => {
  it("is structurally sound: unique rows, known columns and rules, totals over real cells, no loops", () => {
    expect(formProblems(MOH717)).toEqual([]);
  });

  it("keeps the printed codes and labels, including the form's repeated codes", () => {
    const rows = MOH717.sections.flatMap(section => section.tables.flatMap(table => table.rows));
    expect(rows.filter(row => row.code === "A.1.5").map(row => row.label)).toEqual(["Over 60 years", "TOTAL GENERAL OUTPATIENTS"]);
    expect(rows.filter(row => row.code === "A.3.8").map(row => row.label)).toEqual(["Physiotherapy Clinic", "TOTAL SPECIAL CLINICS"]);
    expect(rows.find(row => row.key === "B.2.5a")?.label).toBe("BBA (Born before arrival)");
    expect(rows.find(row => row.key === "G.1")?.label).toBe("Total Amount Collected (Ksh)");
    expect(MOH717.sections.flatMap(section => section.tables).find(table => table.key === "B1")?.columns).toHaveLength(15);
  });

  it("shades the cells the printed form shades", () => {
    const tractions = flattenForm(MOH717).filter(cell => cell.row.key === "B4.tractions");
    expect(tractions.filter(cell => cell.def.kind === "blocked").map(cell => cell.column.key)).toEqual(["u5rev", "o5rev"]);
  });
});

describe("totals", () => {
  it("add the parts, treat NS/NR as zero, and show NS or NR only when every part is", () => {
    const payload = filled(0);
    payload.cells[id("A.1.1", "new")] = 4;
    payload.cells[id("A.1.1", "reatt")] = 3;
    payload.cells[id("A.1.2", "new")] = 2;
    payload.cells[id("A.5.1", "new")] = "NS";
    payload.cells[id("A.5.1", "reatt")] = "NS";
    for (const row of ["A.5.2", "A.5.3"]) for (const column of ["new", "reatt"]) payload.cells[id(row, column)] = "NS";
    const values = computeValues(MOH717, payload);
    expect(values[id("A.1.1", "total")]).toBe(7);
    expect(values[id("A.1.5-total", "new")]).toBe(6);
    expect(values[id("A.1.5-total", "total")]).toBe(9);
    expect(values[id("A.5.4", "total")]).toBe("NS");
    expect(values[id("A.6", "total")]).toBe(9);
    payload.cells[id("A.5.1", "new")] = "NR";
    expect(computeValues(MOH717, payload)[id("A.5.4", "new")]).toBe("NR");
  });

  it("does not add the over-60 subset into the general outpatient total", () => {
    const payload = filled(0);
    payload.cells[id("A.1.5-over60", "new")] = 5;
    expect(computeValues(MOH717, payload)[id("A.1.5-total", "new")]).toBe(0);
  });

  it("uses the total of special clinics in A.6, and says so", () => {
    const payload = filled(0);
    payload.cells[id("A.3.7", "new")] = 1;
    payload.cells[id("A.3.1", "new")] = 10;
    expect(computeValues(MOH717, payload)[id("A.6", "new")]).toBe(11);
    expect(MOH717.sections[0].tables.find(table => table.key === "A5")?.note).toMatch(/A\.3\.7/);
  });
});

describe("validation", () => {
  it("refuses unknown, calculated and shaded cells", () => {
    const payload = filled(0);
    expect(() => validatePayload(MOH717, { ...payload, cells: { ...payload.cells, "X|new": 1 } }, snapshot())).toThrow(/Unknown cell/);
    expect(() => validatePayload(MOH717, { ...payload, cells: { ...payload.cells, [id("A.1.1", "total")]: 1 } }, snapshot())).toThrow(/calculated or shaded/);
    expect(() => validatePayload(MOH717, { ...payload, cells: { ...payload.cells, [id("B4.tractions", "u5rev")]: 1 } }, snapshot())).toThrow(/calculated or shaded/);
    expect(() => validatePayload(MOH717, { ...payload, cells: { ...payload.cells, [id("A.7", "number")]: -1 } }, snapshot())).toThrow();
    expect(() => validatePayload(MOH717, { ...payload, cells: { ...payload.cells, [id("A.7", "number")]: 1.5 } }, snapshot())).toThrow();
  });

  it("needs a reason to change a figure counted from the EMR, and none when it matches", () => {
    const snap = snapshot({ [id("A.4.2", "new")]: 6 });
    const payload = filled(0, snap);
    expect(validatePayload(MOH717, payload, snap).cells[id("A.4.2", "new")]).toBe(6);
    payload.cells[id("A.4.2", "new")] = 5;
    expect(() => validatePayload(MOH717, payload, snap)).toThrow(/say why you changed/);
    payload.overrides[id("A.4.2", "new")] = "One visit was a duplicate registration";
    expect(validatePayload(MOH717, payload, snap).overrides[id("A.4.2", "new")]).toMatch(/duplicate/);
    payload.cells[id("A.4.2", "new")] = 6;
    expect(() => validatePayload(MOH717, payload, snap)).toThrow(/remove the reason/);
    expect(() => validatePayload(MOH717, { ...filled(0, snap), overrides: { [id("A.7", "number")]: "not counted anyway" } }, snap)).toThrow(/not counted from the EMR/);
  });

  it("lets NS or NR stand in for a zero count without a reason", () => {
    const payload = filled("NS");
    payload.cells[id("B.2.1", "number")] = "NS";
    expect(() => validatePayload(MOH717, payload, snapshot())).not.toThrow();
  });

  it("requires every box before review: the form says leave no blanks", () => {
    const payload = filled(0);
    expect(() => requireComplete(MOH717, payload)).not.toThrow();
    payload.cells[id("E.2", "number")] = null;
    expect(() => requireComplete(MOH717, payload)).toThrow(/1 blank box left.*E\.2 Embalmment/);
  });
});

describe("recount", () => {
  it("updates untouched counts, keeps hand-changed figures with their reason, and drops a reason the new count makes moot", () => {
    const first = snapshot({ [id("A.4.2", "new")]: 3, [id("A.4.1", "new")]: 2 });
    const payload = initialPayload(MOH717, first, header);
    payload.cells[id("A.4.1", "new")] = 1;
    payload.overrides[id("A.4.1", "new")] = "Duplicate visit removed";
    const second = snapshot({ [id("A.4.2", "new")]: 4, [id("A.4.1", "new")]: 3 });
    const after = applyRecount(MOH717, payload, second);
    expect(after.cells[id("A.4.2", "new")]).toBe(4);
    expect(after.cells[id("A.4.1", "new")]).toBe(1);
    expect(after.overrides[id("A.4.1", "new")]).toBe("Duplicate visit removed");
    const third = applyRecount(MOH717, after, snapshot({ [id("A.4.1", "new")]: 1 }));
    expect(third.overrides).toEqual({});
  });

  it("keeps NS on a counted box while the count stays zero", () => {
    const payload = initialPayload(MOH717, snapshot(), header);
    payload.cells[id("B.2.1", "number")] = "NS";
    expect(applyRecount(MOH717, payload, snapshot()).cells[id("B.2.1", "number")]).toBe("NS");
    expect(applyRecount(MOH717, payload, snapshot({ [id("B.2.1", "number")]: 2 })).cells[id("B.2.1", "number")]).toBe(2);
  });
});

describe("MOH 717 counting rules", () => {
  const patient = (dateOfBirth: string, sexAtBirth: "MALE" | "FEMALE" | "UNKNOWN" = "FEMALE") => ({ dateOfBirth: new Date(dateOfBirth), estimatedAgeYears: null, sexAtBirth });
  const visit = (patientId: string, arrivedAt: string, clinicCode: string | null, who = patient("1990-01-01")) => ({ id: `${patientId}-${arrivedAt}`, patientId, arrivedAt: new Date(arrivedAt), clinicCode, patient: who });
  const from = new Date("2026-11-30T21:00:00.000Z");

  it("maps registry clinics to the form's service rows", () => {
    expect(moh717ClinicGroup(null)).toBe("opd");
    expect(moh717ClinicGroup("REFILL")).toBe("opd");
    expect(moh717ClinicGroup("EMERGENCY")).toBe("casualty");
    expect(moh717ClinicGroup("HTN")).toBe("special.medical");
    expect(moh717ClinicGroup("DIALYSIS")).toBe("special.renal");
    expect(moh717ClinicGroup("PNC")).toBe("mch.pnc");
    expect(moh717ClinicGroup("SOMETHING_NEW")).toBe("special.other");
  });

  it("counts new vs re-attendance per service in the calendar year, by sex and age from the date of birth", () => {
    const boy = patient("2023-06-01", "MALE");
    const elder = patient("1950-01-01", "MALE");
    const counts = countMoh717Visits([
      visit("p1", "2026-03-01T08:00:00Z", "OPD"), // earlier this year: makes December a re-attendance
      visit("p1", "2026-12-02T08:00:00Z", "OPD"),
      visit("p1", "2026-12-03T08:00:00Z", "ANC"), // first ANC visit this year: new
      visit("p2", "2026-12-04T08:00:00Z", null, boy),
      visit("p2", "2026-12-05T08:00:00Z", "OPD", boy),
      visit("p3", "2026-12-06T08:00:00Z", "OPD", elder),
      visit("p4", "2026-12-07T08:00:00Z", "OPD", patient("1990-01-01", "UNKNOWN")),
    ], from);
    expect(counts[id("A.1.2", "reatt")]).toBe(1);
    expect(counts[id("A.1.2", "new")]).toBeUndefined();
    expect(counts[id("A.4.2", "new")]).toBe(1);
    expect(counts[id("A.1.3", "new")]).toBe(1);
    expect(counts[id("A.1.3", "reatt")]).toBe(1);
    expect(counts[id("A.1.1", "new")]).toBe(1);
    expect(counts[id("A.1.5-over60", "new")]).toBe(1);
    expect(Object.values(counts).reduce((sum, value) => sum + value, 0)).toBe(6);
  });

  it("uses the age on the day of the visit", () => {
    const turnsFive = patient("2021-12-10", "FEMALE");
    const counts = countMoh717Visits([visit("p5", "2026-12-09T08:00:00Z", "OPD", turnsFive), visit("p5", "2026-12-11T08:00:00Z", "OPD", turnsFive)], from);
    expect(counts[id("A.1.4", "new")]).toBe(1);
    expect(counts[id("A.1.2", "reatt")]).toBe(1);
  });

  it("counts deliveries here by mode and sums births; BBA from births before arrival", () => {
    const counts = countMoh717Deliveries([
      { deliveryMode: "SPONTANEOUS_VAGINAL", deliveryPlace: "THIS_FACILITY", liveBirths: 2, stillbirths: 0 },
      { deliveryMode: "CAESAREAN", deliveryPlace: "THIS_FACILITY", liveBirths: 1, stillbirths: 0 },
      { deliveryMode: "ASSISTED_VAGINAL", deliveryPlace: "THIS_FACILITY", liveBirths: 0, stillbirths: 1 },
      { deliveryMode: "SPONTANEOUS_VAGINAL", deliveryPlace: "BEFORE_ARRIVAL", liveBirths: 1, stillbirths: 0 },
      { deliveryMode: "SPONTANEOUS_VAGINAL", deliveryPlace: "HOME", liveBirths: 1, stillbirths: 0 },
    ]);
    expect(counts).toEqual({
      [id("B.2.1", "number")]: 1, [id("B.2.2", "number")]: 1, [id("B.2.4", "number")]: 1,
      [id("B.2.5a", "number")]: 1, [id("B.2.7", "number")]: 3, [id("B.2.8", "number")]: 1,
    });
  });
});

describe("workbook", () => {
  it("lays the form out with values only and a do-not-submit banner until approved", async () => {
    const payload = filled(0);
    payload.cells[id("A.1.1", "new")] = 4;
    payload.cells[id("A.1.1", "reatt")] = 2;
    payload.cells[id("A.7", "number")] = "NR";
    const file = await summaryWorkbook({
      form: MOH717, facilityName: "Test Facility", month: "2026-12", revision: 1, status: "DRAFT", payload,
      preparedBy: "Preparer", preparedOn: "2026-12-31", reviewedBy: null, reviewedOn: null, reviewNote: null, generatedAt: "now", generatedBy: "Preparer",
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    const rows: unknown[][] = [];
    sheet.eachRow(row => { const values: unknown[] = []; for (let column = 1; column <= 17; column++) values.push(row.getCell(column).value); rows.push(values); });
    const text = rows.map(row => row.join("|")).join("\n");
    expect(text).toContain(NOT_APPROVED_BANNER);
    expect(text).toContain("County: Busia");
    const a11 = rows.find(row => row[0] === "A.1.1")!;
    expect(a11.slice(2, 5)).toEqual([4, 2, 6]);
    expect(rows.find(row => row[0] === "A.7")![2]).toBe("NR");
    sheet.eachRow(row => row.eachCell(cell => expect(cell.formula).toBeUndefined()));
  });
});

describe("helpers", () => {
  it("gives month bounds and a stable hash", () => {
    expect(monthDays("2026-12")).toEqual({ year: 2026, first: "2026-12-01", next: "2027-01-01", yearStart: "2026-01-01" });
    const payload = filled(0);
    expect(summaryPayloadHash("MOH717", MOH717.version, "2026-12", payload)).toBe(summaryPayloadHash("MOH717", MOH717.version, "2026-12", structuredClone(payload)));
    expect(summaryPayloadHash("MOH717", MOH717.version, "2026-12", payload)).not.toBe(summaryPayloadHash("MOH717", MOH717.version, "2026-11", payload));
    // PostgreSQL returns JSONB keys in its own order: the fingerprint must not depend on it.
    const reordered = { overrides: {}, cells: Object.fromEntries(Object.entries(payload.cells).reverse()), header: { kmhflCode: header.kmhflCode, subCounty: header.subCounty, county: header.county } };
    expect(summaryPayloadHash("MOH717", MOH717.version, "2026-12", reordered)).toBe(summaryPayloadHash("MOH717", MOH717.version, "2026-12", payload));
    const changed = structuredClone(payload);
    changed.cells[id("A.7", "number")] = 1;
    expect(summaryPayloadHash("MOH717", MOH717.version, "2026-12", changed)).not.toBe(summaryPayloadHash("MOH717", MOH717.version, "2026-12", payload));
  });
});
