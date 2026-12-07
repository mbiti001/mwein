import { expect, test, type Page } from "@playwright/test";

const clinics = [
  { code: "OPD", name: "General Outpatient Clinic", department: "Outpatient Services", checkInName: "Outpatient", tariffCode: "CONSULT-OUTPATIENT", consultationRule: "AT_CHECK_IN", active: true },
  { code: "FP", name: "Family Planning", department: "Specialized clinics", checkInName: "Family Planning", tariffCode: "CONSULT-FAMILY PLANNING", consultationRule: "ON_CLINICIAN_REQUEST", active: true },
];
const catalogue = [
  { code: "CONSULT-FAMILY PLANNING", name: "Family Planning consultation (clinician-requested)", category: "PROCEDURE", unitPrice: "500.00", active: true },
  { code: "FP-IUCD-INSERTION", name: "IUCD insertion", category: "PROCEDURE", unitPrice: "1500.00", active: true },
];

async function openEncounter(page: Page, clinic: { name: string; code: string }, phone = false) {
  const id = "fafafa00-1111-4111-8111-000000000002";
  const visit = {
    id, visitNumber: "V-FP", clinic: clinic.name, clinicCode: clinic.code, status: "UNDER_CONSULTATION",
    arrivedAt: "2026-11-01T09:00:00Z", priority: "ROUTINE",
    patient: { id: "fafafa00-1111-4111-8111-000000000001", fullName: "Synthetic Planning Patient", patientNumber: "P-FP", estimatedAgeYears: 29, sexAtBirth: "FEMALE", allergies: [] },
    triage: { triageCategory: "ROUTINE", observations: [] }, encounters: [], orders: [], invoice: { items: [], payments: [], claims: [] },
  };
  const requests: { url: string; body: unknown }[] = [];
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: {
    displayName: "Synthetic clinician", facility: { name: "Test clinic", timezone: "Africa/Nairobi" },
    permissions: ["visit.read", "encounter.write", "clinical.history.read"], roles: ["CLINICIAN"], mustChangePassword: false,
  } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [visit] } }));
  await page.route("**/api/clinics", route => route.fulfill({ json: { clinics } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/catalog", route => route.fulfill({ json: { items: catalogue } }));
  await page.route("**/api/patients/*/history?*", route => route.fulfill({ json: { visits: [], problems: [], timeline: [] } }));
  await page.route("**/api/visits/*/vitals", route => route.fulfill({ json: { measurements: [], truncated: false } }));
  await page.route("**/api/visits/*/consultation-charge", route => {
    requests.push({ url: route.request().url(), body: JSON.parse(route.request().postData() || "{}") });
    return route.fulfill({ status: 201, json: { alreadyCharged: false, item: { id: "line", serviceCode: "CONSULT-FAMILY PLANNING", unitPrice: "500.00", quantity: "1" } } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Consultation", exact: true }).click();
  await page.getByRole("button", { name: /Synthetic Planning Patient.*P-FP/ }).click();
  // On a phone the encounter sections sit behind a toggle.
  if (phone) await page.getByRole("button", { name: "Encounter sections", exact: true }).click();
  await page.getByRole("navigation", { name: "Encounter sections" }).getByRole("button", { name: /procedure/i }).click();
  return { requests };
}

test("a Family Planning walk-in has no consultation fee until a clinician adds one with a reason", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { requests } = await openEncounter(page, { name: "Family Planning", code: "FP" });
  const panel = page.getByRole("region", { name: "Consultation fee" });
  await expect(panel).toContainText("No consultation fee.");
  await expect(panel).toContainText("Family Planning walk-ins are not charged a consultation");
  await panel.getByRole("button", { name: "Add consultation fee (KES 500.00)" }).click();
  const confirm = panel.getByRole("button", { name: "Add KES 500.00" });
  await expect(confirm).toBeDisabled();
  await panel.getByLabel("Why was a consultation needed?").fill("Side effects needed a clinical review");
  await confirm.click();
  await expect(panel.getByRole("status")).toHaveText("Consultation fee added to the visit invoice. Your reason was recorded.");
  await expect(panel).toContainText("Charged: KES 500.00 consultation fee is on this visit's invoice.");
  await expect(panel.getByRole("button", { name: /Add consultation fee/ })).toHaveCount(0);
  expect(requests).toEqual([{ url: expect.stringContaining("/api/visits/fafafa00-1111-4111-8111-000000000002/consultation-charge"), body: { reason: "Side effects needed a clinical review" } }]);
});

test("the fee panel fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEncounter(page, { name: "Family Planning", code: "FP" }, true);
  const panel = page.getByRole("region", { name: "Consultation fee" });
  await panel.getByRole("button", { name: /Add consultation fee/ }).click();
  await expect(panel.getByLabel("Why was a consultation needed?")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("clinics that charge at check-in show no fee panel", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openEncounter(page, { name: "Outpatient", code: "OPD" });
  await expect(page.getByText("Completed procedure record")).toBeVisible();
  await expect(page.getByRole("region", { name: "Consultation fee" })).toHaveCount(0);
});
