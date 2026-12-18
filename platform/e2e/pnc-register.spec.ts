import { expect, test, type Page } from "@playwright/test";

const person = (n: string, name: string) => ({ id: `cdcd0000-1111-4111-8111-0000000000${n}`, patientNumber: `P-PNC-${n}`, fullName: name });
const mother = person("01", "Synthetic Wanjiru Mother");
const baby = person("02", "Synthetic Baby Wanjiru");
const register = (view: string) => ({
  today: "2026-12-06", view,
  summary: { deliveries: 2, babiesToLink: 1, noPncContact: 1, overdue: 1 },
  deliveries: view === "deliveries" ? [
    { id: "cdcd0000-2222-4222-8222-000000000001", mother, deliveryDate: "2026-11-28", daysSinceDelivery: 8, deliveryMode: "CAESAREAN", deliveryPlace: "OTHER_HEALTH_FACILITY",
      liveBirths: 2, stillbirths: 0, newborns: [baby], babiesToLink: 1, pncContacts: 2, lastContact: "2026-12-01", nextContact: "2026-12-05", overdue: true },
    { id: "cdcd0000-2222-4222-8222-000000000002", mother: person("03", "Synthetic Akinyi Mother"), deliveryDate: "2026-12-04", daysSinceDelivery: 2, deliveryMode: "SPONTANEOUS_VAGINAL", deliveryPlace: "HOME",
      liveBirths: 1, stillbirths: 0, newborns: [person("04", "Synthetic Baby Akinyi")], babiesToLink: 0, pncContacts: 0, lastContact: null, nextContact: null, overdue: false },
  ] : [],
  visits: view === "visits" ? [
    { id: "r1", visitId: "v1", visitNumber: "V-1", date: "2026-12-01", patient: baby, reviewType: "Newborn review", deliveryDate: "2026-11-28", deliverySource: "LINKED", daysPostpartum: 3, mother, riskLevel: "ROUTINE", nextContact: "2026-12-10" },
    { id: "r2", visitId: "v2", visitNumber: "V-2", date: "2026-12-02", patient: person("09", "Synthetic Elsewhere Mother"), reviewType: "Mother postnatal review", deliveryDate: "2026-11-20", deliverySource: "RECORDED_AT_VISIT", daysPostpartum: 12, mother: null, riskLevel: "HIGH", nextContact: null },
  ] : [],
  truncated: false,
});

async function openRegister(page: Page, { phone = false, permissions = ["visit.read", "patient.read", "encounter.write", "clinical.summary.read"] } = {}) {
  const links: unknown[] = [];
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: {
    displayName: "Synthetic clinician", facility: { name: "Test clinic", timezone: "Africa/Nairobi" }, permissions, roles: ["CLINICIAN"], mustChangePassword: false,
  } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/pnc/register?*", route => route.fulfill({ json: register(new URL(route.request().url()).searchParams.get("view") || "deliveries") }));
  await page.route("**/api/patients?q=*", route => route.fulfill({ json: { patients: [baby, { ...person("05", "Synthetic Baby Twin"), dateOfBirth: "2026-11-28" }] } }));
  await page.route("**/api/anc/episodes/*/newborns", route => {
    links.push({ url: route.request().url(), body: JSON.parse(route.request().postData() || "{}") });
    return route.fulfill({ status: 201, json: { newborn: person("05", "Synthetic Baby Twin"), alreadyLinked: false } });
  });
  await page.goto("/");
  if (phone) await page.getByRole("button", { name: "☰ Menu" }).click();
  await page.getByRole("button", { name: "Postnatal register", exact: true }).click();
  return { links };
}

test("the postnatal register lists deliveries with babies, contacts and what is missing", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRegister(page);
  await expect(page.getByRole("heading", { name: "Postnatal register", level: 1 })).toBeVisible();
  const row = page.getByRole("row", { name: /Synthetic Wanjiru Mother/ });
  await expect(row).toContainText("Caesarean section");
  await expect(row).toContainText("Another health facility");
  await expect(row).toContainText("Synthetic Baby Wanjiru");
  await expect(row).toContainText("1 to link");
  await expect(row).toContainText("missed");
  await expect(page.getByRole("row", { name: /Synthetic Akinyi Mother/ })).toContainText("No postnatal contact yet");
  await expect(page.getByText(/The postnatal contact schedule is not switched on yet|postnatal schedule switched on in Administration/)).toBeVisible();
});

test("a clinician links the second twin's record from the register", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { links } = await openRegister(page);
  await page.getByRole("row", { name: /Synthetic Wanjiru Mother/ }).getByRole("button", { name: "Link baby's record" }).click();
  const group = page.getByRole("group", { name: "Link a baby to Synthetic Wanjiru Mother's delivery" });
  await group.getByLabel("Find the baby's patient record").fill("Synthetic Baby");
  await expect(group.getByRole("button", { name: /Link Synthetic Baby Wanjiru/ })).toHaveCount(0);
  await group.getByRole("button", { name: /Link Synthetic Baby Twin/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "is linked to" })).toContainText("Synthetic Baby Twin is linked to Synthetic Wanjiru Mother's delivery");
  expect(links).toEqual([{ url: expect.stringContaining("/api/anc/episodes/cdcd0000-2222-4222-8222-000000000001/newborns"), body: { newbornPatientId: "cdcd0000-1111-4111-8111-000000000005" } }]);
});

test("postnatal attendances show linked and recorded delivery dates, and fit a phone without linking for read-only users", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRegister(page, { phone: true, permissions: ["visit.read", "clinical.summary.read"] });
  await expect(page.getByRole("button", { name: "Link baby's record" })).toHaveCount(0);
  await page.getByRole("button", { name: /Postnatal attendances/ }).click();
  await expect(page.getByText("Day 3 at this visit · linked delivery")).toBeVisible();
  await expect(page.getByText("Day 12 at this visit · date recorded at the visit")).toBeVisible();
  await expect(page.getByText("Mother: Synthetic Wanjiru Mother")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("a postnatal assessment shows the delivery and starts with its date", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const visit = {
    id: "cdcd0000-3333-4333-8333-000000000009", visitNumber: "V-PNC", clinic: "MCH / PNC", clinicCode: "PNC", status: "AWAITING_CLINICIAN", arrivedAt: "2026-12-06T07:00:00Z", priority: "ROUTINE",
    patient: { ...baby, estimatedAgeYears: 0, sexAtBirth: "FEMALE", allergies: [] }, triage: null, encounters: [], orders: [], invoice: null,
  };
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: {
    displayName: "Synthetic clinician", facility: { name: "Test clinic", timezone: "Africa/Nairobi" }, permissions: ["visit.read", "encounter.write"], roles: ["CLINICIAN"], mustChangePassword: false,
  } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [visit] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/service-points", route => route.fulfill({ json: { metrics: {} } }));
  await page.route("**/api/service-points?visitId=*", route => route.fulfill({ json: {
    record: null, addenda: { items: [], hasMore: false, limit: 20 }, assessmentRevision: null, relationships: [], encounterStatus: null, readOnly: false, visitStatus: "AWAITING_CLINICIAN",
    pncContext: { episodeId: "e1", role: "NEWBORN", deliveryDate: "2026-11-28", daysSinceDelivery: 8, deliveryMode: "CAESAREAN", deliveryPlace: "OTHER_HEALTH_FACILITY",
      liveBirths: 2, stillbirths: 0, mother, newborns: [baby], contactNumber: null, contactCount: 1 },
  } }));
  await page.goto("/");
  await page.getByRole("button", { name: "Specialty clinics", exact: true }).first().click();
  await page.getByRole("region", { name: "Clinical service points" }).getByRole("button", { name: /MCH \/ PNC/ }).first().click();
  await page.getByRole("button", { name: /Synthetic Baby Wanjiru/ }).click();
  const banner = page.getByRole("region", { name: "Delivery record" });
  await expect(banner).toContainText("Will be postnatal contact 2 when a postnatal review is saved");
  await expect(banner).toContainText("day 8");
  await expect(banner).toContainText("Caesarean section");
  await expect(banner).toContainText("Synthetic Wanjiru Mother");
  await expect(page.getByLabel("Delivery date")).toHaveValue("2026-11-28");
});

test("recording a delivery asks for mode, place and births", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const closes: unknown[] = [];
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: {
    displayName: "Synthetic clinician", facility: { name: "Test clinic", timezone: "Africa/Nairobi" }, permissions: ["visit.read", "encounter.write", "clinical.summary.read"], roles: ["CLINICIAN"], mustChangePassword: false,
  } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/anc/register?*", route => route.fulfill({ json: { today: "2026-12-06", view: "active", summary: { active: 1, highRisk: 0, overdue: 0, pastEdd: 1 }, closed: [], truncated: false, episodes: [
    { id: "cdcd0000-2222-4222-8222-000000000009", patient: mother, registeredOn: "2026-04-01", estimatedDeliveryDate: "2026-12-01", gestationToday: { weeks: 40, days: 5 }, gravida: 1, para: 0,
      contacts: 6, lastContact: "2026-11-20", lastVisitId: "v", latestRisk: "ROUTINE", nextContact: null, flags: { highRisk: false, overdue: false, pastEdd: true, noFollowUp: true } }] } }));
  await page.route("**/api/anc/episodes/*", route => { closes.push(JSON.parse(route.request().postData() || "{}")); return route.fulfill({ json: { episode: { id: "x" } } }); });
  await page.goto("/");
  await page.getByRole("button", { name: "ANC register", exact: true }).click();
  await page.getByRole("row", { name: /Synthetic Wanjiru Mother/ }).getByRole("button", { name: "Record outcome" }).click();
  const form = page.getByRole("form", { name: "Record pregnancy outcome for Synthetic Wanjiru Mother" });
  await form.getByLabel("Date of outcome *").fill("2026-12-03");
  await form.getByLabel("Mode of delivery *").selectOption("CAESAREAN");
  await form.getByLabel("Place of delivery *").selectOption("THIS_FACILITY");
  await form.getByLabel("Live births *").fill("2");
  await form.getByRole("button", { name: "Close pregnancy" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Outcome recorded" })).toBeVisible();
  expect(closes).toEqual([{ outcome: "DELIVERED", outcomeDate: "2026-12-03", delivery: { mode: "CAESAREAN", place: "THIS_FACILITY", liveBirths: 2, stillbirths: 0 } }]);
});

for (const phone of [false, true]) test(`a mother with no ANC here has her delivery recorded from her postnatal visit${phone ? " on a phone" : ""}`, async ({ page }) => {
  await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const visit = {
    id: "cdcd0000-3333-4333-8333-000000000019", visitNumber: "V-PNC-2", clinic: "MCH / PNC", clinicCode: "PNC", status: "AWAITING_CLINICIAN", arrivedAt: "2026-12-06T07:00:00Z", priority: "ROUTINE",
    patient: { ...person("21", "Synthetic Elsewhere Mother"), estimatedAgeYears: 27, sexAtBirth: "FEMALE", allergies: [] }, triage: null, encounters: [], orders: [], invoice: null,
  };
  const posts: unknown[] = [];
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: {
    displayName: "Synthetic clinician", facility: { name: "Test clinic", timezone: "Africa/Nairobi" }, permissions: ["visit.read", "encounter.write"], roles: ["CLINICIAN"], mustChangePassword: false,
  } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [visit] } }));
  await page.route("**/api/queues", route => route.fulfill({ json: { entries: [], controls: [], history: [] } }));
  await page.route("**/api/service-points", route => route.fulfill({ json: { metrics: {} } }));
  await page.route("**/api/service-points?visitId=*", route => route.fulfill({ json: {
    record: null, addenda: { items: [], hasMore: false, limit: 20 }, assessmentRevision: null, relationships: [], encounterStatus: null, readOnly: false, visitStatus: "AWAITING_CLINICIAN", pncContext: null,
  } }));
  await page.route("**/api/pnc/deliveries", route => {
    posts.push(JSON.parse(route.request().postData() || "{}"));
    return route.fulfill({ status: 201, json: { episodeId: "e9", pncContext: { episodeId: "e9", source: "DELIVERY_RECORD", role: "MOTHER", deliveryDate: "2026-11-30", daysSinceDelivery: 6,
      deliveryMode: "SPONTANEOUS_VAGINAL", deliveryPlace: "HOME", liveBirths: 1, stillbirths: 0, mother: person("21", "Synthetic Elsewhere Mother"), newborns: [], contactNumber: null, contactCount: 0 } } });
  });
  await page.goto("/");
  if (phone) await page.getByRole("button", { name: "☰ Menu" }).click();
  await page.getByRole("button", { name: "Specialty clinics", exact: true }).first().click();
  await page.getByRole("region", { name: "Clinical service points" }).getByRole("button", { name: /MCH \/ PNC/ }).first().click();
  await page.getByRole("button", { name: /Synthetic Elsewhere Mother/ }).click();
  const banner = page.getByRole("region", { name: "Delivery record" });
  await expect(banner).toContainText("No delivery recorded here");
  await banner.getByRole("button", { name: "Record the delivery" }).click();
  const form = banner.getByRole("form", { name: "Record the delivery" });
  await form.getByLabel("Delivery date *").fill("2026-11-30");
  await form.getByLabel("Mode of delivery *").selectOption("SPONTANEOUS_VAGINAL");
  await form.getByLabel("Place of delivery *").selectOption("HOME");
  if (phone) expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await form.getByRole("button", { name: "Save delivery" }).click();
  await expect(banner).toContainText("Will be postnatal contact 1 when a postnatal review is saved");
  await expect(banner).toContainText("day 6");
  await expect(banner).toContainText("Spontaneous vaginal");
  expect(posts).toEqual([{ visitId: visit.id, deliveryDate: "2026-11-30", delivery: { mode: "SPONTANEOUS_VAGINAL", place: "HOME", liveBirths: 1, stillbirths: 0 } }]);
  await expect(page.getByRole("status").filter({ hasText: "Delivery recorded for Synthetic Elsewhere Mother" })).toBeVisible();
  await expect(page.getByLabel("Delivery date", { exact: true })).toHaveValue("2026-11-30");
});

test("a delivery recorded at a postnatal visit is marked in the register", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openRegister(page);
  // Routes registered later take precedence over openRegister's.
  await page.route("**/api/pnc/register?*", route => route.fulfill({ json: { ...register("deliveries"), deliveries: register("deliveries").deliveries.map((row, index) => index === 1 ? { ...row, source: "DELIVERY_RECORD" } : row) } }));
  await page.getByRole("button", { name: "Refresh register" }).click();
  await expect(page.getByRole("row", { name: /Synthetic Akinyi Mother/ })).toContainText("Recorded at a postnatal visit (no ANC here)");
  await expect(page.getByRole("row", { name: /Synthetic Wanjiru Mother/ })).not.toContainText("Recorded at a postnatal visit");
});
