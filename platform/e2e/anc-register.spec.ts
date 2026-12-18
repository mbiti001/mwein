import { expect, test, type Page } from "@playwright/test";

const patient = (n: number, name: string) => ({ id: `abab0000-1111-4111-8111-00000000000${n}`, patientNumber: `P-ANC-${n}`, fullName: name });
const register = {
  today: "2026-12-06", view: "active",
  summary: { active: 2, highRisk: 1, overdue: 1, pastEdd: 1 },
  episodes: [
    { id: "abab0000-2222-4222-8222-000000000001", patient: patient(1, "Synthetic Amani Mother"), registeredOn: "2026-08-01", estimatedDeliveryDate: "2027-03-08", gestationToday: { weeks: 26, days: 6 },
      gravida: 2, para: 1, contacts: 3, lastContact: "2026-11-01", lastVisitId: "abab0000-3333-4333-8333-000000000001", latestRisk: "HIGH", nextContact: "2026-12-01",
      flags: { highRisk: true, overdue: true, pastEdd: false, noFollowUp: false } },
    { id: "abab0000-2222-4222-8222-000000000002", patient: patient(2, "Synthetic Baraka Mother"), registeredOn: "2026-04-01", estimatedDeliveryDate: "2026-12-01", gestationToday: { weeks: 40, days: 5 },
      gravida: 1, para: 0, contacts: 6, lastContact: "2026-11-20", lastVisitId: "abab0000-3333-4333-8333-000000000002", latestRisk: "ROUTINE", nextContact: "2026-12-10",
      flags: { highRisk: false, overdue: false, pastEdd: true, noFollowUp: false } },
  ],
  closed: [], truncated: false,
};

async function openRegister(page: Page, permissions = ["visit.read", "encounter.write", "clinical.summary.read"], phone = false) {
  const closes: unknown[] = [];
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: {
    displayName: "Synthetic clinician", facility: { name: "Test clinic", timezone: "Africa/Nairobi" }, permissions, roles: ["CLINICIAN"], mustChangePassword: false,
  } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/anc/register?*", route => {
    const view = new URL(route.request().url()).searchParams.get("view");
    const flag = { "high-risk": "highRisk", overdue: "overdue", "past-edd": "pastEdd" }[view || ""] as "highRisk" | "overdue" | "pastEdd" | undefined;
    if (view === "closed") return route.fulfill({ json: { ...register, view, episodes: [], closed: [{ id: "c1", patient: patient(3, "Synthetic Chausiku Mother"), registeredOn: "2026-02-01", estimatedDeliveryDate: "2026-11-01", gravida: 1, para: 0, outcome: "DELIVERED", outcomeDate: "2026-10-30", closedOn: "2026-11-02", contacts: 7 }] } });
    return route.fulfill({ json: { ...register, view, episodes: flag ? register.episodes.filter(row => row.flags[flag]) : register.episodes } });
  });
  await page.route("**/api/anc/episodes/*", route => {
    closes.push({ url: route.request().url(), body: JSON.parse(route.request().postData() || "{}") });
    return route.fulfill({ json: { episode: { id: "x", status: "CLOSED" } } });
  });
  await page.goto("/");
  if (phone) await page.getByRole("button", { name: "☰ Menu" }).click();
  await page.getByRole("button", { name: "ANC register", exact: true }).click();
  return { closes };
}

test("the ANC register shows open pregnancies with risk, missed contacts and past-EDD views", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRegister(page);
  await expect(page.getByRole("heading", { name: "ANC register", level: 1 })).toBeVisible();
  const views = page.getByRole("navigation", { name: "ANC register views" });
  await expect(views.getByRole("button", { name: /High risk\s*1/ })).toBeVisible();
  const table = page.getByRole("table");
  await expect(table).toContainText("Synthetic Amani Mother");
  await expect(table.getByText("High risk", { exact: true })).toBeVisible();
  await expect(table).toContainText("Missed — contact the client");
  await expect(page.getByText(/The ANC contact schedule is not switched on yet|ANC schedule switched on in Administration/)).toBeVisible();
  await views.getByRole("button", { name: /Past EDD/ }).click();
  await expect(table).toContainText("Synthetic Baraka Mother");
  await expect(table).not.toContainText("Synthetic Amani Mother");
  await views.getByRole("button", { name: /Closed/ }).click();
  await expect(page.getByRole("table")).toContainText("Delivered");
});

test("recording an outcome asks for what the outcome needs and closes the pregnancy", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { closes } = await openRegister(page);
  const row = page.getByRole("row", { name: /Synthetic Amani Mother/ });
  await row.getByRole("button", { name: "Record outcome" }).click();
  const form = page.getByRole("form", { name: "Record pregnancy outcome for Synthetic Amani Mother" });
  await expect(form.getByLabel("Date of outcome *")).toBeVisible();
  await form.getByRole("combobox").first().selectOption("LOST_TO_FOLLOW_UP");
  await expect(form.getByLabel("Date of outcome *")).toHaveCount(0);
  await form.getByLabel("Note *").fill("Three tracing calls unanswered");
  await form.getByRole("button", { name: "Close pregnancy" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Outcome recorded" })).toContainText("lost to follow-up");
  expect(closes).toEqual([{ url: expect.stringContaining("/api/anc/episodes/abab0000-2222-4222-8222-000000000001"), body: { outcome: "LOST_TO_FOLLOW_UP", note: "Three tracing calls unanswered" } }]);
});

test("the register fits a phone and hides outcome recording without encounter.write", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRegister(page, ["visit.read", "clinical.summary.read"], true);
  await expect(page.getByText("Synthetic Amani Mother")).toBeVisible();
  await expect(page.getByRole("button", { name: "Record outcome" })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the ANC assessment shows which pregnancy and contact this visit is", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const visit = {
    id: "abab0000-3333-4333-8333-000000000009", visitNumber: "V-ANC", clinic: "ANC", clinicCode: "ANC", status: "AWAITING_CLINICIAN", arrivedAt: "2026-12-06T07:00:00Z", priority: "ROUTINE",
    patient: { ...patient(1, "Synthetic Amani Mother"), estimatedAgeYears: 27, sexAtBirth: "FEMALE", allergies: [] }, triage: null, encounters: [], orders: [], invoice: null,
  };
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: {
    displayName: "Synthetic clinician", facility: { name: "Test clinic", timezone: "Africa/Nairobi" }, permissions: ["visit.read", "encounter.write"], roles: ["CLINICIAN"], mustChangePassword: false,
  } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [visit] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/service-points", route => route.fulfill({ json: { metrics: {} } }));
  await page.route("**/api/service-points?visitId=*", route => route.fulfill({ json: {
    record: null, addenda: { items: [], hasMore: false, limit: 20 }, assessmentRevision: null, relationships: [], encounterStatus: null, readOnly: false, visitStatus: "AWAITING_CLINICIAN",
    ancEpisode: { id: "e1", status: "ACTIVE", openedAt: "2026-08-01T07:00:00Z", openedHere: false, lastMenstrualPeriod: "2026-06-01", estimatedDeliveryDate: "2027-03-08", datingMethod: "LNMP",
      gravida: 2, para: 1, outcome: null, outcomeDate: null, contactNumber: null, contactCount: 3, gestationToday: { weeks: 26, days: 6 } },
  } }));
  await page.goto("/");
  await page.getByRole("button", { name: "Specialty clinics", exact: true }).first().click();
  await page.getByRole("button", { name: /Synthetic Amani Mother/ }).click();
  const banner = page.getByRole("region", { name: "Pregnancy record" });
  await expect(banner).toContainText("Will be ANC contact 4 when this assessment is saved");
  await expect(banner).toContainText("26 weeks 6 days");
  await expect(banner).toContainText("G2 P1");
});
