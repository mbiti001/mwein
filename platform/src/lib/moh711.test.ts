import { describe, expect, it } from "vitest";
import { MOH711 } from "./forms/moh711";
import { SUMMARY_FORMS } from "./forms";
import { ageInMonths, countAnc, countCwcNew, countDeliveries, countGrowth, countPnc } from "./moh711-counts";
import { cellId, computeValues, flattenForm, formProblems, initialPayload } from "./summary-forms";

const id = cellId;
const emrCells = new Set(flattenForm(MOH711).filter(cell => cell.def.kind === "emr").map(cell => cell.id));
const onlyFormCells = (counts: Record<string, number>) => Object.keys(counts).forEach(key => expect(emrCells.has(key), key).toBe(true));

describe("MOH 711 definition", () => {
  it("is structurally sound and available", () => {
    expect(formProblems(MOH711)).toEqual([]);
    expect(SUMMARY_FORMS.MOH711).toBe(MOH711);
  });

  it("keeps the printed sections and rows", () => {
    expect(MOH711.sections.map(section => section.key)).toEqual(["A", "B", "C", "D", "E", "F", "G", "H", "I"]);
    const rows = MOH711.sections.flatMap(section => section.tables.flatMap(table => table.rows));
    expect(rows.find(row => row.key === "A7")?.label).toBe("No. of clients with pregnancy at 1st ANC contact at 12 or Less weeks");
    expect(rows.find(row => row.key === "B38")?.label).toBe("No. of Referrals from Community Unit");
    expect(rows.find(row => row.key === "H6c")?.label).toMatch(/Babies received Postpartum Care – After 6 weeks/);
    expect(rows.filter(row => row.key.startsWith("D")).length).toBe(26);
    expect(MOH711.checkWording?.length).toBeGreaterThan(0);
  });

  it("keeps family planning and growth classes typed in, as the owner decided", () => {
    const cells = flattenForm(MOH711);
    expect(cells.filter(cell => cell.section === "D" && cell.def.kind === "emr")).toEqual([]);
    expect(cells.filter(cell => /^F\dunder|^F\dstunted|^F\dnormal/.test(cell.row.key) && cell.def.kind === "emr")).toEqual([]);
  });

  it("adds totals: deliveries, maternal complications and F + M", () => {
    const payload = initialPayload(MOH711, { countedAt: "", cells: { [id("B1", "total")]: 3, [id("B2", "total")]: 1 }, hints: {} }, { county: "", subCounty: "", kmhflCode: "" });
    payload.cells[id("B3", "total")] = 0;
    payload.cells[id("B28", "alive")] = 2;
    payload.cells[id("B28", "dead")] = 1;
    payload.cells[id("F9", "f")] = 4;
    payload.cells[id("F9", "m")] = 5;
    const values = computeValues(MOH711, payload);
    expect(values[id("Btotal", "total")]).toBe(4);
    expect(values[id("B28", "total")]).toBe(3);
    expect(values[id("F9", "total")]).toBe(9);
  });
});

describe("MOH 711 counting rules", () => {
  it("counts ANC contacts from what the ANC form recorded", () => {
    const counts = countAnc([
      { contactNumber: 1, ageYears: 17, data: { gestationWeeks: "11", iptpDose: "SP dose 1", haemoglobin: "10.2", syphilisTest: "Reactive", llin: "Given", ifas: "Given" } },
      { contactNumber: 1, ageYears: 22, data: { gestationWeeks: 16, syphilisTest: "Non-reactive", iptpDose: "Not given this visit" } },
      { contactNumber: 4, ageYears: 30, data: { iptpDose: "SP dose 3", haemoglobin: "11", syphilisTest: "Not tested this visit", ifas: "Not given this visit" } },
      { contactNumber: 8, ageYears: 30, data: { iptpDose: "SP dose 2" } },
      { contactNumber: null, ageYears: 12, data: { gestationWeeks: 8 } },
    ]);
    onlyFormCells(counts);
    expect(counts).toEqual({
      [id("A1n", "total")]: 2, [id("A1r", "total")]: 2, [id("A3", "total")]: 1, [id("A4", "total")]: 1, [id("A5", "total")]: 1,
      [id("A6", "total")]: 1, [id("A7", "total")]: 1, [id("A8", "total")]: 1, [id("A9", "total")]: 1, [id("A11", "total")]: 1,
      [id("A12", "total")]: 2, [id("A13", "total")]: 1, [id("A16", "total")]: 1, [id("A17", "total")]: 1, [id("A20", "total")]: 1,
    });
  });

  it("counts deliveries here by mode and live births", () => {
    const counts = countDeliveries([
      { deliveryMode: "SPONTANEOUS_VAGINAL", deliveryPlace: "THIS_FACILITY", liveBirths: 2 },
      { deliveryMode: "CAESAREAN", deliveryPlace: "THIS_FACILITY", liveBirths: 1 },
      { deliveryMode: "SPONTANEOUS_VAGINAL", deliveryPlace: "HOME", liveBirths: 1 },
    ]);
    onlyFormCells(counts);
    expect(counts).toEqual({ [id("B1", "total")]: 1, [id("B2", "total")]: 1, [id("B4", "total")]: 0, [id("B6", "total")]: 3 });
  });

  it("splits postnatal reviews into new and revisit, and mothers and babies by days after delivery", () => {
    const counts = countPnc([
      { isBaby: false, position: 1, days: 1 },
      { isBaby: true, position: 1, days: 2 },
      { isBaby: false, position: 2, days: 3 },
      { isBaby: true, position: 2, days: 42 },
      { isBaby: false, position: 3, days: 43 },
      { isBaby: false, position: 1, days: null },
    ]);
    onlyFormCells(counts);
    expect(counts).toEqual({
      [id("H1n", "total")]: 3, [id("H1r", "total")]: 3,
      [id("H5a", "total")]: 1, [id("H6a", "total")]: 1, [id("H5b", "total")]: 1, [id("H6b", "total")]: 1, [id("H5c", "total")]: 1,
    });
  });

  it("counts each child once per measure, by age in months from the date of birth, with MUAC colours", () => {
    expect(ageInMonths("2026-06-15", "2026-12-14")).toBe(5);
    expect(ageInMonths("2026-06-15", "2026-12-15")).toBe(6);
    const counts = countGrowth([
      { patientId: "a", measuredOn: "2026-12-02", dateOfBirth: "2026-09-01", sex: "f", weightKg: 5, lengthCm: 58, muacCm: null },
      { patientId: "a", measuredOn: "2026-12-20", dateOfBirth: "2026-09-01", sex: "f", weightKg: 5.4, lengthCm: null, muacCm: null },
      { patientId: "b", measuredOn: "2026-12-05", dateOfBirth: "2025-06-01", sex: "m", weightKg: 9, lengthCm: 75, muacCm: 11.4 },
      { patientId: "c", measuredOn: "2026-12-05", dateOfBirth: "2023-01-01", sex: "m", weightKg: 13, lengthCm: null, muacCm: 12.0 },
      { patientId: "d", measuredOn: "2026-12-05", dateOfBirth: "2023-01-01", sex: "f", weightKg: null, lengthCm: null, muacCm: 12.5 },
      { patientId: "e", measuredOn: "2026-12-05", dateOfBirth: null, sex: "f", weightKg: 10, lengthCm: null, muacCm: null },
      { patientId: "f", measuredOn: "2026-12-05", dateOfBirth: "2019-01-01", sex: "f", weightKg: 20, lengthCm: null, muacCm: 15 },
    ]);
    onlyFormCells(counts);
    expect(counts).toEqual({
      [id("F1weighed", "f")]: 1, [id("F2weighed", "m")]: 1, [id("F3weighed", "m")]: 1,
      [id("F5measured", "f")]: 1, [id("F6measured", "m")]: 1,
      [id("F4red", "m")]: 1, [id("F4yellow", "m")]: 1, [id("F4green", "f")]: 1,
    });
  });

  it("counts children under 5 whose first ever CWC visit was in the month", () => {
    const counts = countCwcNew([
      { dateOfBirth: "2026-10-01", ageYears: null, sex: "f", firstVisitDay: "2026-12-03" },
      { dateOfBirth: "2021-11-01", ageYears: null, sex: "m", firstVisitDay: "2026-12-03" },
      { dateOfBirth: null, ageYears: 2, sex: "m", firstVisitDay: "2026-12-10" },
      { dateOfBirth: "2026-01-01", ageYears: null, sex: "m", firstVisitDay: "2026-11-30" },
    ], "2026-12-01", "2027-01-01");
    onlyFormCells(counts);
    expect(counts).toEqual({ [id("F8new", "f")]: 1, [id("F8new", "m")]: 1 });
  });
});
