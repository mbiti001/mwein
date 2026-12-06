import { test, expect, type Page } from "@playwright/test";

const visitId = "abababab-abab-4bab-8bab-abababababab";
function visit(prepayment?: { dueBeforeService: number; medicineAdvance: number }, payments: object[] = []) {
  return {
    id: visitId, visitNumber: "V-PREPAY", clinic: "Outpatient", priority: "ROUTINE", visitType: "WALK_IN", status: "AWAITING_PHARMACY", arrivedAt: "2026-12-06T08:00:00Z",
    facility: { name: "Synthetic clinic", code: "TEST" }, patient: { id: "patient", fullName: "Synthetic Cash Patient", patientNumber: "P-PREPAY" },
    queues: [{ servicePoint: "BILLING", status: "WAITING", enteredAt: "2026-12-06T09:00:00Z" }],
    invoice: { id: "invoice", invoiceNumber: "INV-PREPAY", status: "OPEN", currency: "KES", claims: [], payments,
      items: [{ id: "consult", serviceCode: "CONSULT-OUTPATIENT", description: "Outpatient consultation", quantity: "1", unitPrice: "500" }, { id: "lab", serviceCode: "LAB-HB", description: "Haemoglobin", quantity: "1", unitPrice: "300" }] },
    ...(prepayment ? { prepayment } : {}),
  };
}
async function open(page: Page, listed: object) {
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { displayName: "Synthetic cashier", facility: { name: "Synthetic clinic", timezone: "Africa/Nairobi" }, permissions: ["visit.read", "billing.read", "billing.write"], roles: [], mustChangePassword: false } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [listed] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route(`**/api/visits/${visitId}/coverage`, route => route.fulfill({ json: { visitId, mode: "CASH", coverage: null, history: [], split: null } }));
  await page.route("**/api/integrations/sha/readiness", route => route.fulfill({ json: {} }));
  await page.goto("/");
  await page.getByRole("button", { name: "Billing", exact: true }).click();
  await page.getByRole("button", { name: /Synthetic Cash Patient/ }).click();
}

test("the cashier sees what a cash patient must pay before laboratory and pharmacy service", async ({ page }) => {
  await open(page, visit({ dueBeforeService: 850, medicineAdvance: 50 }));
  const notice = page.getByRole("status").filter({ hasText: "Pay before service" });
  await expect(notice).toContainText("KES 850.00");
  await expect(notice).toContainText("KES 50.00 for prescribed medicines not yet supplied");
  await expect(page.locator('input[name="amount"]')).toHaveValue("850.00");
  await expect(page.locator('input[name="amount"]')).toHaveAttribute("max", "850");
});

test("insured or emergency visits show no pay-before-service notice", async ({ page }) => {
  await open(page, visit());
  await expect(page.getByText("Pay before service")).toHaveCount(0);
  await expect(page.locator('input[name="amount"]')).toHaveValue("800.00");
});

test("an unsupplied advance shows as credit to refund", async ({ page }) => {
  await open(page, visit({ dueBeforeService: 0, medicineAdvance: 0 }, [{ id: "pay", status: "CONFIRMED", amount: "850", method: "MPESA", receivedAt: "2026-12-06T09:30:00Z", receipt: { receiptNumber: "RCT-1" } }]));
  await expect(page.getByRole("status").filter({ hasText: "Credit due to patient" })).toContainText("KES 50.00");
});
