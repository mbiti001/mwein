import { test, expect, type Page } from "@playwright/test";
const stamp = "2026-01-01T09:00:00.000Z";
const id = "44444444-4444-4444-8444-444444444444";
const visit = { id, visitNumber: "V-ALLERGY", clinic: "Outpatient", status: "AWAITING_TRIAGE", priority: "ROUTINE", arrivedAt: stamp, patient: { id, fullName: "Synthetic Allergy Patient", patientNumber: "P-ALLERGY", sexAtBirth: "FEMALE", estimatedAgeYears: 41, allergies: [] } };

async function setup(page: Page) {
  const record: any = { status: "NOT_RECORDED", statusReviewedAt: null, statusReviewedBy: null, active: [], history: [] };
  const requests: { method: string; url: string; body: any }[] = [];
  await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { displayName: "Synthetic Nurse", email: "nurse@example.test", facility: { name: "Synthetic clinic", timezone: "Africa/Nairobi" }, permissions: ["visit.read", "triage.write", "vitals.write"], mustChangePassword: false, mfaRequired: false, mfaEnrolled: false } } }));
  await page.route("**/api/visits", route => route.fulfill({ json: { visits: [visit] } }));
  await page.route("**/api/visits/*/vitals", route => route.fulfill({ json: { measurements: [], truncated: false } }));
  await page.route(`**/api/patients/${id}/allergies**`, async route => {
    const request = route.request();
    const body = request.postData() ? JSON.parse(request.postData()!) : null;
    requests.push({ method: request.method(), url: request.url(), body });
    if (request.method() === "PUT") Object.assign(record, { status: "NO_KNOWN_ALLERGIES", statusReviewedAt: stamp, statusReviewedBy: "Synthetic Nurse" });
    if (request.method() === "POST") { record.status = "ALLERGIES_RECORDED"; record.active.push({ id: "allergy-1", ...body, reaction: body.reaction ?? null, recordedAt: stamp, endedAt: null, endReason: null, endNote: null, recordedBy: { displayName: "Synthetic Nurse" }, endedBy: null }); }
    if (request.method() === "PATCH") { const ended = record.active.pop(); record.history.push({ ...ended, active: false, endedAt: stamp, endReason: body.reason, endNote: body.note, endedBy: { displayName: "Synthetic Nurse" } }); record.status = "NOT_RECORDED"; }
    return route.fulfill({ status: request.method() === "POST" ? 201 : 200, json: request.method() === "GET" ? record : {} });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Triage", exact: true }).click();
  await page.getByRole("button", { name: "Open Synthetic Allergy Patient", exact: true }).click();
  return { record, requests };
}

test("triage records no known allergies, then an allergy, then ends it with history kept", async ({ page }) => {
  const { requests } = await setup(page);
  const panel = page.getByRole("region", { name: "Allergies not yet recorded" });
  await expect(panel).toContainText("Ask the patient about medicine, food and other allergies");

  await page.getByRole("button", { name: "Patient reports no known allergies" }).click();
  await expect(page.getByRole("region", { name: "No known allergies" })).toContainText("Confirmed by Synthetic Nurse");

  await page.getByRole("button", { name: "Record allergy" }).click();
  await page.getByLabel("Substance *").fill("Synthetic amoxicillin");
  await page.getByLabel("Severity *").selectOption("SEVERE");
  await page.getByLabel("Verification *").selectOption("CONFIRMED");
  await page.getByLabel("Reaction").fill("Facial swelling");
  await page.getByRole("button", { name: "Save allergy" }).click();
  const alert = page.getByRole("region", { name: "Allergy alert" });
  await expect(alert).toContainText("Synthetic amoxicillin — Facial swelling");
  await expect(alert).toContainText("Severe (life-threatening) · Clinically confirmed");
  expect(requests.find(item => item.method === "POST")!.body).toEqual({ substance: "Synthetic amoxicillin", category: "DRUG", severity: "SEVERE", verification: "CONFIRMED", reaction: "Facial swelling" });
  await expect(page.getByRole("button", { name: "Patient reports no known allergies" })).toHaveCount(0);

  await alert.getByRole("button", { name: "End record" }).click();
  await page.getByLabel("Why is this record ending? *").selectOption("ENTERED_IN_ERROR");
  await page.getByLabel("Explanation *").fill("Recorded against the wrong patient");
  await alert.getByRole("button", { name: "End record" }).click();
  await expect(page.getByRole("region", { name: "Allergies not yet recorded" })).toBeVisible();
  await page.getByText("Allergy history (1 ended)").click();
  await expect(page.locator(".allergyHistory")).toContainText("Entered in error: Recorded against the wrong patient");
  expect(requests.find(item => item.method === "PATCH")!.url).toContain(`/api/patients/${id}/allergies/allergy-1`);
});

test("an allergy save failure is shown and keeps the form open", async ({ page }) => {
  await setup(page);
  await page.route(`**/api/patients/${id}/allergies`, route => route.request().method() === "POST" ? route.fulfill({ status: 409, json: { error: "This allergy is already recorded." } }) : route.fallback());
  await page.getByRole("button", { name: "Record allergy" }).click();
  await page.getByLabel("Substance *").fill("Synthetic amoxicillin");
  await page.getByLabel("Severity *").selectOption("MILD");
  await page.getByRole("button", { name: "Save allergy" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "already recorded" })).toBeVisible();
  await expect(page.getByLabel("Substance *")).toHaveValue("Synthetic amoxicillin");
});
