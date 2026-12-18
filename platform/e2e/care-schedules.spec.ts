import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("Facility code").fill("MMS"); await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Mwein-E2E-Password-2026!"); await page.getByRole("button", { name: "Sign in securely" }).click();
  await expect(page.getByRole("button", { name: "Home", exact: true })).toBeVisible();
}

async function openSchedules(page: Page, kind: string) {
  await page.getByRole("button", { name: "Administration", exact: true }).click();
  await page.getByRole("button", { name: "Care schedules", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Care schedules", exact: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Schedule kind" }).getByRole("button", { name: kind, exact: true }).click();
}

/** A draft to edit: start one from the standard layout, or copy the version that is on. */
async function ensureDraft(page: Page) {
  const draft = page.getByText("Draft — not used until switched on.");
  const start = page.getByRole("button", { name: "Start a draft from the standard layout" });
  const copy = page.getByRole("button", { name: /^Make a new draft from version \d+$/ });
  await expect(draft.or(start).or(copy).first()).toBeVisible();
  if (await draft.isVisible()) return;
  await (await start.isVisible() ? start : copy).click();
  await expect(draft).toBeVisible();
}

test("a clinical-safety administrator edits the postnatal draft and switches it on", async ({ page }) => {
  await login(page, "medical.director@example.test");
  await openSchedules(page, "Postnatal contacts");
  await ensureDraft(page);
  await expect(page.getByLabel("Row 1 name")).toHaveValue(/48 hours/);
  // Switching on is held back until the edit is saved.
  // A note unique to this run, so the edit is a change even when the test runs again.
  const note = `Synthetic test: checked by the E2E team (${Date.now()})`;
  await page.getByLabel("Row 4 note").fill(note);
  await expect(page.getByRole("button", { name: "Switch on…" })).toBeDisabled();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await expect(page.getByLabel("Row 4 note")).toHaveValue(note);

  await page.getByRole("button", { name: "Switch on…" }).click();
  const form = page.getByRole("form", { name: "Switch the schedule on" });
  await form.getByLabel(/Who checked it/).fill("Synthetic E2E check against the facility's postnatal guideline");
  await form.getByLabel(/I confirm this schedule has been clinically checked/).check();
  await form.getByRole("button", { name: /^Switch on version \d+$/ }).click();
  await expect(page.getByText("Postnatal contacts schedule switched on.")).toBeVisible();
  await expect(page.getByText(/^Switched on: version \d+$/)).toBeVisible();
  await expect(page.getByText("Draft — not used until switched on.")).toHaveCount(0);

  await page.getByRole("button", { name: "Postnatal register", exact: true }).click();
  await expect(page.getByText(/scheduled contact comes from the postnatal schedule switched on in Administration/)).toBeVisible();
});

test("the immunization draft lists vaccine doses and refuses an invalid row on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "medical.director@example.test");
  await page.getByRole("button", { name: "☰ Menu" }).click();
  await openSchedules(page, "Immunization");
  await ensureDraft(page);
  await expect(page.getByLabel("Row 1 vaccine code")).toHaveValue("BCG");
  await page.getByLabel("Row 1 due day").fill("400");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("region", { name: "Care schedules" }).getByRole("alert")).toContainText("Row 1: the window cannot end before the due day");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(392);
});

test("staff without clinical-safety rights do not see care schedules", async ({ page }) => {
  await login(page, "clinician@example.test");
  const admin = page.getByRole("button", { name: "Administration", exact: true });
  if (await admin.count()) { await admin.click(); }
  await expect(page.getByRole("button", { name: "Care schedules", exact: true })).toHaveCount(0);
});
