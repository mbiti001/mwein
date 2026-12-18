import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { ageInYears, cellText, columnsSchemaFor, DRAFT_BANNER, exportQuerySchema, layoutRow, ordinal, REGISTER_KINDS, REGISTER_SOURCES, STANDARD_LAYOUTS } from "./register-exports";
import { registerWorkbook } from "./register-exports-db";

describe("register export layouts", () => {
  it("ships a valid standard draft for each register, using only recorded fields", () => {
    for (const kind of REGISTER_KINDS) {
      const parsed = columnsSchemaFor(kind).safeParse(STANDARD_LAYOUTS[kind].columns);
      expect(parsed.success, kind).toBe(true);
      expect(STANDARD_LAYOUTS[kind].sourceNote).toMatch(/could not be verified/);
    }
    expect(STANDARD_LAYOUTS.ANC_MOH405.columns.map(item => item.source)).toEqual(expect.arrayContaining(["hivTest", "syphilisTest", "haemoglobin", "iptpDose", "tetanusDose", "ifas", "llin"]));
  });
  it("refuses unknown fields, fields of the other register, duplicates, empty headings and empty layouts", () => {
    const anc = columnsSchemaFor("ANC_MOH405");
    expect(anc.safeParse([{ source: "notAField", heading: "X" }]).success).toBe(false);
    expect(anc.safeParse([{ source: "deliveryMode", heading: "Mode" }]).success).toBe(false);
    expect(anc.safeParse([{ source: "fullName", heading: "Name" }, { source: "fullName", heading: "Again" }]).success).toBe(false);
    expect(anc.safeParse([{ source: "fullName", heading: "  " }]).success).toBe(false);
    expect(anc.safeParse([]).success).toBe(false);
    expect(anc.safeParse([{ source: "fullName", heading: "Name", formula: "=1" }]).success).toBe(false);
    expect(columnsSchemaFor("PNC_REGISTER").safeParse([{ source: "deliveryMode", heading: "Mode" }]).success).toBe(true);
  });
  it("limits an export to a valid period of at most 366 days", () => {
    expect(exportQuerySchema.safeParse({ from: "2026-12-01", to: "2026-12-18" }).success).toBe(true);
    expect(exportQuerySchema.safeParse({ from: "2026-12-18", to: "2026-12-01" }).success).toBe(false);
    expect(exportQuerySchema.safeParse({ from: "2025-01-01", to: "2026-12-18" }).success).toBe(false);
    expect(exportQuerySchema.safeParse({ from: "2026-13-01", to: "2026-12-18" }).success).toBe(false);
  });
  it("computes age on the visit day, ordinals and plain cell values", () => {
    expect(ageInYears("2000-12-19", "2026-12-18")).toBe(25);
    expect(ageInYears("2000-12-18", "2026-12-18")).toBe(26);
    expect(ageInYears(null, "2026-12-18", 31)).toBe(31);
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"]);
    expect([cellText(""), cellText("  x "), cellText(4.5), cellText(Number.NaN), cellText({ a: 1 }), cellText(null)]).toEqual([null, "x", 4.5, null, null, null]);
    expect(layoutRow([{ source: "fullName", heading: "Name" }, { source: "hivTest", heading: "HIV" }], { fullName: "A", hivTest: undefined })).toEqual(["A", null]);
  });
  it("describes every source field", () => {
    for (const kind of REGISTER_KINDS) for (const [key, value] of Object.entries(REGISTER_SOURCES[kind])) expect(value.label.length, key).toBeGreaterThan(1);
  });
});

describe("register workbook", () => {
  const base = { kind: "ANC_MOH405" as const, facility: { name: "Synthetic clinic", code: "SYN" }, from: "2026-12-01", to: "2026-12-18", generatedAt: "18 Dec 2026", generatedBy: "Synthetic clinician", truncated: false };
  const columns = [{ source: "fullName", heading: "Full names" }, { source: "hivTest", heading: "HIV test" }, { source: "carePlan", heading: "Remarks" }];
  async function read(buffer: Buffer) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    return workbook.worksheets[0];
  }
  it("marks a draft layout as not for submission and writes values as text, never formulas", async () => {
    const buffer = await registerWorkbook({ ...base, layout: { verified: false, version: null, title: "t", columns, verifiedBy: null, verifiedAt: null, verificationNote: null }, rows: [{ values: { fullName: "Synthetic Mother", hivTest: "Negative", carePlan: "=HYPERLINK(\"x\")" } }] });
    const sheet = await read(buffer);
    expect(String(sheet.getCell("A2").value)).toBe(DRAFT_BANNER);
    expect(sheet.getRow(4).values).toEqual([undefined, "Full names", "HIV test", "Remarks"]);
    expect(sheet.getCell("A5").value).toBe("Synthetic Mother");
    expect(sheet.getCell("C5").value).toBe("=HYPERLINK(\"x\")");
    expect(sheet.getCell("C5").type).toBe(ExcelJS.ValueType.String);
  });
  it("names the verifier and version once the layout is verified", async () => {
    const buffer = await registerWorkbook({ ...base, layout: { verified: true, version: 2, title: "t", columns, verifiedBy: "Synthetic HRIO", verifiedAt: new Date("2026-12-10T08:00:00Z"), verificationNote: "Compared with MOH 405 in use" }, rows: [], truncated: true });
    const sheet = await read(buffer);
    expect(String(sheet.getCell("A2").value)).toContain("verified by Synthetic HRIO on 2026-12-10: Compared with MOH 405 in use");
    expect(String(sheet.getCell("A3").value)).toContain("Limited to the first 5000");
  });
});

describe("structured ANC fields feeding the register", async () => {
  const { careServiceProfile } = await import("./care-service-points");
  const { validateCareAssessment } = await import("./care-assessment-validation");
  const anc = careServiceProfile("ANC")!;
  it("accept only the listed options and a haemoglobin within range", () => {
    expect(validateCareAssessment(anc, { hivTest: "Negative", syphilisTest: "Non-reactive", iptpDose: "SP dose 2", tetanusDose: "Td/TT dose 1", ifas: "Given", llin: "Not given this visit", haemoglobin: "10.9" }).errors).toEqual([]);
    expect(validateCareAssessment(anc, { hivTest: "Probably fine" }).errors[0].message).toMatch(/HIV test this visit: choose one of the listed options/);
    expect(validateCareAssessment(anc, { llin: "yes" }).errors).toHaveLength(1);
    expect(validateCareAssessment(anc, { haemoglobin: "40" }).errors).toHaveLength(1);
    expect(validateCareAssessment(anc, { hivTest: "" }).errors).toEqual([]);
  });
});
