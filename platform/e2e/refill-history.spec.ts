import { test, expect, type Page } from "@playwright/test";

const visit = {
  id: "rx-visit", visitNumber: "V-RX", clinic: "Medicine refill", priority: "ROUTINE", status: "AWAITING_PHARMACY", arrivedAt: "2026-12-06T09:00:00Z",
  patient: { id: "p", patientNumber: "P-RX", fullName: "Synthetic History", estimatedAgeYears: 50, sexAtBirth: "UNKNOWN", allergies: [] },
  triage: null, encounters: [],
  orders: [{ id: "order-1", type: "MEDICATION", status: "REQUESTED", displayName: "Synthetic amlodipine 5 mg", orderedBy: { displayName: "Synthetic clinician" },
    prescription: { medicineCode: "AML", dose: "1 tablet", route: "Oral", frequency: "Once daily", quantity: "30", dispensedQuantity: "0", dispenseStatus: "PENDING", instructions: "1 tablet daily" } }],
};
const supply = (label: string, extra: object = {}) => ({ label, visitNumber: "V-1", issuedAt: "2026-10-01T06:00:00Z", status: "SUPPLIED", dispensedAt: "2026-10-01T07:00:00Z", quantity: 30, dispensedQuantity: 30, dispensedBy: "Synthetic pharmacist", ...extra });
const prescriptions = [
  { prescriptionId: "a", medicine: "Synthetic amlodipine 5 mg", instructions: "1 tablet; Oral; Once daily; 30 days.", prescribedOn: "2026-10-01T06:00:00Z", prescribedBy: "Synthetic clinician",
    refillsAllowed: 2, refillIntervalDays: 28, state: "Refills left", used: 1, remaining: 1, nextRefillFrom: "2026-12-29", validUntil: "2027-03-31",
    supplies: [supply("Original supply"), supply("Refill 1", { visitNumber: "V-R1", dispensedAt: "2026-11-01T07:00:00Z" })],
    appointments: [{ scheduledAt: "2026-12-29T06:00:00Z", status: "SCHEDULED" }] },
  { prescriptionId: "b", medicine: "Synthetic metformin 500 mg", instructions: "1 tablet twice daily", prescribedOn: "2026-06-01T06:00:00Z", prescribedBy: "Synthetic clinician",
    refillsAllowed: 1, state: "All refills used", used: 1, remaining: 0,
    supplies: [supply("Original supply"), supply("Refill 1", { status: "NOT SUPPLIED", dispensedAt: null, dispensedQuantity: 0, dispensedBy: null }), supply("Refill 2", { status: "WAITING", dispensedAt: null, dispensedQuantity: 0, dispensedBy: null })],
    appointments: [] },
];

async function fixture(page: Page, history: { status?: number; prescriptions?: object[] }) {
  const state = { historyCalls: 0 };
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { displayName: "Synthetic pharmacist", facility: { name: "Synthetic clinic", timezone: "Africa/Nairobi" }, permissions: ["visit.read", "pharmacy.dispense", "inventory.view"], roles: [], mustChangePassword: false } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [visit] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/visits/rx-visit/refills", route => route.fulfill({ json: { today: "2026-12-06", refills: [] } }));
  await page.route("**/api/visits/rx-visit/refill-appointments", route => route.fulfill({ json: { messagingConsent: false, hasContact: false, refills: [] } }));
  await page.route("**/api/visits/rx-visit/refill-history", route => {
    state.historyCalls += 1;
    return history.status ? route.fulfill({ status: history.status, json: { error: "Synthetic history failure" } }) : route.fulfill({ json: { today: "2026-12-06", prescriptions: history.prescriptions } });
  });
  await page.route("**/api/orders/*/dispense**", route => route.fulfill({ status: 503, json: { error: "Synthetic stock not loaded" } }));
  await page.goto("/");
  await page.getByRole("button", { name: "Pharmacy & stock", exact: true }).click();
  await page.getByRole("button", { name: /Synthetic History/ }).first().click();
  return state;
}

test("pharmacy opens the patient's refill history and sees every supply in order", async ({ page }) => {
  const state = await fixture(page, { prescriptions });
  await expect(page.getByText("Refill history", { exact: true })).toBeVisible();
  expect(state.historyCalls).toBe(0);
  await page.getByText("Refill history", { exact: true }).click();
  const history = page.getByRole("region", { name: "Patient refill history" });
  const amlodipine = history.getByRole("listitem", { name: "Refill history for Synthetic amlodipine 5 mg" });
  await expect(amlodipine).toContainText("Refills left");
  await expect(amlodipine).toContainText("1 of 2 refills used · 1 left · Prescribed 2026-10-01 by Synthetic clinician · At least 28 days apart · Next from 2026-12-29 · Expires 2027-03-31");
  const rows = amlodipine.getByRole("table", { name: "Supplies of Synthetic amlodipine 5 mg" }).getByRole("row");
  await expect(rows.nth(1)).toContainText("Original supply");
  await expect(rows.nth(2)).toContainText("Refill 1");
  await expect(rows.nth(2)).toContainText("V-R1");
  await expect(rows.nth(2)).toContainText("2026-11-01");
  await expect(rows.nth(2)).toContainText("30 of 30");
  await expect(rows.nth(2)).toContainText("Synthetic pharmacist");
  await expect(amlodipine).toContainText("Refill appointments: 2026-12-29 (scheduled)");
  const metformin = history.getByRole("listitem", { name: "Refill history for Synthetic metformin 500 mg" });
  await expect(metformin).toContainText("All refills used");
  await expect(metformin).not.toContainText("Next from");
  await expect(metformin.getByRole("row", { name: /Refill 1/ })).toContainText("NOT SUPPLIED");
  await expect(metformin.getByRole("row", { name: /Refill 2/ })).toContainText("WAITING");
  await expect(history.getByRole("button")).toHaveCount(0);
  expect(state.historyCalls).toBe(1);
});

test("an empty history says so", async ({ page }) => {
  await fixture(page, { prescriptions: [] });
  await page.getByText("Refill history", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Patient refill history" })).toContainText("No refills have been prescribed for this patient.");
});

test("a failed history load shows the error with a retry", async ({ page }) => {
  const state = await fixture(page, { status: 500 });
  await page.getByText("Refill history", { exact: true }).click();
  const history = page.getByRole("region", { name: "Patient refill history" });
  await expect(history.getByRole("alert")).toContainText("Synthetic history failure");
  await history.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => state.historyCalls).toBe(2);
});
