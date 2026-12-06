import { expect, test, type Browser, type Page } from "@playwright/test";

async function login(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/");
  await page.getByLabel("Facility code").fill("MMS"); await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("Mwein-E2E-Password-2026!"); await page.getByRole("button", { name: "Sign in securely" }).click();
  await expect(page.getByRole("button", { name: "Home", exact: true })).toBeVisible();
  return page;
}

async function openClinics(page: Page) {
  await page.getByRole("button", { name: "Administration", exact: true }).click();
  await page.getByRole("button", { name: "Clinics", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Clinics", exact: true })).toBeVisible();
}

async function setOpen(page: Page, clinic: string, open: boolean, reason: string) {
  const row = page.getByRole("listitem", { name: `${clinic} clinic` });
  await row.getByRole("button", { name: "Edit" }).click();
  const form = page.getByRole("form", { name: `Edit ${clinic}` });
  await form.getByLabel("Open for check-in").setChecked(open);
  await form.getByLabel("Reason for the change *").fill(reason);
  await form.getByRole("button", { name: "Save clinic" }).click();
  await expect(row.getByText(open ? "Open" : "Closed", { exact: true })).toBeVisible();
}

test("administrators see the clinic registry and closed clinics leave check-in", async ({ browser }) => {
  const admin = await login(browser, "facility.admin@example.test");
  await openClinics(admin);
  const opd = admin.getByRole("listitem", { name: "General Outpatient Clinic clinic" });
  await expect(opd).toContainText("OPD"); await expect(opd).toContainText("24 hours"); await expect(opd).toContainText("CONSULT-OUTPATIENT");
  await expect(opd.getByText("Open", { exact: true })).toBeVisible();
  for (const name of ["Child Welfare and Immunization", "Non-Communicable Diseases"])
    await expect(admin.getByRole("listitem", { name: `${name} clinic` }).getByText("Module not built")).toBeVisible();
  // Family Planning is registered closed with its charging rule; an administrator opens it.
  const fp = admin.getByRole("listitem", { name: "Family Planning clinic" });
  await expect(fp.getByText("Closed", { exact: true })).toBeVisible();
  await expect(fp).toContainText("Charged only when a clinician adds it");
  await expect(admin.getByRole("listitem", { name: "Diabetes Mellitus clinic" })).toContainText("part of NCD");

  const emergency = admin.getByRole("listitem", { name: "Emergency clinic" });
  await emergency.getByRole("button", { name: "Edit" }).click();
  await expect(admin.getByRole("form", { name: "Edit Emergency" }).getByLabel("Open for check-in")).toBeDisabled();
  await admin.getByRole("form", { name: "Edit Emergency" }).getByRole("button", { name: "Cancel" }).click();

  const cwc = admin.getByRole("listitem", { name: "Child Welfare and Immunization clinic" });
  await cwc.getByRole("button", { name: "Edit" }).click();
  const cwcForm = admin.getByRole("form", { name: "Edit Child Welfare and Immunization" });
  await cwcForm.getByLabel("Open for check-in").check(); await cwcForm.getByLabel("Reason for the change *").fill("Trying to open early");
  await cwcForm.getByRole("button", { name: "Save clinic" }).click();
  await expect(admin.getByRole("alert").filter({ hasText: "not built yet" })).toBeVisible();
  await cwcForm.getByRole("button", { name: "Cancel" }).click();

  await setOpen(admin, "Paediatrics", false, "Synthetic: paediatrician on leave");
  const reception = await login(browser, "reception@example.test");
  await reception.getByRole("button", { name: "Patient check-in", exact: true }).click();
  const clinic = reception.getByLabel("Clinic *");
  await expect(clinic.locator("option", { hasText: "Outpatient" })).toHaveCount(1);
  await expect(clinic.locator("option", { hasText: "Paediatrics" })).toHaveCount(0);

  await setOpen(admin, "Paediatrics", true, "Synthetic: paediatrician back");
  await reception.reload();
  await reception.getByRole("button", { name: "Patient check-in", exact: true }).click();
  await expect(reception.getByLabel("Clinic *").locator("option", { hasText: "Paediatrics" })).toHaveCount(1);
});

test("the registry is readable at phone width", async ({ browser }) => {
  const admin = await login(browser, "facility.admin@example.test");
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.getByRole("button", { name: /menu/i }).first().click().catch(() => undefined);
  await openClinics(admin);
  const opd = admin.getByRole("listitem", { name: "General Outpatient Clinic clinic" });
  await expect(opd).toBeVisible();
  const box = (await opd.boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(390);
});
