import { expect, test, type Page } from "@playwright/test";

const password = "Mwein-E2E-Password-2026!";

async function login(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("Facility code").fill("MMS");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in securely" }).click();
}

test("renders the tenant-aware staff sign-in", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByLabel("Facility code")).toHaveValue("MMS");
  await expect(page.getByText("Authorised facility staff only. All access is recorded.")).toBeVisible();
});

test("requires a temporary password replacement before opening records", async ({ page }) => {
  await login(page, "temporary@example.test");
  await expect(page.getByRole("heading", { name: "Choose your permanent password" })).toBeVisible();
  await expect(page.getByText("Replace it before opening patient records.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Change password" })).toBeVisible();
});

test("loads administration and production release gates after authentication", async ({ page }) => {
  await login(page, "admin@mwein.local");
  await expect(page.getByRole("heading", { name: "My work now" })).toBeVisible();
  await page.getByRole("button", { name: "Administration", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Facility control centre" })).toBeVisible();
  await page.getByRole("button", { name: "Release gates" }).click();
  await expect(page.getByRole("heading", { name: "Production release gates" })).toBeVisible();
  await expect(page.getByText("0/13")).toBeVisible();
  await expect(page.getByText("Workforce MFA", { exact: true })).toBeVisible();
});

test("keeps a system-administrator-only account in administration", async ({ page }) => {
  await login(page, "system.only@example.test");
  await expect(page.getByRole("button", { name: "Administration", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Registration" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Consultation" })).toHaveCount(0);
  await expect(page.getByRole("searchbox", { name: "Find a patient anywhere" })).toHaveCount(0);
});

test("starts triage with blank measured observations and an explicit concern", async ({ page }) => {
  await login(page, "admin@mwein.local");
  await page.getByRole("button", { name: "Registration" }).click();
  await page.getByLabel("First name *").fill("Browser");
  await page.getByLabel("Surname *").fill("Triage Check");
  await page.getByLabel("Estimated age").fill("30");
  await page.getByLabel("Sex at birth *").selectOption("FEMALE");
  await page.getByLabel("Phone *").fill("+254700654321");
  await page.getByLabel("County *", { exact: true }).fill("Busia");
  await page.getByLabel("Subcounty *").fill("Teso North");
  await page.getByLabel("Consent to treatment *").check();
  await page.getByLabel("Consent to electronic record *").check();
  await page.getByRole("button", { name: "Register patient and continue" }).click();
  await page.getByRole("button", { name: "Check in patient" }).click();

  await expect(page.getByLabel("Temperature °C")).toHaveValue("");
  await expect(page.getByLabel("Consciousness")).toHaveValue("");
  await expect(page.getByRole("group", { name: "Triage category *" }).getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(page.getByLabel("Presenting concern / immediate red flag *")).toBeVisible();
  await expect(page.getByText("No normal observations are prefilled.")).toBeVisible();
  await page.getByLabel("Pregnancy status").selectOption("PREGNANT");
  await page.getByLabel("LNMP — first day of last normal menstrual period").fill("2026-01-01");
  await expect(page.getByLabel("Estimated delivery date")).toHaveValue("2026-10-08");
  await expect(page.getByLabel("Gestational age today")).toHaveValue(/\d+ weeks [0-6] days/);
  // The category is four large colour-coded choices; one tap selects, and the choice is what is sent.
  const categories = page.getByRole("group", { name: "Triage category *" });
  await expect(categories.getByRole("radio")).toHaveCount(4);
  for (const choice of await categories.locator("label").all()) expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await categories.getByText("Red · Emergency").click();
  await expect(categories.getByRole("radio", { name: "Red · Emergency" })).toBeChecked();
  await page.getByLabel("Presenting concern / immediate red flag *").fill("Synthetic difficulty breathing");
  for (const [label, value] of [["Temperature °C", "37"], ["Pulse /min", "90"], ["Respirations /min", "20"], ["BP systolic", "120"], ["BP diastolic", "80"], ["SpO₂ %", "97"], ["Weight kg", "60"], ["Pain /10", "3"]]) await page.getByLabel(label).fill(value);
  await page.getByLabel("Consciousness").selectOption("ALERT");
  const saved = page.waitForRequest(request => /\/api\/visits\/[^/]+\/triage$/.test(request.url()) && request.method() === "POST");
  await page.getByRole("button", { name: "Complete triage" }).click();
  expect((await saved).postDataJSON().triageCategory).toBe("EMERGENCY");
});

test("cancels an undelivered visit with a documented SHA benefit outcome", async ({ page }) => {
  await login(page, "admin@mwein.local");
  await page.getByRole("button", { name: "Registration" }).click();
  await page.getByLabel("First name *").fill("Browser");
  await page.getByLabel("Surname *").fill("Cancellation Check");
  await page.getByLabel("Estimated age").fill("41");
  await page.getByLabel("Sex at birth *").selectOption("MALE");
  await page.getByLabel("Phone *").fill("+254700654399");
  await page.getByLabel("County *", { exact: true }).fill("Busia");
  await page.getByLabel("Subcounty *").fill("Teso North");
  await page.getByLabel("Consent to treatment *").check();
  await page.getByLabel("Consent to electronic record *").check();
  await page.getByRole("button", { name: "Register patient and continue" }).click();
  await page.getByRole("button", { name: "Check in patient" }).click();

  await page.getByText("Cancel this visit", { exact: true }).click();
  await page.getByLabel("Cancellation reason").selectOption("SHA_BENEFIT_OR_ELIGIBILITY");
  await expect(page.getByText("must not delay emergency assessment or stabilisation")).toBeVisible();
  await page.getByLabel("SHA outcome").selectOption("BENEFIT_NOT_COVERED");
  await page.getByLabel("SHA check / verification reference").fill("BROWSER-SHA-CHECK-001");
  await page.getByLabel("Cancellation explanation").fill("Routine benefit was unavailable; alternatives and next steps were explained.");
  const cancellationResponse = page.waitForResponse(response => response.request().method() === "POST" && /\/api\/visits\/[^/]+\/cancel$/.test(response.url()));
  await page.getByRole("button", { name: "Confirm cancellation" }).click();
  const cancelled = await cancellationResponse;
  expect(cancelled.status()).toBe(200);
  expect(await cancelled.json()).toMatchObject({ visit: { status: "CANCELLED" }, cancellation: { reasonCode: "SHA_BENEFIT_OR_ELIGIBILITY", shaOutcome: "BENEFIT_NOT_COVERED", shaEligibilityReference: "BROWSER-SHA-CHECK-001" } });
  await expect(page.getByText(/was cancelled with a documented reason/)).toBeVisible();
});

test("keeps authenticated navigation usable at a mobile breakpoint", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "admin@mwein.local");
  const menu = page.getByRole("button", { name: "☰ Menu" });
  await expect(menu).toBeVisible();
  await menu.click();
  await expect(page.getByRole("button", { name: "Close menu" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Administration", exact: true })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBe(0);
});

test("shows WHO-aligned ANC confirmation and adolescent safeguarding controls", async ({ page }) => {
  await login(page, "admin@mwein.local");
  await page.getByRole("button", { name: "Registration" }).click();
  await page.getByLabel("First name *").fill("Browser");
  await page.getByLabel("Surname *").fill("ANC Safety");
  await page.getByLabel("Estimated age").fill("14");
  await page.getByLabel("Sex at birth *").selectOption("FEMALE");
  await page.getByLabel("Phone *").fill("+254711000014");
  await page.getByLabel("County *", { exact: true }).fill("Busia");
  await page.getByLabel("Subcounty *").fill("Teso North");
  await page.getByLabel("Consent to treatment *").check();
  await page.getByLabel("Consent to electronic record *").check();
  await page.getByRole("button", { name: "Register patient and continue" }).click();
  await page.getByLabel("Clinic *").selectOption("ANC");
  await expect(page.getByRole("group", { name: "ANC pregnancy confirmation" })).toBeVisible();
  await expect(page.getByText("Confidential safeguarding review required.")).toBeVisible();
  await expect(page.getByText("Do not ask the patient to justify the pregnancy at reception")).toBeVisible();
});

test("blocks senseless ANC counts and alerts on abnormal clinical ranges", async ({ page }) => {
  await login(page, "clinician@example.test");
  await page.getByRole("button", { name: "Specialty clinics", exact: true }).first().click();
  await page.getByRole("region", { name: "Clinical service points" }).getByRole("button", { name: /ANC/ }).first().click();
  await page.getByLabel("Find patient in this queue").fill("Safiya");
  await page.getByRole("button", { name: /Safiya ANC Safety/ }).click();

  const gravida = page.getByLabel("Gravida *");
  await expect(gravida).toHaveAttribute("max", "30");
  await expect(gravida).toHaveAttribute("step", "1");
  await gravida.fill("31");
  await expect(page.getByRole("alert").filter({ hasText: "Cannot save these entries" })).toContainText("Gravida cannot exceed 30");
  await expect(page.getByRole("button", { name: "Resolve entry errors" })).toBeDisabled();

  await gravida.fill("1");
  await page.locator(".serviceAssessment summary").filter({ hasText: "Assessment and risk" }).click();
  await page.locator("label").filter({ hasText: "Fetal heart rate" }).locator("input").fill("170");
  await expect(page.getByText("Clinical review alert — verify these unusual values")).toBeVisible();
  await expect(page.getByText(/Fetal heart rate outside 110–160 bpm/)).toBeVisible();
});

for (const role of [
  { email: "clinician.cover@example.test", visible: ["Consultation", "Registration", "Triage", "Billing"], hidden: ["Pharmacy & stock", "Administration"] },
  { email: "shared.user@example.test", visible: ["Registration", "Appointments", "Triage"], hidden: ["Vitals", "Consultation", "Billing"] },
  { email: "nurse@example.test", visible: ["Triage"], hidden: ["Registration", "Consultation", "Billing"] },
  { email: "clinician@example.test", visible: ["Consultation", "Specialty clinics", "Patient records"], hidden: ["Registration", "Billing", "Administration"] },
  { email: "laboratory@example.test", visible: ["Laboratory"], hidden: ["Consultation", "Pharmacy & stock", "Billing"] },
  { email: "imaging@example.test", visible: ["Imaging"], hidden: ["Laboratory", "Pharmacy & stock", "Billing"] },
  { email: "pharmacy@example.test", visible: ["Pharmacy & stock", "Administration"], hidden: ["Registration", "Consultation", "Billing"] },
  { email: "billing@example.test", visible: ["Billing"], hidden: ["Reports", "Registration", "Consultation", "Pharmacy & stock"] },
  { email: "finance.manager@example.test", visible: ["Billing", "Reports", "Administration"], hidden: ["Registration", "Consultation"] },
  { email: "facility.admin@example.test", visible: ["Billing", "Reports", "Administration"], hidden: ["Registration", "Consultation"] },
] as const) {
  test(`shows only the intended work areas for ${role.email}`, async ({ page }) => {
    await login(page, role.email);
    await expect(page.getByRole("heading", { name: "My work now" })).toBeVisible();
    for (const label of role.visible) await expect(page.getByRole("button", { name: label, exact: true }).first()).toBeVisible();
    for (const label of role.hidden) await expect(page.getByRole("button", { name: label, exact: true })).toHaveCount(0);
  });
}

test("lets the medical director govern medication safety without user administration", async ({ page }) => {
  await login(page, "medical.director@example.test");
  await page.getByRole("button", { name: "Administration", exact: true }).click();
  await expect(page.getByRole("button", { name: "Medication safety" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Users & access" })).toHaveCount(0);
  await page.getByRole("button", { name: "Medication safety" }).click();
  await expect(page.getByRole("heading", { name: "Medication safety governance" })).toBeVisible();
});

test("shows the new administration workbenches to an authorised administrator", async ({ page }) => {
  await login(page, "facility.admin@example.test");
  await page.getByRole("button", { name: "Administration", exact: true }).click();
  await expect(page.getByRole("button", { name: "Data quality" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Operations evidence" })).toBeVisible();
  await page.getByRole("button", { name: "Data quality" }).click();
  await expect(page.getByRole("heading", { name: "Potential duplicate patients" })).toBeVisible();
});

test("a pending triage save prevents navigation until its result is confirmed", async ({ page }) => {
  await login(page, "admin@mwein.local");
  await page.getByRole("button", { name: "Registration" }).click();
  await page.getByLabel("First name *").fill("Browser");
  await page.getByLabel("Surname *").fill("Full Flow");
  await page.getByLabel("Estimated age").fill("32");
  await page.getByLabel("Sex at birth *").selectOption("MALE");
  await page.getByLabel("Phone *").fill("+254711654322");
  await page.getByLabel("County *", { exact: true }).fill("Busia");
  await page.getByLabel("Subcounty *").fill("Teso North");
  await page.getByLabel("Consent to treatment *").check();
  await page.getByLabel("Consent to electronic record *").check();
  await page.getByRole("button", { name: "Register patient and continue" }).click();
  await page.getByRole("button", { name: "Check in patient" }).click();
  await page.getByLabel("Presenting concern / immediate red flag *").fill("Fever for two days");
  await page.getByLabel("Temperature °C").fill("38.1");
  await page.getByLabel("Pulse /min").fill("88");
  await page.getByLabel("Respirations /min").fill("18");
  await page.getByLabel("BP systolic").fill("118");
  await page.getByLabel("BP diastolic").fill("76");
  await page.getByLabel("SpO₂ %").fill("98");
  await page.getByLabel("Weight kg").fill("70");
  await page.getByLabel("Pain /10").fill("2");
  await page.getByLabel("Consciousness").selectOption("ALERT");
  await page.getByRole("radio", { name: "Green · Routine" }).check();
  let releaseResponse!: () => void;
  const responseGate = new Promise<void>(resolve => { releaseResponse = resolve; });
  let requestStarted!: () => void;
  const started = new Promise<void>(resolve => { requestStarted = resolve; });
  await page.route("**/api/visits/*/triage", async route => {
    requestStarted();
    const response = await route.fetch();
    await responseGate;
    await route.fulfill({ response });
  });
  await page.getByRole("button", { name: "Complete triage" }).click();
  await started;
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.getByLabel("Temperature °C")).toHaveValue("38.1");
  const confirmed = page.waitForResponse(response => response.url().endsWith("/triage") && response.request().method() === "POST");
  releaseResponse();
  await (await confirmed).finished();
  await expect(page.getByText(/Triage saved for Browser Full Flow/)).toBeVisible();
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await page.getByRole("button", { name: "Consultation", exact: true }).click();
  await expect(page.getByText("Browser Full Flow", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Waiting for triage", exact: true })).toHaveCount(0);
});
