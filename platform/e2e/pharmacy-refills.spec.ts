import { test, expect, type Page } from "@playwright/test";

const visit = {
  id: "refill-visit", visitNumber: "V-REFILL", clinic: "Medicine refill", priority: "ROUTINE", status: "AWAITING_PHARMACY", arrivedAt: "2026-12-06T09:00:00Z",
  patient: { id: "p", patientNumber: "P-REFILL", fullName: "Synthetic Refill", estimatedAgeYears: 50, sexAtBirth: "UNKNOWN", allergies: [] },
  triage: null, encounters: [], orders: [] as object[],
};
const row = (overrides: object = {}) => ({
  prescriptionId: "11111111-1111-4111-8111-111111111111", medicine: "Synthetic amlodipine 5 mg", instructions: "1 tablet; Oral; Once daily; 30 days.",
  quantity: 30, prescribedOn: "2026-11-01T08:00:00Z", prescribedBy: "Synthetic clinician", visitNumber: "V-ORIGINAL",
  refillsAllowed: 2, earliestRefillDate: null, substitutionAllowed: false, lastSuppliedAt: "2026-11-01T09:00:00Z",
  onThisVisit: false, eligible: true, used: 0, remaining: 2, nextNumber: 1, ...overrides,
});

async function fixture(page: Page, rows: object[]) {
  const state = { visits: [structuredClone(visit)], rows, posts: [] as any[] };
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { displayName: "Synthetic pharmacist", facility: { name: "Synthetic clinic", timezone: "Africa/Nairobi" }, permissions: ["visit.read", "pharmacy.dispense", "inventory.view"], roles: [], mustChangePassword: false } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: state.visits } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/visits/refill-visit/refills", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { today: "2026-12-06", refills: state.rows } });
    state.posts.push(route.request().postDataJSON());
    state.rows = [row({ eligible: false, onThisVisit: true, used: 1, remaining: 1, reason: "A refill is already waiting to be supplied." })];
    state.visits[0].orders = [{ id: "refill-order", type: "MEDICATION", status: "REQUESTED", displayName: "Synthetic amlodipine 5 mg", orderedBy: { displayName: "Synthetic clinician" },
      prescription: { medicineCode: "AML", dose: "1 tablet", route: "Oral", frequency: "Once daily", quantity: "30", dispensedQuantity: "0", dispenseStatus: "PENDING", instructions: "1 tablet; Oral; Once daily; 30 days.", substitutionAllowed: false, substitutionReason: "Synthetic reason" } }];
    return route.fulfill({ json: { orderId: "refill-order", refillNumber: 1, remainingAfter: 1, replayed: false } });
  });
  await page.route("**/api/orders/*/dispense**", route => route.fulfill({ status: 503, json: { error: "Synthetic stock not loaded" } }));
  await page.goto("/");
  await page.getByRole("button", { name: "Pharmacy & stock", exact: true }).click();
  return state;
}

test("a refill visit waits in pharmacy, issues the authorised refill once and hands it to normal supply", async ({ page }) => {
  const state = await fixture(page, [row()]);
  const waiting = page.getByRole("region", { name: "Refill visits waiting" });
  await expect(waiting).toContainText("Synthetic Refill");
  await expect(waiting).toContainText("Medicine refill");
  await waiting.getByRole("button", { name: /Synthetic Refill/ }).click();
  const panel = page.getByRole("region", { name: "Medicine refills" });
  const refillRow = panel.getByRole("row", { name: /Synthetic amlodipine/ });
  await expect(refillRow).toContainText("0 of 2");
  await expect(refillRow).toContainText("No generic substitution");
  await expect(page.getByText("Pharmacy work complete for this patient")).toHaveCount(0);
  await refillRow.getByRole("button", { name: "Issue refill" }).click();
  await expect(page.locator(".alert.success")).toContainText("Refill 1 of 2 for Synthetic amlodipine 5 mg is ready to supply below.");
  expect(state.posts).toHaveLength(1);
  expect(state.posts[0]).toMatchObject({ prescriptionId: "11111111-1111-4111-8111-111111111111" });
  expect(state.posts[0].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  await expect(refillRow).toContainText("Issued on this visit — supply it below.");
  await expect(refillRow.getByRole("button", { name: "Issue refill" })).toHaveCount(0);
  // The issued refill joins the normal supply list, keeping the prescriber's no-generic rule.
  const supplyRow = page.getByRole("row", { name: /Synthetic amlodipine 5 mg.*Dispense & confirm counselling/ });
  await expect(supplyRow).toBeVisible();
  await expect(supplyRow).toContainText("No generic substitution: Synthetic reason");
});

test("refused refills explain why and offer no button", async ({ page }) => {
  await fixture(page, [row({ eligible: false, used: 2, remaining: 0, reason: "All authorised refills have been used. The patient needs a new prescription." }), row({ prescriptionId: "22222222-2222-4222-8222-222222222222", medicine: "Synthetic metformin", eligible: false, reason: "Too soon. The prescriber set at least 28 days between supplies; next refill from 2026-12-20.", refillIntervalDays: 28, nextRefillFrom: "2026-12-20" }), row({ prescriptionId: "33333333-3333-4333-8333-333333333333", medicine: "Synthetic losartan", eligible: false, reason: "Refills expired on 2026-12-01. The patient needs a new prescription.", validUntil: "2026-12-01" })]);
  await page.getByRole("region", { name: "Refill visits waiting" }).getByRole("button", { name: /Synthetic Refill/ }).click();
  const panel = page.getByRole("region", { name: "Medicine refills" });
  await expect(panel.getByRole("button", { name: "Issue refill" })).toHaveCount(0);
  await expect(panel).toContainText("All authorised refills have been used");
  const metformin = panel.getByRole("row", { name: /Synthetic metformin/ });
  await expect(metformin).toContainText("Next from 2026-12-20");
  await expect(metformin).toContainText("At least 28 days apart");
  await expect(metformin).toContainText("next refill from 2026-12-20");
  const losartan = panel.getByRole("row", { name: /Synthetic losartan/ });
  await expect(losartan).toContainText("Expires 2026-12-01");
  await expect(losartan).toContainText("Refills expired on 2026-12-01");
});

test("a patient with no authorised refills is told to see a clinician", async ({ page }) => {
  await fixture(page, []);
  await page.getByRole("region", { name: "Refill visits waiting" }).getByRole("button", { name: /Synthetic Refill/ }).click();
  await expect(page.getByRole("region", { name: "Medicine refills" })).toContainText("No refills authorised for this patient.");
});
