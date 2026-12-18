import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

// Real browser/API fixture with synthetic data. Child Welfare (MWEIN_HMIS §7): a clinician gives a
// due dose with its batch, records growth, and finds the child in the child welfare register.
const isoDay = (offset: number) => { const day = new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" })}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + offset); return day.toISOString().slice(0, 10); };

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Email", { exact: true }).fill("admin@mwein.local");
  await page.getByLabel("Password", { exact: true }).fill("Mwein-E2E-Password-2026!");
  await page.getByRole("button", { name: "Sign in securely" }).click();
  await expect(page.getByRole("button", { name: "Specialty clinics", exact: true }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

/** Opens the clinic with a synthetic price and switches the draft schedule on, if not done yet; checks in a 50-day-old baby. */
async function babyAtChildWelfare(page: Page, familyName: string) {
  return page.evaluate(async ({ familyName, dateOfBirth }) => {
    const call = async (url: string, method = "GET", data?: object) => {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: data ? JSON.stringify(data) : undefined });
      const body = await response.json().catch(() => ({}));
      return { status: response.status, body };
    };
    const must = async (url: string, method: string, data?: object) => {
      const result = await call(url, method, data);
      if (result.status >= 300) throw new Error(`Synthetic setup failed: ${method} ${url} ${result.status} ${JSON.stringify(result.body)}`);
      return result.body;
    };
    const clinics = await must("/api/clinics", "GET");
    if (!clinics.clinics.find((clinic: { code: string; active: boolean }) => clinic.code === "CWC")?.active) {
      const priced = await call("/api/catalog", "POST", { category: "PROCEDURE", code: "CONSULT-CWC", name: "Child welfare consultation (synthetic price)", unitPrice: 100, active: true });
      if (priced.status >= 300 && priced.status !== 409) throw new Error(`Synthetic price failed: ${priced.status} ${JSON.stringify(priced.body)}`);
      await must("/api/clinics/CWC", "PATCH", { active: true, reason: "Synthetic: child welfare clinic priced for the browser test" });
    }
    const listed = await must("/api/care-schedules?kind=IMMUNIZATION", "GET");
    if (!listed.schedules.some((item: { status: string }) => item.status === "ACTIVE")) {
      const draft = listed.schedules.find((item: { status: string }) => item.status === "DRAFT") ?? (await must("/api/care-schedules", "POST", { kind: "IMMUNIZATION" })).schedule;
      await must(`/api/care-schedules/${draft.id}/activate`, "POST", { approvalNote: "Synthetic: switched on for the browser test", confirm: true });
    }
    const { patient } = await must("/api/patients", "POST", { givenName: "Baby", familyName, dateOfBirth, sexAtBirth: "FEMALE", phone: "+254700099078", county: "Nairobi", subcounty: "Westlands", treatmentConsent: true, electronicRecordConsent: true, messagingConsent: false });
    await must("/api/visits", "POST", { patientId: patient.id, clinic: "Child Welfare", priority: "ROUTINE", visitType: "WALK_IN" });
    return patient.id as string;
  }, { familyName, dateOfBirth: isoDay(-50) });
}

for (const phone of [false, true]) test(`a clinician gives a due dose, records growth and finds the child in the register${phone ? " on a phone" : ""}`, async ({ page }) => {
  await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await signIn(page);
  const familyName = `Cwc-${randomUUID().slice(0, 8)}`;
  await babyAtChildWelfare(page, familyName);
  await page.reload();
  if (phone) await page.getByRole("button", { name: "☰ Menu" }).click();
  await page.getByRole("button", { name: "Specialty clinics", exact: true }).first().click();
  await page.getByRole("region", { name: "Clinical service points" }).getByRole("button", { name: /^Child welfare\b/ }).click();
  await page.getByLabel("Find patient in this queue").fill(familyName);
  await page.getByRole("button", { name: new RegExp(familyName) }).click();

  const panel = page.getByRole("region", { name: "Immunization and growth" });
  const penta = panel.getByRole("row", { name: /DPT-HepB-Hib \(pentavalent\) dose 1/ });
  await expect(penta).toContainText("Due");
  await expect(panel.getByRole("row", { name: /Oral polio vaccine \(birth dose\)/ })).toContainText("Overdue");
  await penta.getByRole("button", { name: "Give DPT-HepB-Hib (pentavalent) dose 1" }).click();
  const form = panel.getByRole("form", { name: "Give a dose" });
  await expect(form.getByLabel("Site")).toHaveValue("Left thigh (anterolateral)");
  await form.getByLabel("Batch / lot number *").fill("SYN-PENTA-BROWSER");
  await form.getByLabel("Batch expiry *").fill(isoDay(120));
  await form.getByRole("button", { name: "Save dose given" }).click();
  await expect(panel.getByRole("status").filter({ hasText: "recorded as given today" })).toBeVisible();
  await expect(penta).toContainText("Given");

  const growth = panel.getByRole("form", { name: "Growth measurements" });
  await growth.getByLabel("Weight (kg)").fill("4.6");
  await growth.getByLabel("Length / height (cm)").fill("56");
  await growth.getByRole("button", { name: "Save growth" }).click();
  await expect(panel.getByRole("status").filter({ hasText: "Growth measurements saved" })).toBeVisible();
  await expect(panel.getByRole("table", { name: "Recent measurements" })).toContainText("4.6 kg");
  await expect(growth.getByRole("button", { name: "Update growth" })).toBeVisible();

  if (phone) await page.getByRole("button", { name: "☰ Menu" }).click();
  await page.getByRole("button", { name: "Child welfare register", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Child welfare register", level: 1 })).toBeVisible();
  await page.getByRole("navigation", { name: "Child welfare register views" }).getByRole("button", { name: /Overdue/ }).click();
  const row = page.getByRole("row", { name: new RegExp(familyName) });
  await expect(row).toContainText("Oral polio vaccine (birth dose)");
  await expect(row).toContainText("4.6 kg");
  if (phone) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
