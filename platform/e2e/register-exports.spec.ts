import ExcelJS from "exceljs";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

// Real browser/API fixture with synthetic data. Register exports (MWEIN_HMIS §12): the medical
// director edits the postnatal register's draft layout, verifies it and downloads the register.
async function login(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("Facility code").fill("MMS"); await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Mwein-E2E-Password-2026!"); await page.getByRole("button", { name: "Sign in securely" }).click();
  await expect(page.getByRole("button", { name: "Home", exact: true })).toBeVisible();
}

async function openRegister(page: Page, register: string, phone = false) {
  if (phone) await page.getByRole("button", { name: "☰ Menu" }).click();
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  const panel = page.getByRole("region", { name: "Register exports" });
  await expect(panel).toBeVisible();
  await panel.getByRole("navigation", { name: "Register" }).getByRole("button", { name: register, exact: true }).click();
  return panel;
}

/** A draft to edit: start one from the standard layout, or copy the verified version. */
async function ensureDraft(page: Page) {
  const panel = page.getByRole("region", { name: "Register exports" });
  const draft = panel.getByRole("note").filter({ hasText: "Draft layout." });
  const start = panel.getByRole("button", { name: "Start a draft from the standard layout" });
  const copy = panel.getByRole("button", { name: /^Make a new draft from version \d+$/ });
  await expect(draft.or(start).or(copy).first()).toBeVisible();
  if (await draft.isVisible()) return;
  await (await start.isVisible() ? start : copy).click();
  await expect(draft).toBeVisible();
}

test("the medical director edits and verifies the postnatal register layout, then downloads the register", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, "medical.director@example.test");
  const panel = await openRegister(page, "Postnatal register");
  await ensureDraft(page);
  // A heading unique to this run, so the edit is a change even when the test runs again.
  const heading = `PNC No. (${Date.now() % 100000})`;
  await panel.getByLabel("Column 3 heading").fill(heading);
  await expect(panel.getByRole("button", { name: "Verify against the printed register…" })).toBeDisabled();
  await panel.getByRole("button", { name: "Save draft layout" }).click();
  await expect(panel.getByRole("status").filter({ hasText: "Draft layout saved." })).toBeVisible();
  await panel.getByRole("button", { name: "Verify against the printed register…" }).click();
  const form = panel.getByRole("form", { name: "Verify the layout" });
  await form.getByLabel(/Who compared it/).fill("Synthetic test: compared with the printed postnatal register by the E2E team");
  await form.getByRole("button", { name: /^Verify version \d+$/ }).click();
  await expect(form.getByText(/I confirm/)).toBeVisible();
  await form.getByLabel(/I confirm the columns/).check();
  await form.getByRole("button", { name: /^Verify version \d+$/ }).click();
  await expect(panel.getByRole("status").filter({ hasText: /Layout version \d+ verified/ })).toBeVisible();
  await expect(panel.getByText(/^Verified: version \d+/)).toBeVisible();

  const downloadForm = panel.getByRole("form", { name: "Download the Postnatal register" });
  const downloading = page.waitForEvent("download");
  await downloadForm.getByRole("button", { name: "Download Excel" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^Postnatal-register-MMS-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}\.xlsx$/);
  await expect(downloadForm.getByRole("status")).toContainText("row(s)");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await readFile(await download.path()));
  const sheet = workbook.worksheets[0];
  expect(String(sheet.getCell("A2").value)).toMatch(/verified by MMS medical director/);
  expect((sheet.getRow(4).values as unknown[]).slice(1)).toContain(heading);
});

test("staff without clinical record access cannot download a register, and the panel fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "facility.admin@example.test");
  const panel = await openRegister(page, "ANC register (MOH 405)", true);
  await expect(panel.getByText("Downloading a register needs clinical report and clinical record access.")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Download Excel" })).toHaveCount(0);
  // The administrator prepares layouts but does not verify them.
  await expect(panel.getByRole("heading", { name: "Column layout" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Verify against the printed register…" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
