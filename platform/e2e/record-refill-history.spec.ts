import { test, expect, type Page } from "@playwright/test";

const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const visit = {
  id, visitNumber: "V-REC", clinic: "Outpatient", priority: "ROUTINE", status: "UNDER_CONSULTATION", arrivedAt: "2026-12-06T09:00:00Z",
  patient: { id, patientNumber: "P-REC", fullName: "Synthetic Record", estimatedAgeYears: 60, sexAtBirth: "UNKNOWN", allergies: [] },
  encounters: [], orders: [],
};
const prescriptions = [{
  prescriptionId: "a", medicine: "Synthetic amlodipine 5 mg", instructions: "1 tablet; Oral; Once daily; 30 days.", prescribedOn: "2026-10-01T06:00:00Z", prescribedBy: "Synthetic clinician",
  refillsAllowed: 2, refillIntervalDays: 28, state: "Refills left", used: 1, remaining: 1, nextRefillFrom: "2026-12-29", validUntil: "2027-03-31",
  supplies: [
    { label: "Original supply", visitNumber: "V-1", issuedAt: "2026-10-01T06:00:00Z", status: "SUPPLIED", dispensedAt: "2026-10-01T07:00:00Z", quantity: 30, dispensedQuantity: 30, dispensedBy: "Synthetic pharmacist" },
    { label: "Refill 1", visitNumber: "V-R1", issuedAt: "2026-11-01T06:00:00Z", status: "SUPPLIED", dispensedAt: "2026-11-01T07:00:00Z", quantity: 30, dispensedQuantity: 30, dispensedBy: "Synthetic pharmacist" },
  ],
  appointments: [{ scheduledAt: "2026-12-29T06:00:00Z", status: "SCHEDULED" }],
}];

async function fixture(page: Page) {
  const state = { calls: [] as string[] };
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { displayName: "Synthetic clinician", facility: { name: "Synthetic clinic", timezone: "Africa/Nairobi" }, permissions: ["visit.read", "encounter.write", "clinical.history.read"], roles: ["CLINICIAN"], mustChangePassword: false } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [visit] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/catalog", route => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/patients/*/history?*", route => route.fulfill({ json: { visits: [], problems: [], timeline: [] } }));
  await page.route("**/api/visits/*/vitals", route => route.fulfill({ json: { measurements: [], truncated: false } }));
  await page.route("**/api/*/*/refill-history", route => {
    state.calls.push(new URL(route.request().url()).pathname);
    return route.fulfill({ json: { today: "2026-12-06", prescriptions } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Consultation", exact: true }).click();
  await page.getByRole("button", { name: /Synthetic Record.*P-REC/ }).click();
  return state;
}

test("the clinician sees the patient's refill history in the clinical record, loaded only when opened", async ({ page }) => {
  const state = await fixture(page);
  const summary = page.getByText("Refill history", { exact: true });
  await expect(summary).toBeVisible();
  await expect(page.getByText("Repeat prescriptions and each supply")).toBeVisible();
  expect(state.calls).toEqual([]);
  await summary.click();
  const history = page.getByRole("region", { name: "Patient refill history" });
  const row = history.getByRole("listitem", { name: "Refill history for Synthetic amlodipine 5 mg" });
  await expect(row).toContainText("Refills left");
  await expect(row).toContainText("1 of 2 refills used · 1 left");
  const supplies = row.getByRole("list", { name: "Supplies of Synthetic amlodipine 5 mg" });
  await expect(supplies.getByRole("listitem")).toHaveCount(2);
  await expect(supplies.getByRole("listitem", { name: "Refill 1" })).toContainText("SUPPLIED 2026-11-01 · 30 of 30");
  await expect(supplies.getByRole("listitem", { name: "Refill 1" })).toContainText("V-R1 · Synthetic pharmacist");
  await expect(row).toContainText("Refill appointments: 2026-12-29 (scheduled)");
  await expect(history.getByRole("button")).toHaveCount(0);
  // The clinical record reads through the patient, under the clinician's own permission, not the pharmacy endpoint.
  expect(state.calls).toEqual([`/api/patients/${id}/refill-history`]);
});
