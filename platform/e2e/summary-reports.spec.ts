import ExcelJS from "exceljs";
import { readFile } from "node:fs/promises";
import { expect, test, type Browser, type Page } from "@playwright/test";

// Real browser/API fixture with synthetic data. Monthly MOH forms (MWEIN_HMIS §12): the facility
// administrator prepares last month's MOH 717 and sends it for review; the medical director approves
// it and downloads the Excel form.
async function login(browser: Browser, email: string, width = 1440, height = 900) {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  await page.goto("/");
  await page.getByLabel("Facility code").fill("MMS"); await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Mwein-E2E-Password-2026!"); await page.getByRole("button", { name: "Sign in securely" }).click();
  await expect(page.getByRole("button", { name: "Home", exact: true })).toBeVisible();
  return page;
}

async function openForms(page: Page, phone = false) {
  if (phone) await page.getByRole("button", { name: "☰ Menu" }).click();
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  const panel = page.getByRole("region", { name: "Monthly MOH forms" });
  await expect(panel).toBeVisible();
  const tab = panel.getByRole("navigation", { name: "Form" }).getByRole("button", { name: "MOH 717" });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-pressed", "true");
  return panel;
}

const status = (page: Page) => page.getByRole("region", { name: "Monthly MOH forms" }).locator(".summaryStatus");

test("last month's MOH 717 is prepared, sent for review, approved by someone else and downloaded", async ({ browser }) => {
  const admin = await login(browser, "facility.admin@example.test");
  const panel = await openForms(admin);
  const start = panel.getByRole("button", { name: /^Start the MOH 717 for / });
  await expect(start.or(status(admin)).first()).toBeVisible();
  if (await start.isVisible()) {
    await start.click();
    await expect(panel.getByRole("status").filter({ hasText: "Report started." })).toBeVisible();
  }
  await expect(status(admin)).toBeVisible();
  if (await status(admin).getByText("Draft", { exact: true }).isVisible()) {
    // Open every section and mark each table "No service", then type in the figures this facility has.
    await admin.evaluate(() => document.querySelectorAll<HTMLDetailsElement>(".summarySection").forEach(section => { section.open = true; }));
    await expect(panel.locator(".fromEmr").first()).toBeVisible();
    await expect(panel.getByText(/How the “From EMR” figures here are counted/).first()).toBeVisible();
    const buttons = panel.getByRole("button", { name: "No service (NS)" });
    for (let index = 0; index < await buttons.count(); index++) await buttons.nth(index).click();
    await panel.getByLabel("A.7 MEDICAL EXAMINATIONS (except p3), Number").fill("2");
    await panel.getByLabel("A.9 DRESSINGS, Number").fill("x");
    await expect(panel.getByText(/1 box has something other than a number, NS or NR/)).toBeVisible();
    await expect(panel.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await panel.getByLabel("A.9 DRESSINGS, Number").fill("5");
    await expect(panel.getByText("Every box is filled.")).toBeVisible();
    await panel.getByRole("button", { name: "Save", exact: true }).click();
    await expect(panel.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await panel.getByRole("button", { name: "Send for review" }).click();
    await expect(status(admin).getByText("Waiting for review")).toBeVisible();
  }
  await expect(panel.getByRole("button", { name: "Approve…" })).toHaveCount(0);

  const director = await login(browser, "medical.director@example.test");
  const reviewPanel = await openForms(director);
  await expect(status(director)).toBeVisible();
  if (await status(director).getByText("Waiting for review").isVisible()) {
    await reviewPanel.getByRole("button", { name: "Approve…" }).click();
    const form = reviewPanel.getByRole("form", { name: "Approve the report" });
    await form.getByLabel("Review note (what you checked)").fill("Synthetic: checked against the outpatient and dressing registers");
    await form.getByRole("button", { name: "Approve", exact: true }).click();
  }
  await expect(status(director).getByText("Approved", { exact: true })).toBeVisible();
  await expect(reviewPanel.getByLabel("A.7 MEDICAL EXAMINATIONS (except p3), Number")).toHaveAttribute("readonly", "");
  const downloading = director.waitForEvent("download");
  await reviewPanel.getByRole("button", { name: "Download Excel" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^MOH717-MMS-\d{4}-\d{2}-rev\d+\.xlsx$/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await readFile(await download.path()));
  const rows: unknown[][] = [];
  workbook.worksheets[0].eachRow(row => rows.push([1, 2, 3].map(column => row.getCell(column).value)));
  expect(rows.some(row => String(row[0]).startsWith("Approved by"))).toBe(true);
  expect(rows.find(row => row[0] === "A.7")?.[2]).toBe(2);
  expect(rows.find(row => row[0] === "B.1.1")?.[2]).toBe("NS");
});

test("the monthly forms panel fits a phone", async ({ browser }) => {
  const page = await login(browser, "medical.director@example.test", 390, 844);
  const panel = await openForms(page, true);
  await expect(panel.getByLabel("Month")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await panel.getByRole("navigation", { name: "Form" }).getByRole("button", { name: "MOH 711" }).click();
  await expect(panel.getByRole("navigation", { name: "Form" }).getByRole("button", { name: "MOH 711" })).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the MOH 711 counts ANC, PNC and growth from the EMR and leaves family planning to type in", async ({ browser }) => {
  const admin = await login(browser, "facility.admin@example.test");
  const panel = await openForms(admin);
  await panel.getByRole("navigation", { name: "Form" }).getByRole("button", { name: "MOH 711" }).click();
  await expect(panel.getByRole("navigation", { name: "Form" }).getByRole("button", { name: "MOH 711" })).toHaveAttribute("aria-pressed", "true");
  const start = panel.getByRole("button", { name: /^Start the MOH 711 for / });
  await expect(start.or(status(admin)).first()).toBeVisible();
  if (await start.isVisible()) {
    await start.click();
    await expect(panel.getByRole("status").filter({ hasText: "Report started." })).toBeVisible();
  }
  await expect(status(admin)).toBeVisible();
  await expect(panel.getByText("Wording to compare with your printed form")).toBeVisible();
  await admin.evaluate(() => document.querySelectorAll<HTMLDetailsElement>(".summarySection").forEach(section => { section.open = true; }));
  await expect(panel.locator("td.fromEmr").filter({ has: admin.getByLabel("1 No. of ANC Clients – New, Total") })).toHaveCount(1);
  await expect(panel.locator("td.fromEmr").filter({ has: admin.getByLabel("2 Pills – Progestin only pills, NEW") })).toHaveCount(0);
  await expect(panel.getByLabel("2 Pills – Progestin only pills, NEW")).toBeVisible();
  await expect(panel.getByLabel("1 No. of 1st ever users of contraceptive, RE-VISITS: not used")).toBeVisible();
});
