import { test, expect, type Page } from "@playwright/test";

const id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const patient = { id, patientNumber: "P-RXR", fullName: "Synthetic Refill Record", estimatedAgeYears: 60, sexAtBirth: "UNKNOWN", allergies: [] };
const order = (status: string, refillsAllowed: number) => ({
  id: `order-${status}`, type: "MEDICATION", status, displayName: "Synthetic amlodipine 5 mg", orderedBy: { displayName: "Synthetic clinician" },
  prescription: { medicineCode: "AML", dose: "1 tablet", route: "Oral", frequency: "Once daily", quantity: "30", dispensedQuantity: "0", dispenseStatus: "PENDING", instructions: "1 tablet daily", refillsAllowed, refillIntervalDays: 28 },
});
const history = [{
  prescriptionId: "a", medicine: "Synthetic amlodipine 5 mg", instructions: "1 tablet; Oral; Once daily; 30 days.", prescribedOn: "2026-12-06T06:00:00Z", prescribedBy: "Synthetic clinician",
  refillsAllowed: 2, refillIntervalDays: 28, state: "Refills left", used: 0, remaining: 2,
  supplies: [{ label: "Original supply", visitNumber: "V-RXR", issuedAt: "2026-12-06T06:00:00Z", status: "WAITING", dispensedAt: null, quantity: 30, dispensedQuantity: 0, dispensedBy: null }],
  appointments: [],
}];

async function fixture(page: Page, orders: object[]) {
  const calls: string[] = [];
  const visit = { id, visitNumber: "V-RXR", clinic: "Outpatient", priority: "ROUTINE", status: "UNDER_CONSULTATION", arrivedAt: "2026-12-06T09:00:00Z", patient, encounters: [], orders };
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { displayName: "Synthetic clinician", facility: { name: "Synthetic clinic", timezone: "Africa/Nairobi" }, permissions: ["visit.read", "encounter.write", "clinical.history.read"], roles: ["CLINICIAN"], mustChangePassword: false } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [visit] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/catalog", route => route.fulfill({ json: { items: [] } }));
  await page.route("**/api/patients/*/history?*", route => route.fulfill({ json: { visits: [], problems: [], timeline: [] } }));
  await page.route("**/api/visits/*/vitals", route => route.fulfill({ json: { measurements: [], truncated: false } }));
  await page.route("**/api/patients/*/refill-history**", route => { const url = new URL(route.request().url()); calls.push(url.pathname + url.search); return route.fulfill({ json: { today: "2026-12-06", prescriptions: history } }); });
  await page.goto("/");
  await page.getByRole("button", { name: "Consultation", exact: true }).click();
  await page.getByRole("button", { name: /Synthetic Refill Record.*P-RXR/ }).click();
  await page.getByRole("navigation", { name: "Encounter sections" }).getByRole("button", { name: "Prescription", exact: true }).click();
  return calls;
}

test("the printed prescription carries a refill record for medicines with refills, scoped to this visit", async ({ page }) => {
  const calls = await fixture(page, [order("REQUESTED", 2)]);
  const record = page.getByRole("region", { name: "Refill record" });
  const row = record.getByRole("listitem", { name: "Refill history for Synthetic amlodipine 5 mg" });
  await expect(row).toContainText("0 of 2 refills used · 2 left");
  await expect(row.getByRole("list", { name: "Supplies of Synthetic amlodipine 5 mg" })).toContainText("Original supply · WAITING · 0 of 30");
  expect(calls).toEqual([`/api/patients/${id}/refill-history?visitId=${id}`]);
  await page.emulateMedia({ media: "print" });
  await expect(record).toBeVisible();
  await expect(row).toContainText("Refills left");
  await expect(page.getByRole("button", { name: "Refresh saved prescriptions" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Correct", exact: true })).toBeHidden();
});

test("no refill record for drafts or medicines without refills", async ({ page }) => {
  const calls = await fixture(page, [order("DRAFT", 2), { ...order("REQUESTED", 0), id: "order-none" }]);
  await expect(page.getByRole("table", { name: "Saved prescriptions" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Refill record" })).toHaveCount(0);
  expect(calls.filter(call => call.includes("visitId"))).toEqual([]);
});
