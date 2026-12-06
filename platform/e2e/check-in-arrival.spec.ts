import { expect, test, type Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("Facility code").fill("MMS"); await page.getByLabel("Email").fill("reception@example.test");
  await page.getByLabel("Password").fill("Mwein-E2E-Password-2026!"); await page.getByRole("button", { name: "Sign in securely" }).click();
  await expect(page.getByRole("button", { name: "Home", exact: true })).toBeVisible();
}

test("arrival type is three large choices; Emergency checks in as an emergency", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Registration", exact: true }).click();
  await page.getByLabel("First name *").fill("Arrival"); await page.getByLabel("Surname *").fill(`Choice ${Date.now()}`);
  await page.getByLabel("Estimated age").fill("40"); await page.getByLabel("Sex at birth *").selectOption("FEMALE");
  await page.getByLabel("Phone *").fill("+254711000099"); await page.getByLabel("County *", { exact: true }).fill("Busia"); await page.getByLabel("Subcounty *").fill("Nambale");
  await page.getByLabel("Consent to treatment *").check(); await page.getByLabel("Consent to electronic record *").check();
  await page.getByRole("button", { name: "Register patient and continue" }).click();
  await expect(page.getByRole("heading", { name: "Patient check-in" })).toBeVisible();
  const arrival = page.getByRole("group", { name: "Arrival type *" });
  await expect(arrival.getByRole("radio")).toHaveCount(3);
  await expect(arrival.getByRole("radio", { name: /Walk-in/ })).toBeChecked();
  for (const choice of await arrival.locator("label").all()) expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await arrival.getByText("Emergency").click();
  await expect(arrival.getByRole("radio", { name: /Emergency/ })).toBeChecked();
  const request = page.waitForRequest(r => r.url().endsWith("/api/visits") && r.method() === "POST");
  await page.getByRole("button", { name: "Check in patient", exact: true }).click();
  const body = (await request).postDataJSON();
  expect(body.visitType).toBe("EMERGENCY");
  expect(body.priority).toBe("EMERGENCY");
});
