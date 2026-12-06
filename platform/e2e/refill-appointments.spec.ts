import { test, expect, type Page } from "@playwright/test";

const visit = {
  id: "rx-visit", visitNumber: "V-RX", clinic: "Outpatient", priority: "ROUTINE", status: "AWAITING_PHARMACY", arrivedAt: "2026-12-06T09:00:00Z",
  patient: { id: "p", patientNumber: "P-RX", fullName: "Synthetic Booking", estimatedAgeYears: 50, sexAtBirth: "UNKNOWN", allergies: [] },
  triage: null, encounters: [],
  orders: [{ id: "order-1", type: "MEDICATION", status: "REQUESTED", displayName: "Synthetic amlodipine 5 mg", orderedBy: { displayName: "Synthetic clinician" },
    prescription: { medicineCode: "AML", dose: "1 tablet", route: "Oral", frequency: "Once daily", quantity: "30", dispensedQuantity: "0", dispenseStatus: "PENDING", instructions: "1 tablet daily", refillsAllowed: 2 } }],
};
const bookable = { prescriptionId: "11111111-1111-4111-8111-111111111111", medicine: "Synthetic amlodipine 5 mg", booked: null, window: { bookable: true, from: "2026-12-07", to: "2027-03-06", suggested: "2027-01-05" } };

async function fixture(page: Page, data: { messagingConsent: boolean; hasContact: boolean; refills: object[] }) {
  const state = { data: structuredClone(data), posts: [] as any[] };
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { displayName: "Synthetic pharmacist", facility: { name: "Synthetic clinic", timezone: "Africa/Nairobi" }, permissions: ["visit.read", "pharmacy.dispense", "inventory.view"], roles: [], mustChangePassword: false } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [visit] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/visits/rx-visit/refill-appointments", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: state.data });
    const body = route.request().postDataJSON();
    state.posts.push(body);
    state.data.refills = [{ ...bookable, booked: { id: "appt", scheduledAt: `${body.date}T06:00:00Z`, reminderPrepared: false } }];
    return route.fulfill({ status: 201, json: { appointment: { id: "appt" } } });
  });
  await page.route("**/api/orders/*/dispense**", route => route.fulfill({ status: 503, json: { error: "Synthetic stock not loaded" } }));
  await page.goto("/");
  await page.getByRole("button", { name: "Pharmacy & stock", exact: true }).click();
  await page.getByRole("button", { name: /Synthetic Booking/ }).click();
  return state;
}

test("pharmacy books the next refill on the suggested date and tells staff how the reminder is sent", async ({ page }) => {
  const state = await fixture(page, { messagingConsent: true, hasContact: true, refills: [bookable] });
  const card = page.getByRole("region", { name: "Next refill appointment" });
  await expect(card).toContainText("The patient agreed to SMS reminders.");
  const date = card.getByLabel("Refill date");
  await expect(date).toHaveValue("2027-01-05");
  await expect(date).toHaveAttribute("min", "2026-12-07");
  await expect(date).toHaveAttribute("max", "2027-03-06");
  await date.fill("2027-01-04");
  await card.getByRole("button", { name: "Book refill appointment" }).click();
  await expect(card.getByRole("status")).toContainText("Next refill of Synthetic amlodipine 5 mg booked for 2027-01-04. Reception will prepare the SMS reminder from Appointments.");
  expect(state.posts).toEqual([{ prescriptionId: "11111111-1111-4111-8111-111111111111", date: "2027-01-04", time: "09:00" }]);
  await expect(card).toContainText("Booked for");
  await expect(card.getByRole("button", { name: "Book refill appointment" })).toHaveCount(0);
});

test("without SMS consent pharmacy is told to give the patient the date, and refused windows explain why", async ({ page }) => {
  await fixture(page, { messagingConsent: false, hasContact: true, refills: [{ ...bookable, window: { bookable: false, reason: "No refills left. The patient needs a new prescription." } }] });
  const card = page.getByRole("region", { name: "Next refill appointment" });
  await expect(card).toContainText("No SMS consent or phone number on file. Tell the patient the date before they leave.");
  await expect(card).toContainText("No refills left. The patient needs a new prescription.");
  await expect(card.getByRole("button", { name: "Book refill appointment" })).toHaveCount(0);
});

test("the card stays hidden when no medicine on the visit has refills", async ({ page }) => {
  await fixture(page, { messagingConsent: true, hasContact: true, refills: [] });
  await expect(page.getByRole("region", { name: "Next refill appointment" })).toHaveCount(0);
});
