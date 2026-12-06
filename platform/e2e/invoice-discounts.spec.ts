import { test, expect, type Page } from "@playwright/test";

const visitId = "d15c0000-abab-4bab-8bab-abababababab";
type Discount = { id: string; amount: string; eligibleAmount: string; reason: string; createdAt: string; createdBy?: { displayName: string }; reversedAt?: string | null };
function visit(discounts: Discount[] = []) {
  return {
    id: visitId, visitNumber: "V-DISC", clinic: "Outpatient", priority: "ROUTINE", visitType: "WALK_IN", status: "AWAITING_PAYMENT", arrivedAt: "2026-12-06T08:00:00Z",
    facility: { name: "Synthetic clinic", code: "TEST" }, patient: { id: "patient", fullName: "Synthetic Discount Patient", patientNumber: "P-DISC" },
    queues: [{ servicePoint: "BILLING", status: "WAITING", enteredAt: "2026-12-06T09:00:00Z" }],
    invoice: { id: "invoice", invoiceNumber: "INV-DISC", status: "OPEN", currency: "KES", claims: [], payments: [], discounts,
      items: [{ id: "consult", serviceCode: "CONSULT-OUTPATIENT", description: "Outpatient consultation", quantity: "1", unitPrice: "500" }, { id: "proc", serviceCode: "PROC-IUCD", description: "Synthetic procedure", quantity: "1", unitPrice: "1500" }] },
  };
}
async function open(page: Page, listed: object, options: { covered?: boolean; permissions?: string[] } = {}) {
  const permissions = options.permissions ?? ["visit.read", "billing.read", "billing.write", "billing.reverse"];
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { displayName: "Synthetic cashier", facility: { name: "Synthetic clinic", timezone: "Africa/Nairobi" }, permissions, roles: [], mustChangePassword: false } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [listed] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route(`**/api/visits/${visitId}/coverage`, route => route.fulfill({ json: options.covered
    ? { visitId, mode: "SHA", coverage: { id: "cov", payer: { type: "SHA", name: "SHA", code: "SHA" }, memberNumber: "SYNTH-1", eligibilityStatus: "UNVERIFIED" }, history: [], split: null }
    : { visitId, mode: "CASH", coverage: null, history: [], split: null } }));
  await page.route("**/api/integrations/sha/readiness", route => route.fulfill({ json: {} }));
  await page.goto("/");
  await page.getByRole("button", { name: "Billing", exact: true }).click();
  await page.getByRole("button", { name: /Synthetic Discount Patient/ }).click();
}

test("the cashier sees the reduction and balance before posting a discount within 10%", async ({ page }) => {
  await open(page, visit());
  const panel = page.getByRole("region", { name: "Discount" });
  await expect(panel).toContainText("At most 10% of the charges in total (KES 200.00 on this invoice)");
  await panel.getByLabel("Discount amount (KES) *").fill("200.01");
  await expect(panel.getByRole("alert")).toContainText("At most KES 200.00 more can be discounted");
  await panel.getByLabel("Reason *").fill("Hardship approved by the manager");
  await expect(panel.getByRole("button", { name: "Review discount" })).toBeDisabled();

  await panel.getByLabel("Discount amount (KES) *").fill("200");
  const preview = panel.getByRole("status");
  await expect(preview).toContainText("Balance now KES 2,000.00");
  await expect(preview).toContainText("Balance after KES 1,800.00");
  let posted: Record<string, unknown> | null = null;
  await page.route("**/api/invoices/invoice/discounts", async route => { posted = route.request().postDataJSON(); await route.fulfill({ status: 201, json: { discount: { id: "d1" }, balance: 1800 } }); });
  await panel.getByRole("button", { name: "Review discount" }).click();
  await expect(panel.getByText("Check the amounts above, then post.")).toBeVisible();
  await panel.getByRole("button", { name: "Post discount" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Discount of KES 200.00 posted" })).toBeVisible();
  expect(posted).toMatchObject({ amount: 200, reason: "Hardship approved by the manager" });
  expect(typeof (posted as unknown as { idempotencyKey: string }).idempotencyKey).toBe("string");
});

test("given discounts show who gave them, reduce the balance and can be reversed with a reason", async ({ page }) => {
  await open(page, visit([{ id: "d1", amount: "150", eligibleAmount: "2000", reason: "Staff family", createdAt: "2026-12-06T09:10:00Z", createdBy: { displayName: "Synthetic cashier" } }]));
  await expect(page.locator(".billingTotals")).toContainText("Discount − KES 150.00");
  await expect(page.locator(".billingTotals")).toContainText("Patient pays KES 1,850.00");
  await expect(page.locator('input[name="amount"]')).toHaveValue("1850.00");
  const panel = page.getByRole("region", { name: "Discount" });
  await expect(panel).toContainText("Staff family");
  await expect(panel).toContainText("Synthetic cashier");
  await expect(panel.getByText("Up to KES 50.00 more")).toBeVisible();
  let reversal: Record<string, unknown> | null = null;
  await page.route("**/api/invoices/invoice/discounts/d1/reverse", async route => { reversal = route.request().postDataJSON(); await route.fulfill({ json: { balance: 2000 } }); });
  await panel.getByRole("button", { name: "Reverse" }).click();
  await expect(panel.getByRole("alert")).toContainText("Enter a clear reason");
  await panel.getByLabel(/Reason to reverse discount/).fill("Given in error");
  await panel.getByRole("button", { name: "Reverse" }).click();
  await expect.poll(() => reversal).toEqual({ reason: "Given in error" });
});

test("visits with payer cover offer no discount", async ({ page }) => {
  await open(page, visit(), { covered: true });
  await expect(page.getByRole("heading", { name: "Payment arrangement: SHA" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Discount" })).toHaveCount(0);
});

test("the discount panel fits a phone without sideways scrolling", async ({ page }) => {
  await open(page, visit([{ id: "d1", amount: "50", eligibleAmount: "2000", reason: "Hardship approved", createdAt: "2026-12-06T09:10:00Z", createdBy: { displayName: "Synthetic cashier" } }]));
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = page.getByRole("region", { name: "Discount" });
  await panel.getByLabel("Discount amount (KES) *").fill("20");
  await expect(panel.getByRole("status")).toContainText("Balance after");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
