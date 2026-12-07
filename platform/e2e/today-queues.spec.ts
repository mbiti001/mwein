import { test, expect, type Page } from "@playwright/test";

const row = (over: Record<string, unknown>) => ({
  id: "v1", visitNumber: "MMS-VIS-2026-000101", patientName: "Synthetic Routine Patient", patientNumber: "P-101", clinic: "Outpatient", clinicCode: "OPD", purpose: "Walk-in",
  priority: "ROUTINE", arrivedAt: "2026-12-06T06:30:00Z", state: "WAITING", departments: ["CONSULTATION"], stage: "Consultation", waitMinutes: 42, overdue: true,
  clinician: null, nextAction: "See clinician", pendingInvestigations: 0, referred: false, token: "OPD-101", ...over,
});
const rows = [
  row({ id: "v2", visitNumber: "MMS-VIS-2026-000102", patientName: "Synthetic Emergency Patient", patientNumber: "P-102", priority: "EMERGENCY", state: "IN_PROGRESS", stage: "Consultation", waitMinutes: 3, overdue: false, clinician: "Synthetic Clinician", token: "OPD-102" }),
  row({}),
  row({ id: "v3", visitNumber: "MMS-VIS-2026-000103", patientName: "Synthetic Lab Patient", patientNumber: "P-103", clinic: "ANC", clinicCode: "ANC", departments: ["LABORATORY"], stage: "Laboratory", nextAction: "Laboratory", waitMinutes: 12, overdue: false, pendingInvestigations: 1, token: "ANC-103" }),
  row({ id: "v4", visitNumber: "MMS-VIS-2026-000099", patientName: "Synthetic Finished Patient", patientNumber: "P-099", state: "DONE", departments: [], stage: "Closed · referred", nextAction: "None", waitMinutes: 0, overdue: false, referred: true, token: "OPD-099" }),
];
const summary = {
  total: 4, waiting: 2, inProgress: 1, done: 1, cancelled: 0, overdue: 1, emergencies: 1, pendingInvestigations: 1, referrals: 1,
  departments: [
    { code: "TRIAGE", label: "Triage", waiting: 0, inProgress: 0, longestWait: 0 }, { code: "CONSULTATION", label: "Consultation", waiting: 1, inProgress: 1, longestWait: 42 },
    { code: "LABORATORY", label: "Laboratory", waiting: 1, inProgress: 0, longestWait: 12 }, { code: "IMAGING", label: "Imaging", waiting: 0, inProgress: 0, longestWait: 0 },
    { code: "PHARMACY", label: "Pharmacy", waiting: 0, inProgress: 0, longestWait: 0 }, { code: "BILLING", label: "Billing", waiting: 0, inProgress: 0, longestWait: 0 },
  ],
};
async function open(page: Page, permissions = ["visit.read", "encounter.write", "clinical.summary.read"], fail = false) {
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { displayName: "Synthetic clinician", facility: { name: "Synthetic clinic", timezone: "Africa/Nairobi" }, permissions, roles: [], mustChangePassword: false } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  let calls = 0;
  await page.route("**/api/today", route => { calls++; return fail && calls > 1 ? route.fulfill({ status: 503, json: { error: "Service unavailable" } }) : route.fulfill({ json: { generatedAt: "2026-12-06T09:00:00Z", dayStart: "2026-12-05T21:00:00Z", truncated: false, rows, summary } }); });
  await page.goto("/");
  await page.getByRole("button", { name: "Today & Queues", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Today & Queues", level: 1 })).toBeVisible();
}

test("live visits show acuity, wait, stage, clinician and next action, most urgent first", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("status").filter({ hasText: "Updated 12:00" })).toBeVisible();
  const body = page.locator(".todayTable tbody tr");
  await expect(body).toHaveCount(3);
  await expect(body.nth(0)).toContainText("Synthetic Emergency Patient");
  await expect(body.nth(0)).toContainText("Synthetic Clinician");
  await expect(body.nth(1)).toContainText("Overdue · waiting 42 min");
  await expect(body.nth(1)).toContainText("See clinician");
  await expect(body.nth(2)).toContainText("1 result pending");
  await expect(page.getByText("Synthetic Finished Patient")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("DONE");
  await expect(body).toHaveCount(1);
  await expect(body.first()).toContainText("Closed · referred");
});

test("filters by department, clinic and search, and opens the visit where the user works", async ({ page }) => {
  await open(page);
  await page.getByRole("group", { name: "Filter by department" }).getByRole("button", { name: /Laboratory/ }).click();
  await expect(page.locator(".todayTable tbody tr")).toHaveCount(1);
  await page.getByRole("group", { name: "Filter by department" }).getByRole("button", { name: /All departments/ }).click();
  await page.getByRole("combobox", { name: "Clinic", exact: true }).selectOption("ANC");
  await expect(page.locator(".todayTable tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Clinic", exact: true }).selectOption("ALL");
  await page.getByLabel("Find a patient").fill("P-101");
  await expect(page.locator(".todayTable tbody tr")).toHaveCount(1);
  await page.getByRole("button", { name: "Open Synthetic Routine Patient" }).click();
  await expect(page.getByRole("heading", { name: "Today & Queues", level: 1 })).toHaveCount(0);
});

test("the waiting-room display shows only anonymized tokens", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Waiting-room display" }).click();
  const display = page.getByRole("region", { name: "Waiting-room display" });
  await expect(display).toContainText("OPD-101");
  await expect(display).toContainText("ANC-103");
  await expect(display).not.toContainText("Synthetic");
  await expect(display).not.toContainText("P-101");
  await expect(display).not.toContainText("OPD-099");
  await display.getByRole("button", { name: "Exit display" }).click();
  await expect(page.getByRole("heading", { name: "Today & Queues", level: 1 })).toBeVisible();
});

test("a failed refresh keeps the last data and says how old it is", async ({ page }) => {
  await open(page, undefined, true);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Showing data from 12:00" })).toBeVisible();
  await expect(page.locator(".todayTable tbody tr")).toHaveCount(3);
});

test("fits a phone without sideways scrolling", async ({ page }) => {
  await open(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".todayTable tbody tr").first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
