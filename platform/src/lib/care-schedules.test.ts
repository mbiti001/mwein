import { describe, expect, it } from "vitest";
import { activateSchema, immunizationStatus, itemsSchemaFor, nextAncContact, nextPncContact, STANDARD_DRAFTS } from "./care-schedules";

describe("standard drafts", () => {
  it("are valid for their own kind", () => {
    for (const [kind, draft] of Object.entries(STANDARD_DRAFTS)) {
      expect(() => itemsSchemaFor(kind as keyof typeof STANDARD_DRAFTS).parse(draft.items)).not.toThrow();
      expect(draft.sourceNote).toMatch(/before switching it on/);
    }
  });
  it("lays ANC out as eight contacts and keeps county-specific vaccines optional", () => {
    expect(STANDARD_DRAFTS.ANC.items).toHaveLength(8);
    const optional = STANDARD_DRAFTS.IMMUNIZATION.items.filter(item => item.optional).map(item => item.vaccineCode);
    expect(new Set(optional)).toEqual(new Set(["MALARIA", "YF"]));
  });
});

describe("schedule rows", () => {
  const anc = itemsSchemaFor("ANC");
  const imm = itemsSchemaFor("IMMUNIZATION");
  const base = { label: "Contact", dueDay: 84, windowStartDay: 0, windowEndDay: 90 };
  it("refuses a window that does not hold the due day", () => {
    expect(anc.safeParse([{ ...base, windowStartDay: 85 }]).success).toBe(false);
    expect(anc.safeParse([{ ...base, windowEndDay: 80 }]).success).toBe(false);
    expect(anc.safeParse([{ ...base, dueDay: 299, windowEndDay: 301 }]).success).toBe(false);
  });
  it("keeps vaccine details to the immunization schedule and requires them there", () => {
    expect(anc.safeParse([{ ...base, vaccineCode: "BCG" }]).success).toBe(false);
    expect(imm.safeParse([base]).success).toBe(false);
    const dose = { ...base, vaccineCode: "penta", vaccineName: "Pentavalent", doseNumber: 1 };
    expect(imm.parse([dose])[0].vaccineCode).toBe("PENTA");
    expect(imm.safeParse([dose, { ...dose, label: "Again" }]).success).toBe(false);
  });
  it("refuses an empty schedule, unknown fields and a short approval note", () => {
    expect(anc.safeParse([]).success).toBe(false);
    expect(anc.safeParse([{ ...base, extra: 1 }]).success).toBe(false);
    expect(activateSchema.safeParse({ approvalNote: "ok", confirm: true }).success).toBe(false);
    expect(activateSchema.safeParse({ approvalNote: "Checked against MOH 2022", confirm: false }).success).toBe(false);
  });
});

const contacts = [
  { label: "A", dueDay: 0, windowStartDay: 0, windowEndDay: 2 },
  { label: "B", dueDay: 7, windowStartDay: 7, windowEndDay: 14 },
  { label: "C", dueDay: 28, windowStartDay: 28, windowEndDay: 42 },
];

describe("next scheduled contact", () => {
  it("starts with the first contact and marks it overdue once its window has ended", () => {
    expect(nextPncContact("2026-12-01", null, "2026-12-02", contacts)).toMatchObject({ label: "A", dueDate: "2026-12-01", overdue: false });
    expect(nextPncContact("2026-12-01", null, "2026-12-04", contacts)).toMatchObject({ label: "A", overdue: true });
  });
  it("skips a missed contact once the next window has opened", () => {
    expect(nextPncContact("2026-12-01", null, "2026-12-08", contacts)).toMatchObject({ label: "B", dueDate: "2026-12-08", overdue: false });
  });
  it("counts a contact inside or after a window as covering it", () => {
    expect(nextPncContact("2026-12-01", "2026-12-02", "2026-12-03", contacts)).toMatchObject({ label: "B" });
    expect(nextPncContact("2026-12-01", "2026-12-10", "2026-12-10", contacts)).toMatchObject({ label: "C", windowEnd: "2027-01-12" });
    expect(nextPncContact("2026-12-01", "2026-12-30", "2027-01-02", contacts)).toBeNull();
  });
  it("dates ANC contacts from the EDD", () => {
    const items = [{ label: "20 weeks", dueDay: 140, windowStartDay: 91, windowEndDay: 146 }];
    // EDD 2027-03-08 → day 0 is 2026-06-01; 20 weeks is 2026-10-19.
    expect(nextAncContact("2027-03-08", null, "2026-09-01", items)).toMatchObject({ dueDate: "2026-10-19", windowStart: "2026-08-31" });
  });
});

describe("immunization status", () => {
  const items = STANDARD_DRAFTS.IMMUNIZATION.items;
  it("marks given, due, overdue, upcoming and optional doses for a child", () => {
    const rows = immunizationStatus("2026-10-01", "2026-11-14", [{ vaccineCode: "BCG", doseNumber: 1, givenOn: "2026-10-01" }], items);
    const find = (code: string, dose: number) => rows.find(row => row.vaccineCode === code && row.doseNumber === dose)!;
    expect(find("BCG", 1)).toMatchObject({ status: "GIVEN", givenOn: "2026-10-01" });
    expect(find("OPV", 0)).toMatchObject({ status: "OVERDUE" });
    expect(find("PENTA", 1)).toMatchObject({ status: "DUE", dueDate: "2026-11-12" });
    expect(find("PENTA", 2)).toMatchObject({ status: "UPCOMING" });
    expect(find("YF", 1)).toMatchObject({ status: "OPTIONAL" });
    expect(rows.map(row => row.dueDate)).toEqual([...rows.map(row => row.dueDate)].sort());
  });
});
