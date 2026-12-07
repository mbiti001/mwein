import { describe, expect, it } from "vitest";
import { closeEpisodeSchema, gestationOn, inRegisterView, registerFlags, registrationFromAssessment, type RegisterContact } from "./anc-episodes";

const contact = (date: string, riskLevel: string | null, followUpAt: string | null): RegisterContact => ({ visitId: date, visitNumber: date, date, riskLevel, followUpAt });

describe("pregnancy registration from the ANC assessment", () => {
  it("takes dates and obstetric figures from the saved assessment", () => {
    expect(registrationFromAssessment({ gravida: "3", para: "2", lmp: "2026-06-01", edd: "2027-03-08", datingMethod: "LNMP" }))
      .toEqual({ registration: { gravida: 3, para: 2, lastMenstrualPeriod: "2026-06-01", estimatedDeliveryDate: "2027-03-08", datingMethod: "LNMP" } });
  });
  it("registers without an LNMP when the EDD came from another method", () => {
    expect(registrationFromAssessment({ gravida: "1", para: "0", edd: "2027-03-08" })).toMatchObject({ registration: { lastMenstrualPeriod: null, datingMethod: null } });
  });
  it.each([
    [{ gravida: "1", para: "0" }, /estimated delivery date/],
    [{ gravida: "1", para: "0", edd: "2027-02-30" }, /estimated delivery date/],
    [{ gravida: "", para: "0", edd: "2027-03-08" }, /gravida and parity/],
    [{ gravida: "2", para: "2", edd: "2027-03-08" }, /lower than gravida/],
    [{ gravida: "1.5", para: "0", edd: "2027-03-08" }, /gravida and parity/],
  ])("refuses an incomplete registration %j", (data, message) => {
    const result = registrationFromAssessment(data);
    expect("error" in result && result.error).toMatch(message);
  });
});

describe("gestation from the EDD", () => {
  it("counts back 280 days from the EDD", () => {
    expect(gestationOn("2027-03-08", "2026-06-01")).toEqual({ weeks: 0, days: 0 });
    expect(gestationOn("2027-03-08", "2026-12-06")).toEqual({ weeks: 26, days: 6 });
    expect(gestationOn("2027-03-08", "2027-03-15")).toEqual({ weeks: 41, days: 0 });
  });
  it("gives nothing before the pregnancy began", () => {
    expect(gestationOn("2027-03-08", "2026-05-01")).toBeNull();
  });
});

describe("register flags use only what clinicians recorded", () => {
  const today = "2026-12-06";
  it("reads risk from the latest assessed contact, so a clinician can lower it", () => {
    expect(registerFlags("2027-03-08", [contact("2026-10-01", "HIGH", null), contact("2026-11-01", "ROUTINE", "2026-12-20")], today))
      .toEqual({ highRisk: false, overdue: false, pastEdd: false, noFollowUp: false });
    expect(registerFlags("2027-03-08", [contact("2026-10-01", "ROUTINE", null), contact("2026-11-01", "EMERGENCY", "2026-12-20")], today).highRisk).toBe(true);
    expect(registerFlags("2027-03-08", [contact("2026-10-01", "HIGH", null), contact("2026-12-01", null, null)], today).highRisk).toBe(true);
  });
  it("marks a passed follow-up date as missed and a passed EDD as outcome needed", () => {
    expect(registerFlags("2026-12-01", [contact("2026-11-01", "ROUTINE", "2026-12-05")], today)).toEqual({ highRisk: false, overdue: true, pastEdd: true, noFollowUp: false });
    expect(registerFlags("2027-03-08", [contact("2026-11-01", "ROUTINE", "2026-12-06")], today).overdue).toBe(false);
    expect(registerFlags("2027-03-08", [contact("2026-11-01", "ROUTINE", null)], today).noFollowUp).toBe(true);
  });
  it("filters register views by flag", () => {
    const flags = { highRisk: true, overdue: false, pastEdd: false, noFollowUp: false };
    expect(inRegisterView("active", flags)).toBe(true);
    expect(inRegisterView("high-risk", flags)).toBe(true);
    expect(inRegisterView("overdue", flags)).toBe(false);
    expect(inRegisterView("past-edd", flags)).toBe(false);
  });
});

describe("closing a pregnancy", () => {
  it("needs a date for dated outcomes and an explanation for others", () => {
    expect(closeEpisodeSchema.safeParse({ outcome: "DELIVERED", outcomeDate: "2026-12-01", delivery: { mode: "SPONTANEOUS_VAGINAL", place: "THIS_FACILITY", liveBirths: 1, stillbirths: 0 } }).success).toBe(true);
    expect(closeEpisodeSchema.safeParse({ outcome: "DELIVERED", delivery: { mode: "SPONTANEOUS_VAGINAL", place: "THIS_FACILITY", liveBirths: 1, stillbirths: 0 } }).success).toBe(false);
    expect(closeEpisodeSchema.safeParse({ outcome: "PREGNANCY_LOSS" }).success).toBe(false);
    expect(closeEpisodeSchema.safeParse({ outcome: "LOST_TO_FOLLOW_UP", note: "short" }).success).toBe(false);
    expect(closeEpisodeSchema.safeParse({ outcome: "LOST_TO_FOLLOW_UP", note: "Three calls, no answer" }).success).toBe(true);
    expect(closeEpisodeSchema.safeParse({ outcome: "ENTERED_IN_ERROR" }).success).toBe(false);
    expect(closeEpisodeSchema.safeParse({ outcome: "DELIVERED", outcomeDate: "2026-12-01", delivery: { mode: "SPONTANEOUS_VAGINAL", place: "THIS_FACILITY", liveBirths: 1, stillbirths: 0 }, extra: 1 }).success).toBe(false);
    expect(closeEpisodeSchema.safeParse({ outcome: "MISCARRIAGE", outcomeDate: "2026-12-01" }).success).toBe(false);
  });
});

describe("delivery details", () => {
  const delivered = (delivery: unknown) => closeEpisodeSchema.safeParse({ outcome: "DELIVERED", outcomeDate: "2026-12-01", delivery });
  it("are required for a delivery and refused for other outcomes", () => {
    expect(closeEpisodeSchema.safeParse({ outcome: "DELIVERED", outcomeDate: "2026-12-01" }).success).toBe(false);
    expect(closeEpisodeSchema.safeParse({ outcome: "TRANSFERRED_OUT", outcomeDate: "2026-12-01", delivery: { mode: "SPONTANEOUS_VAGINAL", place: "THIS_FACILITY", liveBirths: 1, stillbirths: 0 } }).success).toBe(false);
  });
  it("accept twins and a stillbirth but not an empty or unknown delivery", () => {
    expect(delivered({ mode: "CAESAREAN", place: "OTHER_HEALTH_FACILITY", liveBirths: 2, stillbirths: 0 }).success).toBe(true);
    expect(delivered({ mode: "NOT_KNOWN", place: "HOME", liveBirths: 0, stillbirths: 1 }).success).toBe(true);
    expect(delivered({ mode: "SPONTANEOUS_VAGINAL", place: "HOME", liveBirths: 0, stillbirths: 0 }).success).toBe(false);
    expect(delivered({ mode: "BREECH", place: "HOME", liveBirths: 1, stillbirths: 0 }).success).toBe(false);
    expect(delivered({ mode: "SPONTANEOUS_VAGINAL", place: "HOSPITAL", liveBirths: 1, stillbirths: 0 }).success).toBe(false);
    expect(delivered({ mode: "SPONTANEOUS_VAGINAL", place: "HOME", liveBirths: 1.5, stillbirths: 0 }).success).toBe(false);
  });
});
