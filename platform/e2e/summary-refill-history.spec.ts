import { expect, test, type Page } from "@playwright/test";

const history = {
  prescriptionId: "a", medicine: "Synthetic amlodipine 5 mg", instructions: "1 tablet; Oral; Once daily; 30 days.", prescribedOn: "2026-10-01T06:00:00Z", prescribedBy: "Synthetic clinician",
  refillsAllowed: 2, refillIntervalDays: 28, state: "Refills left", used: 1, remaining: 1, nextRefillFrom: "2026-12-29", validUntil: "2027-03-31",
  supplies: [
    { label: "Original supply", visitNumber: "V-1", issuedAt: "2026-10-01T06:00:00Z", status: "SUPPLIED", dispensedAt: "2026-10-01T07:00:00Z", quantity: 30, dispensedQuantity: 30, dispensedBy: "Synthetic pharmacist" },
    { label: "Refill 1", visitNumber: "V-R1", issuedAt: "2026-11-01T06:00:00Z", status: "SUPPLIED", dispensedAt: "2026-11-01T07:00:00Z", quantity: 30, dispensedQuantity: 30, dispensedBy: "Synthetic pharmacist" },
  ],
  appointments: [{ scheduledAt: "2026-12-29T06:00:00Z", status: "SCHEDULED" }],
};
const medicine = (prescription: object) => ({ id: "med", type: "MEDICATION", status: "COMPLETED", displayName: "Synthetic amlodipine 5 mg", prescription: {
  genericName: "Synthetic amlodipine", strength: "5 mg", dosageForm: "Tablet", dose: "1 tablet", route: "Oral", frequency: "Once daily", duration: "30 days", dispenseStatus: "DISPENSED", instructions: "", ...prescription,
} });
const summary = (orders: object[], refillHistory: object[]) => ({
  id: "refill-summary", visitNumber: "V-R1", priority: "ROUTINE", status: "COMPLETED", clinic: "Medicine refill", arrivedAt: "2026-11-01T06:00:00Z", facility: { name: "Synthetic clinic", code: "TEST" },
  patient: { fullName: "Synthetic Summary Refill", patientNumber: "TEST-P-RF", sexAtBirth: "FEMALE", estimatedAgeYears: 58, allergies: [] },
  encounter: null, orders, referrals: [], invoice: null, refillHistory,
});

async function open(page: Page, data: object) {
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { displayName: "Summary reviewer", email: "reviewer@example.test", facility: { name: "Synthetic clinic", timezone: "Africa/Nairobi" }, permissions: ["clinical.summary.read"], mustChangePassword: false, mfaRequired: false, mfaEnrolled: false } } }));
  await page.route("**/api/visit-summaries?*", route => route.fulfill({ json: { summaries: [data] } }));
  await page.goto("/");
  await page.getByRole("button", { name: "Patient records", exact: true }).click();
  await page.getByRole("button", { name: /Synthetic Summary Refill/ }).click();
  return page.locator(".compactVisitSummary");
}

test("a refill visit summary shows the refill number and the refill history, and prints it", async ({ page }) => {
  const paper = await open(page, summary([medicine({ refillNumber: 1, refillsAllowed: 0 })], [history]));
  await expect(paper.locator(".summaryMedicine")).toContainText("Refill 1 of an earlier prescription");
  const section = paper.locator("section").filter({ has: page.getByRole("heading", { name: "Refill history", exact: true }) });
  await expect(section).toContainText("Status today for the medicines on this visit that have refills.");
  const row = section.getByRole("listitem", { name: "Refill history for Synthetic amlodipine 5 mg" });
  await expect(row).toContainText("Refills left");
  await expect(row).toContainText("1 of 2 refills used · 1 left");
  await expect(row.getByRole("list", { name: "Supplies of Synthetic amlodipine 5 mg" }).getByRole("listitem")).toHaveCount(2);
  await expect(row).toContainText("Refill appointments: 2026-12-29 (scheduled)");
  await page.emulateMedia({ media: "print" });
  await expect(section).toBeVisible();
  await expect(row).toContainText("Refill 1 · SUPPLIED 2026-11-01 · 30 of 30");
});

test("a prescribing visit shows how many refills were authorised", async ({ page }) => {
  const paper = await open(page, summary([medicine({ refillNumber: null, refillsAllowed: 2 })], [history]));
  await expect(paper.locator(".summaryMedicine")).toContainText("2 authorised");
});

test("visits without refills show no refill section or field", async ({ page }) => {
  const paper = await open(page, summary([medicine({ refillNumber: null, refillsAllowed: 0 })], []));
  await expect(paper.getByRole("heading", { name: "Refill history", exact: true })).toHaveCount(0);
  await expect(paper.locator(".summaryMedicine").getByText("Refills", { exact: true })).toHaveCount(0);
});
