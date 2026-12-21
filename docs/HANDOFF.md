# Handoff log

Newest entry first. Record commit SHA, what changed, the exact commands run and their results, blockers and the next task. Do not record tests or reviews that did not happen.

---

## 2026-12-21 — Claude — The release of current `main` becomes 1.10.0

**Why:** the owner tagged `mwein-v1.9.0` on 2026-12-11 at `bd670a0` (the PR 57 merge), before any retest. Then 55 more commits landed, labelled as the 1.9.0 candidate, and the live-release workflow requires the release tag to point at the commit it releases. Tags never move, so current `main` could not ship as 1.9.0. The owner chose "Release current main".

**What changed:**
- `package.json`/`package-lock.json` 1.9.0 → 1.10.0.
- `versions.json`: 1.9.0 is now `not released`, with the tag and its source `bd670a0`. 1.10.0 is `candidate`, with the scope note the 1.9.0 entry had.
- `.github/workflows/live-release.yml`: `RELEASE_TAG: mwein-v1.10.0`, `RELEASE_VERSION: 1.10.0`, and the checklist reference. The Neon restore point is now `pre-1.10.0-<run>`.
- `RELEASE_CHECKLIST_1.9.0.md` renamed to `RELEASE_CHECKLIST_1.10.0.md`, version references updated, and the owner decision recorded.
- No application code, migration or test changed. The version label is the only runtime difference.

**Next:** CI and the final retest on the merge commit. Then tag `mwein-v1.10.0` at it. Then the owner sets up the `live-release` environment and its four secrets, and runs the stages: check → migrate-and-stage → promote.

## 2026-12-18 — Claude — Release 1.9.0 to the live site: candidate and release workflow

**Branch:** `claude/release-1.9.0`, from main after PR 96.

**Why:** the owner asked to put the new EMR on the live project `mwein-hmis-platform` instead of a separate test site. They chose a GitHub release workflow with their approval at each stage. The live database is on Neon.

**What changed:**
- `.github/workflows/live-release.yml`: runs by hand only, from the `mwein-v1.9.0` tag (it refuses any other ref, and the SHA given must equal the tag, the run and the workflow file). Every stage runs in the `live-release` environment, so the owner approves each one. Secrets are given only to the steps that use them; checkout keeps no credentials.
  - Every stage confirms the source and the live site (still 1.8.0 `e24baeaf` before promotion) and reads back the Vercel settings and alias inventory.
  - **check:** read-only on live. Audit coverage, `before`, exactly 19 pending migrations, backup → restore into the runner → like-for-like compare, and a full rehearsal on the copy.
  - **migrate-and-stage:** `before`, creates the Neon restore point through the Neon API and waits until it is ready, migrates live, provisions `payers.manage`, `after`, then deploys a `git archive` of the tagged `platform` folder with `--prod --skip-domain` and checks the deployment's project, target, source and version.
  - **finish-migration:** after a migration stopped part-way (and was resolved) or a later step failed: applies what is left, provisions, checks and deploys.
  - **promote:** re-checks the deployment, promotes, backfills clinic codes for visits checked in during the window, runs `ops:release-verify`, requires HTTP 200 on the sign-in page, keeps `autoAssignCustomDomains` off, and fails if previews, protection, any alias other than the canonical one, or any of the 307 redirects changed.
  - **verify:** the after-promotion checks again; it also repeats the clinic-code backfill and turns automatic domain assignment off if needed. After promotion, the backfill, verification and settings checks always all run.
  - Migration, restore and backup errors go to files in the runner; the log shows migration names and Prisma error codes only.
- `platform/scripts/live-release-checks.mjs` (`before`, `after`, `compare`, `backfill`) with unit tests. It prints yes/no results, names and codes only, because the repository is public. It refuses a pooled (`-pooler`) address, and `before` refuses legacy allergies that break the new rules.
- Migration fixes from the retest gate. These migrations are not yet applied on live, so they could still be corrected:
  - `20261207090000_clinic_registry` registers a clinic open only where its consultation tariff is an active KES item (Emergency always open). Previously every clinic opened whether priced or not.
  - `20261212090000_medicine_refill_tariff` opens the refill clinic once its tariff exists, unless the clinic was changed since it was registered.
  - `20261206100000_allergy_lifecycle` leaves `recordedAt` empty on existing allergies instead of stamping them with the migration time.
- Route fixes from the retest gate:
  - the consultation-charge response is private (no caching);
  - discount, discount-reversal and appointment audit events carry the session and facility;
  - the audit-coverage inventory now follows the immunization routes into `immunization-db.ts`, and eight route reviews are re-pinned.
- ROLLBACK.md fixes: the `_prisma_migrations` step in ten files; CWC and FP rollbacks no longer suggest edits the identity trigger refuses; FP price history is deleted before its items.
- `RELEASE_CHECKLIST_1.9.0.md` rewritten for 19 migrations, the five stages, the owner's setup (now including `NEON_API_KEY` and `NEON_PROJECT_ID`) and what to do if a stage fails. The owner's check of the staged build is sign-in and viewing only, because it uses the live database. `versions.json` 1.9.0 is now `candidate`. PRODUCTION_LINKS now names `main` and the workflow.

**CI on aeeb68f:** the browser suite caught the register-layout self-verification rule refusing the designed flow; the rule was withdrawn (see backlog). The native outpatient E2E failed once on an unrelated concurrent-addendum race (passed on 2651c95).

**Final retest (fifth reviewer, commit aeeb68f):** no blocker. Fixed in the next commit: the Vercel token is passed on the command line again (the `check` stage now proves the CLI accepts it); `finish-migration` refuses unless a release migration is already on live and a `pre-1.9.0-*` restore point of the live branch exists; every stage before promotion stops unless all 13 redirect hosts are present; laboratory result items added to the tables that may shrink; checklist covers a failed promote step and what `verify` does not repeat.

**Retest of the fixes (fourth reviewer, commit 2651c95):** no blocker. Its majors were fixed in the next commit: a recovery path after a partial migration (`finish-migration`), payer provisioning on retry, the post-promotion settings repair running even after an earlier failure, and `compare` allowing normal deletions (sign-in sessions, login throttles, re-priced invoice lines, identifiers, user roles, care-schedule items). Minors fixed too: secret presence checked by expression, the Vercel token read from the environment rather than the command line, project domains compared before and after with exactly 13 redirects, only this script's own error messages printed, legacy allergies listed after recorded ones.

**Independent retest gate (three reviewers, before the fixes above):** migrations (`npm run test:migrations` passed), authorization and facility isolation, and the workflow. None found a blocker; their must-fix items are the changes above.

**Backlog from the reviews (not in 1.9.0):**
- a second approver for care schedules;
- owner decision: whether a register layout must be verified by someone other than the person who drafted or edited it. A creator-only rule was tried and withdrawn: it broke the designed "medical director edits and verifies" flow, and it did not cover later editors (no edited-by field);
- a coverage change after a claim or discount exists;
- a clear 409 when a share-locked line is cancelled or re-covered;
- an audit event when the clinic list is seeded on first read;
- Family Planning method recording; cross-form and family links; PDF; KHIS.

**Checks run:** see the commit message and PR for the final results.
- 1.8.0 could not be built here: its `unzipper` import needs an uninstalled package. Its compatibility with the migrated schema was assessed from the migration SQL instead: no drops or renames, and every new NOT NULL column has a default.

**Not done:**
- The owner's setup: the `live-release` environment and its four secrets.
- The final retest on the frozen SHA and the tag.
- Every live stage.

---

## 2026-12-18 — Claude — Test site for the owner (made-up data only)

**Branch:** `claude/demo-test-site`, from main after PR 95.

**Why:** the owner asked where they can use the EMR to try it and send suggestions, and chose "Set up test site". Nothing was deployed from this session. The owner creates the separate Vercel project and Neon database and adds the GitHub secrets, following `platform/TEST_SITE.md`. No credentials passed through the session.

**What changed:**
- `platform/scripts/demo-site.mjs`:
  - `check` refuses any database that is not empty or test-site only (another facility code such as `MMS`, or non-demo logins);
  - `users` creates one demo login per role at facility `DEMO`.
- `.github/workflows/test-site.yml`: runs by hand only. Steps: check, `prisma migrate deploy`, bootstrap with `FACILITY_CODE=DEMO`, demo logins. It uses the secrets `TEST_SITE_DATABASE_URL` and `TEST_SITE_DEMO_PASSWORD`.
- `src/lib/demo-site.ts` and the root layout: with `DEPLOYMENT_PURPOSE=demo`, a yellow banner reads "TEST SITE – made-up data only. Do not enter real patients." Without that setting there is no banner, so the live site is unchanged.
- `platform/TEST_SITE.md`: the owner's step-by-step setup, the demo logins, and how to remove the test site.

**Checks run:**
- `npx tsc --noEmit`: clean.
- `npx vitest run`: 178 files, 1772 passed, including the database check and the banner flag.
- Local run of the workflow steps against a fresh PostgreSQL database: accepted; migrations applied; bootstrap and demo logins created; the check passed again on re-run. The same check against the E2E database (facility `MMS`) was refused.
- Production build started with the test-site settings (`MFA_REQUIRED=false`, `DEPLOYMENT_PURPOSE=demo`, `APP_ORIGIN`): reception, clinician and director demo logins signed in. The banner shows on desktop and on a 390 px phone with no overflow, and does not show without the setting.

**Not done (owner steps):** create the Vercel project and Neon database, add the two GitHub secrets, run the workflow, redeploy. Then I can check the live test site once its address is shared.

---

## 2026-12-18 — Claude — MOH 711 Integrated Programme Summary Report

**Branch:** `claude/moh-711`, from main after PR 94. BUILD_PLAN §24; DHA I-16.

**Why:** the owner said MOH 711 "sums up more than ANC" and sent a photo of the facility's completed November 2026 copy. The owner also asked that data captured once be reused across services and the mother–baby link. The photo, its figures and its names are not in the repository.

**What changed:**
- `src/lib/forms/moh711.ts`: sections A–M transcribed from the facility's copy, with a "Wording to compare with your printed form" list of five unclear places.
- `src/lib/moh711-counts.ts` (pure rules) and `countMoh711` in `summary-reports-db.ts`:
  - ANC: new and re-visit by contact position in the pregnancy; IPTp, Hb < 11, LLIN, syphilis and IFAS from the ANC form; early first contact and age bands from the date of birth on the visit day; 4th and 8th contacts.
  - Deliveries at this facility by mode, and live births.
  - PNC: new and revisit from postnatal reviews linked to a delivery; timing (≤ 2 days, 3–42 days, > 42 days) for mother or baby via the delivery episode.
  - CHANIS: weighed and measured per child by age band and sex; MUAC colour (WHO cut-offs, to be confirmed); first CWC visits of under-fives.
  - FP (D), growth classes and everything else are typed in.
- `api/summary-reports` POST: the heading (county, sub-county, KMHFL code) now carries over from the facility's latest report of any form; audit pin re-hashed.
- `SummaryReportsPanel.tsx`: shows the wording list. MOH 711 is the first tab.

**Checks run:**
- `npx tsc --noEmit`: clean.
- `npx vitest run`: 176 files, 1769 passed.
- `node scripts/verify-migrations.mjs`: passed (no schema change).
- Native E2E (held, production build): 285 steps passed, including 2 new MOH 711 steps.
  - ANC new + re-visit equals the database count of ANC forms on linked, non-cancelled visits (2).
  - PNC equals the database count of linked postnatal reviews (0: every postnatal visit in the fixture is cancelled later in the run, so the PNC rules are covered by unit tests).
  - Weighed ≤ children weighed (1).
  - No FP box counted; reception refused; the draft downloads as NOT-APPROVED.
- Full Playwright suite: the first run had 239 passed and 3 failed. The 3 were in `summary-reports.spec.ts`, which assumed MOH 717 was the default tab. The helper now selects the tab. A re-run of that spec against the same held build passed 3 of 3, including the new MOH 711 test and the 390 px phone check. The full suite was not re-run after that one-line test fix.

**Gaps:**
- The wording list must be checked against the printed form.
- Counting rules are proposals.
- FP method recording, growth classes (WHO tables), PDF and KHIS are not built.

**Next:** structured FP method recording in the FP clinic, so MOH 711 D and MOH 717 A.4.4 are counted. Then cross-service and family links.

---

## 2026-12-18 — Claude — Monthly MOH forms: shared engine and MOH 717

**Branch:** `claude/summary-reports-engine`, from main after PR 93. BUILD_PLAN §23; DHA I-15.

**Why:** the owner noted that MOH 711 sums up more than ANC, sent a photo of the facility's completed MOH 711, and supplied the MOH 717 (Revised April 2019) PDF, asking to include it in reports. Owner decisions:
- counted boxes are filled in and the rest typed in; a different person approves;
- FP (MOH 711 D) is typed in for now;
- growth classes are typed in;
- output is Excel like the form.

The owner also asked that data captured once be reused (for example age from the registration date of birth) and that sections link up without asking for the same data twice.

**What changed:**
- `src/lib/summary-forms.ts`: the forms engine.
  - Typed-in, EMR-counted, total and shaded cells; NS / NR.
  - Validation: a changed count needs a reason.
  - "No blanks" check before review.
  - Totals, recount, and a canonical fingerprint.
- `src/lib/forms/moh717.ts`: MOH 717 row for row. The printed A.6 formula names A.3.7; the total uses A.3.8, and a note on the form says so.
- `src/lib/summary-reports-db.ts`: MOH 717 counts.
  - Visits by registry clinic, new vs re-attendance per calendar year, age from the date of birth on the visit day.
  - Deliveries, registrations and confirmed payments.
  - Hints for laboratory, imaging and dispensing.
  - The Excel workbook laid out like the form.
- **Migration `20261220090000_summary_reports`** (additive; ROLLBACK.md): `SummaryReport` with a guard trigger and CHECKs.
- **Routes:** `/api/summary-reports`, `[id]` (PATCH actions) and `[id]/export`; pins added.
- **UI:** Reports → Monthly MOH forms (`SummaryReportsPanel.tsx`).

**Checks run:**
- `npx tsc --noEmit`: clean.
- `npx vitest run`: 175 files, 1760 passed.
- `node scripts/verify-migrations.mjs`: passed, including the summary-report block.
- Native E2E (held, production build): 283 steps passed, including 4 new MOH 717 steps (`scripts/e2e-summary-reports.mjs`).
- Full Playwright suite against the held build: 241 passed, including `summary-reports.spec.ts` (desktop and 390 px).
- `audit-coverage`: 115 routes; the same 3 unclassified routes as on main.

**Found and fixed while testing:**
- PostgreSQL returns JSONB keys in its own order, so the payload fingerprint is now computed over sorted keys (unit-tested).
- The success message was lost when the editor reloaded; it now shows at panel level.

**Gaps:**
- MOH 711: next; its definition is transcribed from the facility's photo.
- PDF.
- KHIS submission.
- Inpatient, theatre, mortuary and dental figures are typed in.
- The counting rules are proposals for the facility to confirm.

**Next:** MOH 711 on this engine (I-16). Then structured FP method recording, so MOH 711 D and MOH 717 A.4.4 come from the FP clinic.

---

## 2026-12-18 — Claude — MOH 405 ANC register and postnatal register exports (Excel, draft layouts)

**Branch:** `claude/moh-405-pnc-export`, from main after PR 92. BUILD_PLAN §22; DHA I-14.

**Why:** the owner asked to "continue with the MOH 405 and PNC exports". The official column lists could not be verified: the web search found no column list, and kenyahmis.org is not reachable from this environment. The owner chose:
- a draft layout that the facility verifies against its printed registers;
- adding the missing ANC fields;
- Excel output.

**What changed:**
- **ANC form `KE-ANC-2026.5`:** structured, optional HIV test, syphilis test, haemoglobin, IPTp-SP, Td/TT, IFAS and LLIN. A new `strictOptions` flag makes the server refuse dropdown values outside the listed options (`care-assessment-validation.ts`); it applies only to these fields.
- **Migration `20261219090000_register_layouts`** (additive; ROLLBACK.md): table `RegisterLayout` with database guards (inserted as draft, one verified layout per register, frozen once verified, forward-only status).
- **`src/lib/register-exports.ts` / `register-exports-db.ts`:** recorded source fields, standard draft layouts, row builders (facility days, visit numbers, latest vitals) and the ExcelJS workbook. Draft files are named `…-DRAFT-LAYOUT.xlsx` and say "DRAFT LAYOUT – NOT FOR SUBMISSION".
- **Routes:** `/api/register-layouts` (+ `[id]`, `[id]/verify`, `[id]/copy`) and `/api/reports/registers/[kind]`. Pins added in `certification/audit-route-review.json`.
- **Reports → Register exports** (`RegisterExportsPanel.tsx`).
- **Permissions:**

  | Action | Who can |
  |---|---|
  | Download | Needs `reports.clinical` and `clinical.summary.read`: in the seeded roles, the medical director. The facility administrator is refused. |
  | Prepare a layout | `reports.prepare` |
  | Verify a layout | `reports.review` |

**Checks run:**
- `npx tsc --noEmit`: clean.
- `npx vitest run`: 173 files, 1732 passed.
- `node scripts/verify-migrations.mjs`: passed, including the register-layout block.
- Native E2E (held, production build): all 279 steps passed, including 4 new register steps (`scripts/e2e-register-exports.mjs`).
- Playwright `register-exports.spec.ts` (desktop and 390 px) with the ANC/PNC register and reception-vitals specs: 16 passed. Full Playwright suite against the held production build: 239 passed.
- `node scripts/audit-coverage.mjs`: 3 unclassified, the same 3 routes as on main.

**Found and fixed while testing:** the PNC linkage fixture cancels its visits at the end, so the export E2E creates its own mother, recorded delivery and linked baby.

**Gaps:**
- KHIS / MOH 711 aggregates (D5).
- PDF export.
- Register columns the system does not record (MUAC, blood group/Rhesus, urinalysis, partner testing, referral details).
- MOH 510 / 710 registers.

**Next:** the facility's records officer and medical director compare both draft layouts with the printed registers in use, edit headings and order, and verify them.

---

## 2026-12-18 — Claude — Child Welfare and Immunization clinic: doses, growth and register

**Branch:** `claude/cwc-immunization`, stacked on `claude/care-schedules` (PR 90). BUILD_PLAN §21; DHA I-13.

**Owner decisions:**
- Fixed consultation fee at check-in, with no price given. The clinic is registered as "Child Welfare" with tariff `CONSULT-CWC` and stays **closed**. No catalogue item or price is created. To open it, an administrator creates `CONSULT-CWC` in Services & pricing, then opens the clinic in Administration → Clinics.
  - The code is `CONSULT-CWC`, not `CONSULT-CHILD WELFARE`: the price screen refuses spaces in codes.
- Vaccines record the batch only (no stock deduction).

**What changed:**
- **Migration `20261218120000_cwc_immunization`** (additive; ROLLBACK.md). It updates the CWC registry row only while its check-in name is still empty. Tables:
  - `ImmunizationDose`: batch and expiry required for doses given here; one valid dose per vaccine and dose; no delete; entered-in-error once with a reason; never before birth.
  - `GrowthMeasurement`: one per visit; plausible ranges.
- **Child welfare template** `KE-CWC-2026.1`, plus `ChildWelfarePanel.tsx` on the visit: schedule status, Give dose, From booklet, Entered in error, Growth.
- **Child welfare register** (`CwcRegister.tsx`, `/api/cwc/register`): views All, Overdue and Due this week.
- **APIs:** `POST /api/immunizations`, `POST /api/immunizations/[id]/entered-in-error`, `PUT /api/visits/[id]/growth` (`encounter.write`, audited); `GET /api/patients/[id]/immunizations` and `GET /api/cwc/register` (`clinical.summary.read`, disclosure recorded). Pins for the 5 routes are in `certification/audit-route-review.json`.
- **Updated:** `scripts/e2e-clinic-registry.mjs` and `e2e/clinic-registry.spec.ts`. NCD is the clinic still unbuilt; CWC is refused only for want of a price.

**Checks run:**
- `npx tsc --noEmit`: clean.
- `npx vitest run`: 171 files, 1715 passed.
- `node scripts/verify-migrations.mjs`: passed, including the child welfare block.
- Native E2E (held, production build): all 275 steps passed, including 7 new child welfare steps (`scripts/e2e-cwc.mjs`).
- Playwright `e2e/cwc.spec.ts` (desktop and 390 px) and `e2e/clinic-registry.spec.ts`: 4 passed. Full Playwright suite against the held production build: 237 passed.
- `node scripts/audit-coverage.mjs`: 3 unclassified, the same 3 routes already unclassified on main.

**Gaps (not built):** WHO growth z-scores and charts; vaccine stock deduction; MOH 710 / 510 reports (need verified forms, D5); caregiver reminders; defaulter tracing. Nurses do not hold `encounter.write` in the seeded roles, so only clinicians record doses until the facility decides otherwise.

**Next:** the facility sets the CWC price and opens the clinic, then checks and switches on the immunization schedule (Administration → Care schedules).

---

## 2026-12-18 — Claude — Care schedules: ANC, postnatal and immunization drafts the facility edits and switches on

**Branch:** `claude/care-schedules`, from main d5e1ffb. BUILD_PLAN §20; DHA I-12.

**Why:** the owner's instruction: "No, you don't need a schedule. Make it as it should appear, we will sort it ourselves." Each schedule ships as a standard draft with a source note. Nothing uses a draft until a clinical-safety administrator switches it on and records who checked it and against which guidance.

**What changed:**
- **Migration `20261218090000_care_schedules`** (additive; ROLLBACK.md). Tables `CareSchedule` and `CareScheduleItem`. The database enforces:
  - schedules are inserted as drafts;
  - one switched on per facility and kind;
  - switching on needs an approver, a time and a note;
  - status is forward-only;
  - active and retired versions and their rows are frozen;
  - vaccine details appear only in immunization rows.
- **`src/lib/care-schedules.ts`:** standard drafts (ANC 8 contacts; PNC 48 h, 1–2 wk, 4–6 wk, 4–6 mo; KEPI childhood schedule with malaria and yellow fever optional), row validation, and next-contact and dose-status rules.
- **APIs** under `/api/care-schedules` (all `admin.clinical_safety`, audited). Administration → **Care schedules** (`CareSchedulesPanel.tsx`).
- **ANC and Postnatal registers** show a "Scheduled:" line once a schedule is switched on. Without one, they say the schedule is not switched on yet.
- **`certification/audit-route-review.json`:** pins for the 4 new routes, and re-pins for `anc/register` and `pnc/register`. Each write branch calls `appendAudit` in its transaction; the GET uses `auditedOperationalJson`; the register GETs keep `recordDisclosure`.

**Checks run:**
- `npx tsc --noEmit`: clean.
- `npx vitest run`: 169 files, 1699 passed.
- `node scripts/verify-migrations.mjs`: passed, including the new care-schedule block.
- Native E2E (`scripts/e2e-outpatient.mjs`, held, production build): all 268 steps passed up to "Browser fixture ready".
- **Full Playwright run (235 tests):** 233 passed; the 2 failures were the new `care-schedules.spec.ts`.
  - The editor sent each row's `sortOrder` back on save, which the strict schema refused. Fixed: only the editable fields are sent.
  - The phone test's alert locator also matched Next's route announcer. Fixed: scoped to the Care schedules region.
- **After the fix:** a rebuild, then `care-schedules` + `anc-register` + `pnc-register` specs passed (14 of 15 in the first pass, with the locator failure). After the spec fixes, `care-schedules.spec.ts` passed 3/3 twice against the same database, which exercises both "start a draft" and "make a new draft from version N".
- The full suite was not re-run after the fix; CI runs it.

**Not done / next:**
- No schedule is switched on anywhere. That is the facility's clinical decision.
- `audit-coverage` still lists 3 routes as unclassified from earlier PRs on main (`invoices/[id]/claims`, `invoices/[id]/payments`, `visits/[id]/complete`); they are not touched here.
- **Next:** the Child Welfare and Immunization clinic (BUILD_PLAN §21): dose record, growth, CWC register.

---

## 2026-12-07 — Claude — Audit route coverage complete: 2 gaps resolved, 44 routes classified

**Branch:** `claude/hopeful-wozniak-haux4o`, on top of the re-pin commit cd9aaf1 (PR #51). Done at the owner's request.

**What a pin means here:** `certification/audit-route-review.json` declares itself "Engineering classification; not independent assurance". These pins are Claude's classification, not an independent review.

**Classification rule applied to every method:**
- A read that returns patient or clinical data records `recordDisclosure` or `recordClinicalAccess` for what it returns, before returning.
- Every write branch calls `appendAudit` in the same transaction.

All 44 routes passed. No route code needed to change.

**Gaps:**
- **`pnc/deliveries` POST: false positive.** The route delegates to `recordDeliveryWithoutAnc` (`src/lib/pnc-db.ts`), which creates the episode and appends `DELIVERY_RECORDED_WITHOUT_ANC` in the same transaction. `scripts/audit-coverage.mjs` now resolves that delegate, as it already did for `visits/[id]/discharge`.
  - The new `exportedFunctionSource` passes the delegate only its own function's source, so an audit call elsewhere in the same file cannot credit it. A test covers this.
- **`clinics` GET: recorded exception.** It returns facility clinic configuration only (names, hours, tariff codes, check-in state), with no patient or clinical data.

**Classified (44):**
- **20 stale pins.** Each diff since its pinned version was reviewed:
  - Pinned at 40401ed: admin/overview, admin/users, appointments, appointments/[id]/reminder, auth/login, clinic-documents, follow-ups, invoices/[id]/payments, orders/[id]/dispense, orders/[id]/{imaging-result,laboratory-result,specimen}, patients, payments/[id]/reverse, visits, visits/[id]/{cancel,complete}
  - Others: claims/[id]/status (3faa1a3), visit-summaries (13a2362), visits/[id]/consultation (de12e16)
  - The changes were validation, retry budgets, prepayment and discount arithmetic, multi-role assignment and procedure recording. Every new write sits in an already audited transaction or has its own event. `visit-summaries` now also records the refill orders it returns.
- **24 never pinned:** anc/episodes/[id], anc/episodes/[id]/newborns, anc/register, clinics, clinics/[code], invoices/[id]/discounts, invoices/[id]/discounts/[discountId]/reverse, invoices/[id]/shares, patients/[id]/allergies (+ [allergyId], status), patients/[id]/refill-history, payers (+ [id], rules, rules/[ruleId]), pnc/deliveries, pnc/register, today, visits/[id]/{consultation-charge,coverage,refill-appointments,refill-history,refills}.
- New entries are appended at the end of the file. Existing entries keep their order.

**Minor observations (not gaps):**
- `orders/[id]/dispense` POST reads the prescription's refill state for the label after the supply commits, without its own access event. It concerns the same prescription that was just dispensed under an audit event.
- `invoices/[id]/claims` `afterHash` omits the `coverageId` and patient-share split (noted in the previous entry).

**Commands (from `platform/`):**

| Command | Result |
|---|---|
| `node scripts/audit-coverage.mjs` | routes 98, gaps 0, unclassified 0, aliases 0 |
| `ENFORCE_AUDIT_COVERAGE=true node scripts/audit-coverage.mjs` | exit 0 |
| `npx vitest run scripts/audit-coverage.test.mjs` | 6 passed |
| `npm run lint` | pass |
| `npm test` | 167 files / 1675 tests passed |

**Next:**
- Consider running the coverage check with `ENFORCE_AUDIT_COVERAGE=true` in CI, so a route change without a re-pin fails the build instead of drifting silently.

---

## 2026-12-07 — Claude — Audit route review hashes re-pinned for the 11 routes changed by PR #50

**Branch:** `claude/hopeful-wozniak-haux4o`, restarted from `main` @ 6ed2014. Done at the owner's request.

**What a pin means here:** `certification/audit-route-review.json` declares itself "Engineering classification; not independent assurance". These pins are Claude's classification of its own and adjacent changes. They are not an independent review.

**Re-pinned (11):** `reports/local`, `service-points`, `admin/users/[id]/mfa-recovery`, `appointments/[id]/status`, `billing/shifts`, `invoices/[id]/claims`, `patients/[id]/identity-reconciliation`, `queues`, `referrals`, `supply`, `surveillance`.
- **8 routes:** the old pin matched the source just before #50, so the only unreviewed change was the `workflowTransaction` wrapper. Every method still calls `appendAudit` or `recordDisclosure` inside its transaction.
- **3 routes whose pins were already stale before #50.** The diffs since each pinned version were reviewed for audit coverage:
  - `service-points` (pinned at e7bd5fb; changed by de91807 and b2f716b): ANC/PNC linking is written in the same transaction as `SERVICE_POINT_ASSESSMENT_SAVED`. Registration and PNC linking each also get their own audit event, and the GET disclosure now includes the returned episode ids.
  - `appointments/[id]/status` (pinned at 40401ed; changed by 622d35d): adds refill-window validation only, before the existing audited write.
  - `invoices/[id]/claims` (pinned at 40401ed; changed by f16b3f9, 367c3e2, 420d23c and 8ced9df): the claim insert is still audited in the same transaction.
    - Observation: the audit `afterHash` does not include the new `coverageId` or the per-line patient share.
    - Retry note: the callback sets `input.shaPreparation.eligibilityReference`. The assignment is idempotent, so a retry cannot change the result.

**Commands (from `platform/`):**

| Command | Result |
|---|---|
| `node scripts/audit-coverage.mjs` | unclassified 55 → 44; gaps 2 (unchanged) |
| `npx vitest run scripts/audit-coverage.test.mjs` | 5 passed |
| `npm test` | 167 files / 1674 tests passed |

**Still open (not touched):**
- **44 unclassified routes:** stale or missing pins from other merged branches.
- **2 audit gaps:**
  - `clinics` GET has no audit call and no exception.
  - `pnc/deliveries` POST has no audit call detected in the route.
- `ENFORCE_AUDIT_COVERAGE=true` would still fail.

**Next:**
- Classify the 44 routes and resolve the 2 gaps: either add audit calls or record reviewed exceptions.

---

## 2026-12-07 — Claude — Delivery recorded for a mother with no ANC here (branch `claude/delivery-without-anc`)

**What:** closes the BUILD_PLAN §17 / DHA I-9 gap. BUILD_PLAN §19, DHA matrix I-11. Migration `20261211090000_delivery_without_anc` is additive; its rollback is destructive once records exist (see `ROLLBACK.md`).
- On a mother's MCH/PNC visit with no delivery recorded, the delivery banner offers **Record the delivery** (date, mode, place, live births, stillbirths).
- The record is a closed, final `PregnancyEpisode` with `source = 'DELIVERY_RECORD'` and no EDD, LMP, gravida or parity. Her postnatal reviews, baby linking and the Postnatal register then work as for any delivery. The ANC register does not list it.
- `POST /api/pnc/deliveries` (`encounter.write`, audit `DELIVERY_RECORDED_WITHOUT_ANC`) refuses:
  - non-PNC or closed visits;
  - male patients and linked babies;
  - an open ANC pregnancy (record its outcome in the ANC register instead);
  - future dates and dates over 365 days ago;
  - a second record for the same date (also a database unique index).
- The delivery fields are shared with the ANC register (`DeliveryFields`).

**Tests:**
- vitest 1669 passed (new route tests; ANC/PNC register and episode tests updated for the source filter); tsc clean.
- `verify-migrations.mjs` passed with a new block. The database refuses a delivery record that:
  - is dated, carries G/P, or is open;
  - duplicates a same-day delivery;
  - is edited or deleted;
  - receives an ANC contact.
  It also refuses an ANC episode without an EDD. Existing rows keep source ANC. The first run failed on the fixture (two open visits for one patient); the fixture was fixed.
- Native E2E exit 0, new steps 201–202:
  - reception 403, future date 422, record 201, repeat 409, audit;
  - postnatal contact 1;
  - baby linked;
  - kept out of the ANC register;
  - 409 while an ANC pregnancy is open.
- Playwright: `pnc-register.spec.ts` (new: record from the banner on desktop and at 390 px; register label) and `anc-register.spec.ts`, 12 of 12. Full suite 232 passed on a rebuilt app and fresh database.
- The local Postgres had stopped after the session restart and was restarted before testing.

**Next:**
- The ANC and PNC contact schedules, once clinically approved schedules are supplied.
- MOH 405 / postnatal register exports, after the forms and KHIS mapping are verified.

---

## 2026-12-06 — Claude — Menu item renamed "Specialty clinics"; ANC check-in date fixed to facility time (branch `claude/rename-specialty-clinics`)

**What:** at the owner's request, the menu item, home tile and page title formerly "Specialty service points" / "Service points" are now "Specialty clinics". This is a wording change only; specs were updated to the new name. The home tile and the menu item now share the name, so specs use `.first()`.
- **Bug fixed while verifying:** ANC check-in compared the pregnancy-test date with midnight UTC. Between 00:00 and 03:00 Nairobi time it therefore refused a test dated that same day as "in the future". `assessAncAdmission` now judges the date against the facility's own calendar day (`dateInTimeZone`, facility time zone from the signed-in user), and rejects impossible dates such as 30 February. Unit test added for 01:00 Nairobi.
- The ANC and PNC native E2E scripts also computed "today" in UTC; they now use Nairobi dates, as the application does.

**Tests:** vitest 1653 passed; tsc clean. Native E2E exit 0 and Playwright full suite 229 passed on a rebuilt app and fresh database, run at about 00:40 Nairobi time (inside the window the bug affected).
- Earlier failed runs on this branch, all before the app was reached or traced to the causes above:
  1. the local test database had stopped, so the native E2E could not start and all 229 browser tests failed to connect;
  2. after midnight Nairobi time, the PNC E2E step expected UTC day counts (test bug);
  3. after fixing that, ANC check-in refused today's test date (the app bug above).

---

## 2026-12-06 — Claude — Simpler specialty clinics screen (branch `claude/specialty-clinics-layout`)

**What:** the owner disliked the specialty clinic card format. Asked to choose, they wanted the layout redesigned (not removed) and picked "tabs across the top" from two mock-ups. BUILD_PLAN §18, DHA matrix I-10. PR #46 (delivery/PNC) was merged to main first, after green CI, at the owner's instruction.
- The cards, icons and descriptions are replaced by one row of clinic tabs with open-visit counts, then a plain patient table with an Open button per row. On a phone the tabs wrap and the rows stack.
- Layout only: the clinics, records, registers, APIs and permissions are unchanged.
- Specs updated to the new selectors. `service-assessment-capture.spec.ts` now searches for its own patient, because the queue lists at most eight.

**Tests:** vitest 1652 passed; tsc clean; Playwright full suite 229 passed against the rebuilt production app. The first full run on this branch had 25 failures, all from one spec selector (`/^Walk-in,/`, whereas the accessible name has a space before the comma). That selector was fixed, and then the full suite was re-run on a fresh database.

**Next:** unchanged: the ANC/PNC schedules await the owner's clinically approved schedules.

---

## 2026-12-06 — Claude — Delivery record, newborn linkage and postnatal register (branch `claude/delivery-pnc-linkage`)

**What:** the second maternal slice (MWEIN_HMIS §5–6, Phase 2). BUILD_PLAN §17, DHA matrix I-9. Migration `20261210090000_delivery_pnc_linkage` (additive; rollback in `ROLLBACK.md`). PR #45 (ANC) was merged to main first, after green CI.
- Closing a pregnancy as delivered now records the mode and place of delivery, live births and stillbirths (API and database CHECK).
- Each baby keeps their own patient record. A clinician links it to the delivery from the new "Postnatal register" screen, which also records the `MOTHER_OF` relationship. The baby's date of birth must match the delivery; no more babies than live births; links are final.
- Mother, newborn, and mother-and-newborn postnatal reviews on MCH/PNC are linked to the delivery as postnatal contacts, numbered per person. Each visit keeps its own record and bill. The MCH/PNC screen shows a delivery banner and pre-fills the delivery date.
- Postnatal register: deliveries (babies to link, contacts, next contact) and all postnatal attendances; clinicians and medical director only; reads audited.
- Not built: the PNC contact schedule (needs verified Kenyan guidance and clinical approval), recording a delivery for a mother with no ANC record here, the MOH postnatal register export / KHIS, immunization/CWC, labour and delivery documentation.

**Tests:**
- vitest full suite 1652 passed (new: `pnc.test.ts`, `pnc-db.test.ts`, newborn-link and PNC register route tests, delivery-detail cases). Two fixes made afterwards (repeat-link order, per-person next contact) were checked by re-running their own test files, which passed; tsc clean.
- `verify-migrations.mjs` passed with a new delivery/PNC block, which refuses:
  - linking before delivery;
  - closing as delivered without details, with zero births, or with an unknown mode;
  - the mother linked as her own baby;
  - more babies than live births;
  - deleting a link;
  - a contact for an unlinked baby or on another patient's visit;
  - deleting a contact;
  - editing a closed delivery.
- Native E2E exit 0, with new steps 197–200:
  - delivery details are kept;
  - baby linking: reception 403, mismatched date of birth 422, link 201, repeat 200, an extra baby 409, relationship recorded;
  - mother and baby PNC contacts, with a forged contact refused by the database;
  - register views; reception 403.
- Playwright: `pnc-register.spec.ts` 5 of 5 (register, twin linking, attendances at 390 px, PNC banner with pre-fill, ANC delivery form) and `anc-register.spec.ts` 4 of 4.
- Playwright full suite: 229 passed (rebuilt production app, after a CSS fix that keeps the delivery fields inside the narrow register column).

**Next:**
- The ANC and PNC contact schedules, once the owner supplies clinically approved schedules.
- Recording a delivery for a mother first seen at PNC.
- MOH 405 and postnatal register exports, after the forms and KHIS mapping are verified.

---

## 2026-12-06 — Claude — ANC pregnancy episodes and register (branch `claude/anc-pregnancy-episode`)

**What:** the first ANC slice (MWEIN_HMIS §5, Phase 2). BUILD_PLAN §16, DHA matrix I-8. Migration `20261209090000_anc_pregnancy_episodes` (additive; rollback in `ROLLBACK.md`). PR #44 (Family Planning) was merged to main first, after green CI.
- Pregnancy episodes: the first ANC assessment registers the pregnancy and every later ANC visit becomes a numbered contact. One open pregnancy per patient. A closed pregnancy is final in the database.
- The ANC assessment shows a pregnancy banner: contact number, EDD, gestation today and G/P.
- New "ANC register" screen (Specialty clinics; clinicians and medical director) with views for open, high-risk, missed-next-contact, past-EDD and closed pregnancies, plus outcome recording.
- Not built: the ANC contact schedule (needs verified Kenyan guidance and clinical approval), MOH 405 register export, delivery/PNC linkage, ultrasound re-dating.

**Tests:**
- vitest 1631 passed (38 new); tsc clean.
- `verify-migrations.mjs` passed with a new ANC block, which refuses:
  - a second open pregnancy;
  - para ≥ gravida;
  - closing without an outcome;
  - an unknown outcome;
  - moving a pregnancy to another patient;
  - editing or deleting a closed pregnancy;
  - moving or deleting a contact.
- Native E2E exit 0, with new steps 192–196:
  - registration once, updated from the opening visit;
  - contact 2 leaves the registration unchanged;
  - high-risk and missed-contact views; reception gets 403; register reads are audited;
  - final closure; the database refuses an outcome edit;
  - an overdue pregnancy's outcome is required before a new registration.
- Playwright: `anc-register.spec.ts` 4 of 4, including 390 px.
- Playwright full suite: 223 passed and 1 failed. The failure was `authenticated-workflows.spec.ts` "blocks senseless ANC counts": its `/^ANC/` button selector now also matched the new "ANC register" menu entry. The selector was scoped to the service-point cards. After that, `anc-register.spec.ts` and `authenticated-workflows.spec.ts` were re-run and all passed; the full suite was not re-run after this spec-only change.

**Next:**
- The ANC contact schedule, as an admin-configured table that stays inactive until clinically approved, once the owner supplies the approved schedule.
- Then delivery and PNC linkage.

## 2026-12-06 — Claude — Family Planning consultation exception (branch `claude/fp-consultation`)

**What:** the owner's Family Planning charging rule (UX/UI brief). BUILD_PLAN §15, DHA matrix I-7. Migration `20261208090000_fp_consultation_rule` (additive; rollback in `ROLLBACK.md`).
- Each clinic has a consultation rule. Family Planning charges only when a clinician adds the fee; every other clinic still charges at check-in.
- FP has check-in name "Family Planning" and tariff `CONSULT-FAMILY PLANNING`, and is **open for check-in**: the owner confirmed the prices and asked for it to open. It opens only where its tariff is an active KES item; administrators can close it in the clinic registry.
- Clinicians get a "Consultation fee" panel on the Procedures step. Adding the fee needs a reason, which is audited (`CONSULTATION_CHARGE_ADDED`). Repeat or concurrent requests return the one stored fee.
- Owner's prices seeded once per facility, never overwriting: FP consultation KES 500, IUCD insertion 1,500, IUCD removal 500, implant removal 500.
- Not built: FP clinical content (method records, follow-up schedules, MOH FP register). It needs verified MOH guidance and clinical approval.

**Tests:**
- vitest 1554 passed; tsc clean.
- `verify-migrations.mjs` passed, including the new FP block (rule constraint, opens only with a usable tariff, once-only tariff, no overwrite).
- Native E2E exit 0, with new steps 188–191:
  - FP open for check-in with its rule;
  - no fee at check-in;
  - reception gets 403 and a short reason gets 422;
  - 3 concurrent requests plus a replay leave one KES 500 line and one audit;
  - the procedure prices.
- Playwright: `fp-consultation-charge.spec.ts` 3 of 3, including 390 px. Full suite 219 passed and 1 failed: `clinic-registry.spec.ts`, which still expected FP to say "Module not built". That spec was updated to the new behaviour and then passed 3 of 3. The full suite was not re-run after that spec-only change.

**Follow-up (same branch):** the owner confirmed the FP prices are current and asked for the clinic to open. The migration and seed now open FP wherever its tariff is usable.

**Next:** FP clinical module, after clinical sign-off.
## 2026-12-06 — Claude — Stack merged; old PRs reviewed; cancellation guards (branch `claude/cancellation-guards`)

**Merged to main (owner asked):** #38, #39, #40. main CI after merge: platform and legacy both green.

**Older PRs reviewed against main (owner chose the outcome for each):**
- #1 closed as superseded (main removed those root files on purpose).
- #4 closed as superseded. Follow-up: claims dashboard and extra claim statuses on main's payer design, with deadlines from the SHA contract profile, not constants.
- #8: privacy/DPIA documents ported in #41 (hosting-ID evidence folder left out); close #8 when #41 merges.
- #12: website part ported in #42 (the `legacy/` move is held until the owner confirms how the root app is hosted); close #12 when #42 merges.
- #11: guards ported here; close #11 when this merges. Frontline clinical roles were NOT given `visit.cancel` (owner decision).

**What (this branch):** DHA matrix I-6.
- More cancellation blockers: clinical closure, signed clinical documents, pending payments, claims in any non-draft state. Blocker text no longer names clinical services. The emergency safeguard also covers "Other cover unavailable".
- Found by the native E2E: a discount-only invoice reads PART_PAID, so PART_PAID alone no longer blocks; a CONFIRMED payment or PAID status does.
- Cancelled visits refuse specimen, laboratory and imaging writes, claim progression (now read inside a retried transaction) and saving/signing an unsigned clinic document.
- Cancel voids only DRAFT/REQUESTED orders and only the facility's own appointment.
- No migration.

**Tests:** vitest 1584 passed; tsc clean; native E2E exit 0; Playwright full suite 217 of 217.

---

## 2026-12-06 — Claude — Item 10c consultation charge; registration retry (branch `claude/today-queues`)

**What:**
- New native E2E step `scripts/e2e-consultation-charge.mjs` (run from `e2e-outpatient.mjs` with synthetic data only). It proves the visit keeps exactly one KES 500 consultation line across:
  - concurrent replayed check-ins, and a repeated independent check-in (409 with the existing visit);
  - queue transfers to consultation, back to triage and to consultation again;
  - a payer change from cash to SHA and back (the synthetic patient has a synthetic SHA number, as the coverage route requires);
  - a direct second consultation insert, which storage refuses.
- BUILD_PLAN: the consultation-charge rule is now Done. DHA matrix I-5.
- Fix: patient registration (`POST /api/patients`) now runs in `workflowTransaction`, so a known-aborted serialization conflict retries as a new transaction instead of returning 409. Found when the full Playwright suite failed once on `payment-replay.spec.ts` (registration 409 under load).

**Tests (this commit):**
- vitest 1545 passed (new registration retry test); tsc clean.
- Native E2E passed, including steps 184–186 (item 10c).
- Playwright full suite against the production build: 217 of 217 passed (the previous run on the same branch before the fix had 216 passed, 1 failed in `payment-replay.spec.ts`).

**Next:**
1. Phase 4 Family Planning consultation exception, once the owner confirms prices.
2. PR #38 still needs the owner's call on the lab-verification retry budget (see PR comment).

---

## 2026-12-06 — Claude — Today & Queues (branch `claude/today-queues`), item 10b

**What:** a facility-wide view of today's visits (MWEIN_HMIS §3, the UX brief's queue list). BUILD_PLAN §14, DHA matrix I-4. No schema change.
- `GET /api/today` requires `visit.read`. It returns the Nairobi day's visits plus any still open, is facility-scoped and access-audited (TODAY_QUEUES), and is capped at 300 rows. It returns identity and workflow state only.
- The "Today & Queues" screen sits under Home:
  - Summary tiles and department counts with the longest wait.
  - Search, plus clinic and status filters.
  - Ordering by clinical priority, then wait.
  - "Open" takes the user to their own department screen.
  - Refreshes every 30 s; a failed refresh keeps the last data and says how old it is.
- The waiting-room display shows anonymized clinic tokens (OPD-001…), numbered by arrival.

**Tests:**
- vitest 1544 passed, including `today-queues.test.ts` (6) and `api/today/route.test.ts` (4).
- tsc clean.
- Native E2E passed, with a new step: facility scope, field allowlist, unique tokens, priority order and the access audit.
- `e2e/today-queues.spec.ts` 5 of 5, including 390 px.
- Screenshots were sent to the owner.

**Found and fixed during the work:** the first display tokens used the visit-number tail and repeated (OPD-002 many times). They are now numbered per clinic by arrival.

**CI:** PR #38 had one failing platform run on `local-reports.spec.ts:14`, an unrelated flake; the other run of the same commit passed, and a re-run was requested. A separate task was suggested to stabilise that test and `triage-consolidation.spec.ts:60`.

**Next:**
1. Item 10c: consultation-charge replay across transfer and payer change.
2. Phase 4 Family Planning consultation exception with the owner's prices.

---

## 2026-12-06 — Claude — Invoice discounts (branch `claude/invoice-discounts`, PR #39); #37 merged

**Merged:** PR #37 (`codex/encounter-workspace` into `main`) merged at `1122754` after green CI. PR #38 (clinic registry) now shows only its own 2 commits against `main`.

**CI flake fixed on #38 (`95304a1`).**
- Problem: `check-in-reliability.spec.ts:159` intermittently got 409 "The record changed".
- Cause: check-in retried only Prisma P2034/P2002, three times. A raw SQLSTATE 40001 abort surfaced when worklist polling appended access audits at the same moment.
- Fix: use the shared `isRetryableTransactionConflict` classifier, with five attempts and a short jitter.
- Evidence: locally 3 of 8 repeats failed before the fix; 10 of 10 passed after.

**Invoice discounts** (`8ced9df`; BUILD_PLAN §13, DHA matrix I-3):
- Cash visits only, at most 10% cumulative of the charges.
- Enforced in the API in whole cents, and again by a trigger under an invoice lock.
- Audited, idempotent, reversible once, never deleted.
- Active discounts count like confirmed payments in every balance; cash takings never include them.
- Tests:
  - vitest 1534 passed.
  - tsc clean.
  - `test:migrations` passed, including the discount block.
  - Native E2E 249 steps passed, 3 of them new.
  - `e2e/invoice-discounts.spec.ts` 4 of 4.
  - Full Playwright suite (one worker): 211 passed, 1 failed. The failure was `triage-consolidation.spec.ts:60`, a timing-dependent retry test unrelated to billing; it then passed 5 of 5 when run alone.

**Next:**
1. Item 10b: Today & Queues dashboard.
2. Item 10c: consultation-charge replay across transfer and payer change.
3. A discount line in finance reports, with the reporting phase.

---

## 2026-12-06 — Claude — Stack merged; clinic registry (branch `claude/clinic-registry`)

**Merge (owner asked: "merge all the PRs into main").** PRs #14–#36 were merged into their bases. The side branches (#14/#20, #15, #17, #18) conflicted with the main chain. The conflicts were resolved on those branches by keeping both sides, then tested together:
- vitest 1500 passed; `test:migrations` 68 migrations; native E2E 242 steps; Playwright 206 passed (one worker).
- Two semantic fixes: cash refills now open a cashier task, and the E2E data was corrected (commit `db71d60`).
- PR #37 takes `codex/encounter-workspace` into `main`. It merges when CI is green.
- Not merged: #1, #4, #8, #11 and #12. They are the owner's or Codex's PRs, stale against `main`, and #12 is a draft. They need the owner's decision.

**Clinic registry** (BUILD_PLAN §12, DHA matrix I-2). Tests on the branch:
- vitest: new `clinic-registry.test.ts` (8) and `api/clinics/[code]/route.test.ts` (9), plus 3 new check-in tests.
- `test:migrations` registry block passes.
- Native E2E has 3 new steps (245 total).
- `e2e/clinic-registry.spec.ts` passes 2 tests, including a 390 px check.

**Next:**
1. Item 10d: invoice discounts with the 10% cumulative cap.
2. Item 10b: Today & Queues dashboard.
3. Item 10c: consultation-charge replay across transfer and payer change.

**Owner decisions still open:**
- D1–D8 (§0).
- Fund-name mapping (PHC→PHF, POMF→POMSF).
- New vs follow-up definition for the OPD register.
- Whether the stale PRs #1, #4, #8, #11 and #12 should be closed or rebased.

---

## 2026-12-06 — Claude — Two intermittent Playwright failures fixed (one app bug, one test race)

**Branch:** `claude/hopeful-wozniak-haux4o` (from `main` @ 1122754).

**1. `e2e/local-reports.spec.ts:14`: app bug.**
- **Cause:** `PATCH`/`POST /api/reports/local` ran a bare Serializable `db.$transaction` with no retry. After "Save draft changes", the workstation refreshes the month list. That `GET` writes a `SENSITIVE_DATA_ACCESSED` disclosure event to the same facility `AuditChainHead`. When the following "Request review" PATCH overlapped it, PostgreSQL aborted the PATCH at `appendAudit`'s `SELECT … FROM "AuditChainHead" … FOR UPDATE` with 40001. `apiError` mapped that to 409 "The record changed while it was being saved", so the heading stayed DRAFT.
- **Evidence:** In CI run 47667770326 attempt 1 (commit 95304a1), test 95 failed at about 15:39:45–52. The Postgres service log shows `could not serialize access due to concurrent update` on that audit-head statement at 15:39:46.323. The race did not reproduce locally (the original route passed 20 of 20 here), so the CI log is the evidence.
- **Fix:** Both writers now use the existing `workflowTransaction` (Serializable, 3 attempts with backoff on P2034/40001/40P01). A real concurrent edit is still a 409: on retry, the version check fails explicitly, and the spec's `[200, 409]` concurrent-SAVE assertion still passes.
- **New unit test:** a P2034 is re-run, not returned.
- **Spec change:** the spec now uses a unique synthetic source reference per run. Before this, `--repeat-each` failed on iteration 2+ with a strict-mode violation, because the reports from earlier runs for 2026-09 shared the same row name. This was a repeatability problem only, not the CI flake.

**2. `e2e/triage-consolidation.spec.ts:60`: test race.**
- **Cause:** `expect(bodies).toHaveLength(2)` ran synchronously right after `click()`. The retry POST reaches the `page.route` handler asynchronously, after the click resolves.
- **Fix:** `await expect.poll(() => bodies.length).toBe(2)`. The UI was already correct.

**Commands (from `platform/`, local Postgres 16, synthetic fixture data, production build, `E2E_PRODUCTION=1 E2E_HOLD=1 node scripts/e2e-outpatient.mjs`, Playwright against the held fixture with `--workers=1 --trace off`):**

| Command | Result |
|---|---|
| `npx playwright test e2e/local-reports.spec.ts:14 --repeat-each=20` | 20 passed |
| `npx playwright test e2e/triage-consolidation.spec.ts:60 --repeat-each=20` | 20 passed |
| `npm run lint` | pass |
| `npm test` | 148 files / 1501 tests passed |

**Not done:**
- The full browser suite and `npm run test:e2e` were not re-run.
- The `sourceSha256` for `reports/local` in `certification/audit-route-review.json` was deliberately not re-pinned, so `ops:audit-coverage` reports the route as `requires-classification` until it is independently reviewed.

**Follow-up (same branch): retry fix applied to the other audited Serializable writers.**
- **Converted to `workflowTransaction`:** 18 routes (19 call sites). Each one ran a bare Serializable `db.$transaction` with `appendAudit` and no retry:
  - `admin/users/[id]/mfa-recovery`, `patients/[id]/identity-reconciliation`, `referrals`, `surveillance` (PATCH)
  - `invoices/[id]/discounts/[discountId]/reverse`, `invoices/[id]/claims`, `invoices/[id]/shares`, `queues`
  - `payers`, `payers/[id]`, `payers/[id]/rules`, `payers/[id]/rules/[ruleId]`, `clinics/[code]`, `billing/shifts`
  - `appointments/[id]/status`, `supply` (main write), `visits/[id]/coverage` (both), `visits/[id]/refill-appointments`
- **Retry safety:** every converted callback was checked for writes to outer variables and for non-database side effects. None were found: every mutable variable is declared inside the callback, so each attempt starts fresh.
- **Left unchanged, already self-retrying:** addenda, discounts POST, payments, dispense, visits POST, refills, clinic-documents. Their loops also retry P2002 on purpose.
- **`service-points` (assessment save) now retries too, at the owner's request.** It previously had a deliberate no-retry test. Every attempt re-reads the visit and re-checks `expectedRevision`, so a real concurrent save still returns `ASSESSMENT_REVISION_CONFLICT` (409). Only aborts caused by unrelated writers are absorbed. `LINK_PATIENT` in the same transaction is an idempotent upsert.
  - In `src/lib/service-assessment-audit.test.ts`, the "does not silently retry" cases are replaced by three tests: one abort, then success (exactly one commit); every attempt aborted (409, nothing committed); and a concurrent save between attempts (revision conflict, nothing committed).
  - The guard's by-design exception list is now empty.
- **Not converted:** transactions at the default isolation level. Under Read Committed, `FOR UPDATE` on the audit head waits for the lock instead of aborting.
- **New guard:** `src/lib/serializable-retry-coverage.test.ts` fails if any route adds a bare Serializable transaction outside the self-retrying and by-design lists. Checked: restoring the old `payers` route makes it fail.
- **Commands:**

  | Command | Result |
  |---|---|
  | `npm run lint` | pass |
  | `npm test` | 167 files / 1674 tests passed (after the service-points change) |

  The browser suite was not re-run for this follow-up.
- **Audit review hashes:** 10 of the changed routes had pinned `sourceSha256` reviews and now show as `requires-classification`: mfa-recovery, appointments status, billing shifts, claims, identity-reconciliation, queues, referrals, supply, surveillance, service-points. As with `reports/local`, they were deliberately not re-pinned.

**Next:**
- Independent review of the route changes, then re-pin the 11 affected hashes (including `reports/local`).
---

## 2026-12-06 — Claude — Payer slice implemented (SHA main cover, co-pay, cash, other insurers)

**Assignment:** owner instruction to implement payer handling, plus a DHA compliance step for every increment. The owner's master requirements (`MWEIN_HMIS.docx`) were received and reconciled in BUILD_PLAN §10.

**Branch:** `claude/payer-coverage`, from `claude/opd-phase1-plan` (805bea9), which is from `codex/encounter-workspace` @ 8280430. **Not pushed** (B1 still stands).

**Commits:**
- `f16b3f9`: schema, migration `20261206090000_payer_coverage` (with `ROLLBACK.md`), domain library, APIs and route tests.
- `d5e17ad`: Next.js 16.4.3 to 16.4.6 (closes the Next advisories; D7).
- `4974554`: check-in payer fields, billing split panel, payer register UI, E2E module `scripts/e2e-payer-coverage.mjs`.
- This docs commit adds `docs/DHA_COMPLIANCE_MATRIX.md` and updates BUILD_PLAN §0, §8, §9 and §10.

**Commands run on `4974554` (from `platform/`, Node 22.23.5, PGlite, synthetic data):**

| Command | Result |
|---|---|
| `npm run lint` | pass |
| `npm test` | 139 files / 1413 tests passed |
| `npm run test:migrations` | pass. 61 migrations, including the payer constraint and trigger checks. |
| `npm run vercel-build` | pass |
| `E2E_PRODUCTION=1 npm run test:e2e` | pass, 219 checks, including payer scenarios A–D |
| `npm run test:browser` (Playwright) | 173 passed |
| `npm audit --omit=dev` | 6 moderate, all in the exceljs/archiver/glob/rimraf/zip-stream chain. Next advisories are cleared. |

**Not done:**
- Independent review. The new and changed routes are `requires-classification` in `certification/audit-route-review.json`; Claude deliberately did not pin its own work.
- Manual UI walkthrough.
- GitHub CI (branch not pushed).
- Clause-level DHA mapping (framework PDF unreachable: DNS failure).

**Known limitations:**
- No live SHA eligibility or claim submission (preparation only, unchanged).
- No WAIVER payer type.
- No per-scheme tariffs or benefit limits.
- Contribution rules hold only what finance managers enter, with an evidence reference.

**Blockers:**
- B1 (push access) still stands.
- B2: D1–D3, D5, D6 and D8 are still open.
- B4: the DHA framework PDF is needed for clause references.
- B5: owner to confirm "SHA PHC" = `PHF` and "SHA POMF" = `POMSF`, and current SHA co-pay policy for each fund.

**Next steps:**
1. Owner pushes `claude/payer-coverage`, or grants access.
2. An independent reviewer (Codex or a human) reviews the diff and pins the route hashes.
3. Owner answers D3, D5 and D8, then backlog item 2 (allergy lifecycle, P0) starts.

---

## 2026-12-06 — Claude — Phase 1 OPD audit and plan (docs only)

**Branch:** `claude/opd-phase1-plan`, created from `origin/codex/encounter-workspace` @ `8280430`. Commit SHA: see `git log -1 claude/opd-phase1-plan`. The commit is local to the audit container and **not pushed** (see Blockers).

**Changed:**
- `AGENTS.md` and `CLAUDE.md` added at the repository root from the collaboration kit. Neither existed at root before, so nothing was overwritten. `AGENTS.md` gains a "Repository notes" section covering the canonical app, baseline branch, verification commands and migration ordering. `platform/AGENTS.md` (Next.js rules) is untouched.
- `docs/BUILD_PLAN.md`: audit, gap analysis, Phase 1 contract, risks, acceptance criteria and backlog.
- `docs/HANDOFF.md`: this file.
- No application code, schema or migration changed.

**Commands run (from `platform/`, Node 22.23.5, synthetic/isolated data only):**

| Command | `main` @ ffe292f | `codex/encounter-workspace` @ 8280430 |
|---|---|---|
| `npm ci` | pass | pass |
| `npm run db:generate` | pass | pass |
| `npm run lint` | pass | pass |
| `npm test` | 86 files / 403 tests passed | 133 files / 1361 tests passed |
| `npm run test:migrations` | pass (49 migrations verified) | pass |
| `npm run vercel-build` | not run | pass on the second attempt. The first attempt stopped on Next's security-advisory notice. |
| `E2E_PRODUCTION=1 npm run test:e2e` | fail: no `.next` build present (ordering issue, not a code defect; CI builds first) | pass, 213 checks |
| `npm run test:browser` | not run | **not run** |
| `npm audit --omit=dev` | not run | 7 moderate: next (≤16.4.4, several advisories); glob/archiver/rimraf/zip-stream via exceljs |

**Not done:** Playwright browser tests. Manual UI walkthrough. GitHub Actions status could not be read (no GitHub API access from this session).

**Key findings (details in BUILD_PLAN §2):**
1. `main` is stale. The deployed v1.8.0 line is `codex/encounter-workspace` (180 commits ahead).
2. Patient safety: allergies cannot be recorded (no write path for `Allergy`), so prescribing allergy checks never fire.
3. There is no payer/coverage on the visit. The payer is chosen only when a claim is drafted.
4. One visit supports only one signable encounter, and the clinic is free text. This blocks the multi-clinic architecture in AGENTS.md.
5. A follow-up date does not create an appointment.
6. There is no OPD line-list register and no new/revisit definition.
7. `order.write` is granted but never enforced.

**Branch housekeeping, for the human:**
- Fully merged into `main`, safe to delete: `codex/clinic-flow-improvements`, `codex/dha-readiness-remediation`, `codex/main-action-fixes`, `codex/mwein-cloud-emr`, `codex/outpatient-access-evidence`, `codex/outpatient-production-consolidation`, `codex/public-website-release`, `codex/unified-patient-workflow`, `fix/platform-release-and-privacy-audit`.
- Unmerged and in need of an owner decision: `codex/visit-cancellation-access` (own migration; not in encounter-workspace), `feat/sha-benefit-engine` (stale; schema change), `codex/website-efficiency-and-repository-order` (website only), `codex/dpia-operational-pack`, `codex/live-operations-metrics` (very stale), `mbiti001-patch-1` (very stale bulk upload).
- `codex/encounter-pharmacy-workflow` is the same commit as `codex/encounter-workspace`. `codex/mwein-platform` and `codex/staff-multiple-roles` are contained in it.

**Blockers:**
- B1: Claude could not obtain push access to `mbiti001/mwein` from this session, so this branch is not on GitHub. The human must push it, or grant access and ask Claude to push.
- B2: Human decisions D1–D8 (BUILD_PLAN §0) are needed before implementation.
- B3: The collaboration kit's `CODEX_PROMPT.md` was not among the files provided to Claude, so it has not been added.

**Next steps (exact):**
1. Human reviews `docs/BUILD_PLAN.md` and answers D1–D8 (an inline edit in §0 is fine).
2. Human promotes `codex/encounter-workspace` to `main` (D1) and pushes `claude/opd-phase1-plan` (or merges these docs into `main`).
3. Human starts Codex with `CODEX_PROMPT.md`, pointing it at BUILD_PLAN §8 items 1–3, on branch `codex/opd-phase1` from the new `main`.
4. Codex appends an entry here per PR with SHA, diff summary and the exact command output for each §7 check. Claude then reviews using the severity scale in BUILD_PLAN §8.

## 2026-12-08 — Release checklist for the next production release (Claude)

- Added `platform/certification/releases/RELEASE_CHECKLIST_1.9.0.md`, a draft and not executed. It covers releasing `main` (1b20dd1 or later) over live 1.8.0 (`e24baeaf`): 14 migrations, backup and restore check, payer permission provisioning, staged deploy, verification, promotion, evidence and rollback.
- **Blocking finding:** no migration creates the `CatalogItem` `CONSULT-MEDICINE REFILL` (only `scripts/bootstrap.mjs` creates it). `POST /api/visits` returns 409 for any non-emergency check-in without an active KES tariff, so refill check-ins would fail in production until a finance manager creates the tariff (KES 0.00) or a seeding migration ships.
- `20261206130000_single_charge_per_service` aborts if production already has duplicate order or consultation charges. The checklist includes the read-only pre-check queries.
- Next: the owner answers the checklist's open questions (version number, how the refill tariff is created, FP tariffs, who runs the production steps). Production steps need credentials that this agent session does not have.
- Follow-up (same day): added migration `20261212090000_medicine_refill_tariff` (additive, with ROLLBACK.md). It seeds `CONSULT-MEDICINE REFILL` as KES 0.00, the bootstrap value, with one price version per facility, using `ON CONFLICT DO NOTHING`. `npm run test:migrations` now verifies it is seeded once, the REFILL clinic points at it, and re-running neither overwrites nor duplicates the item. Checklist updated: 15 migrations, and `EXPECTED_MIGRATION=20261212090000_medicine_refill_tariff`.

## 2026-12-11 — 1.9.0 reserved (Claude)

- The owner chose version **1.9.0** and approved the seeded Family Planning prices. 1.9.0 is reserved in `platform/certification/releases/versions.json` (status `reserved`, like 1.8.0 was), and `package.json`/`package-lock.json` are bumped. `src/lib/release.test.ts` passes.
- Next: after this merges, the merge commit on `main` is the candidate to freeze (checklist step 1). Then CI, the all-agent test/retest gate, and the tag `mwein-v1.9.0`. Steps 3–7 need the production credential holder.

## 2026-12-11 — 1.9.0 retest findings and fixes (Claude)

The retest of frozen candidate `31e10f7` did not pass, so no tag was created.

- **Hosted CI failed on `main` at 31e10f7.** In `verifyConcurrentResultHandoff`, 1 of 60 parallel lab/imaging verifications got a 409 after using up its retries (`HANDOFF_TRANSACTION_ATTEMPTS = 8`, about 3.8 s window). The identical tree (`340b762`) had passed twice, so the failure is intermittent. All 60 writers serialise on the facility `AuditChainHead`, so the last one needs about 60 transaction-lengths of retry window. **Fix:** 10 attempts, about 6.4 s worst case, inside `maxDuration` 30 s. The unit test now bounds the worst-case wait to 6–7 s.
- **Major (workflow reviewer, confirmed): Medicine refill visits could never be closed.** After pharmacy, `advanceAfterService` treats a refill-only visit as signed and sends it to billing. But billing completion (`visitCompletionBlockers`) and payment auto-completion required a signed encounter, a disposition and `clinicallyClosedAt`, which a refill-only visit never has. The visit stayed active, and the patient's next check-in was refused ("already has an active visit"). The E2E hid this by closing the visit with a direct SQL UPDATE.
  - **Fix:** `isRefillOnlyVisit` (Medicine refill clinic with no encounters) completes once pharmacy has handed the visit to billing (AWAITING_PAYMENT), its orders are resolved and the invoice is covered. A refill escalated to a clinician follows normal closure. The billing "Complete visit" button is enabled for it. The audit `afterHash` is `REFILL_ONLY:<time>`. The E2E now completes the refill visit through `/api/visits/[id]/complete` and checks the state and audit.
- **Other reviewer findings, not fixed here (need an owner decision):**
  - **Possible migration blocker:** `20261206090000_payer_coverage` adds `ClaimLine_amounts_check (amount > 0)` as a validated constraint. 1.8.0 could store 0.00 claim lines (for example an Emergency 0.00 consultation ticked into a claim), so `migrate deploy` would fail on production if any exist.
    - Read-only preflight: `SELECT count(*) FROM "ClaimLine" WHERE "amount" <= 0;`
    - The same constraint makes a 1.9.0 claim that includes a 0.00 line (Emergency or refill consultation) fail with a database error instead of a 422.
  - **Minor:**
    - coverage PATCH after closure or claim;
    - a discount surviving a switch to payer cover;
    - a discount refused on a PAID invoice that gained new lines;
    - a discount reversal reopening a completed visit;
    - a delivery without ANC de-duplicated only by exact date;
    - legacy allergies with an old severity value cannot be ended;
    - the payer-share lock ignoring REJECTED claims;
    - incomplete ROLLBACK.md notes;
    - the `InvoiceDiscount_reversedById` FK differs from the schema (RESTRICT vs SET NULL).
- **Passed on 31e10f7, locally:** lint, types, unit (1,675), migrations (75 applied, 17 checks), audit coverage (0 gaps), assessment history store, build, and E2E. The dependency audit shows no high-severity issues (5 moderate, via exceljs → glob). The authorization and facility-isolation review passed.

## 2026-12-11 — Zero-amount claim lines (Claude)

- **Migration reviewer's blocker, confirmed:** `20261206090000_payer_coverage` added `ClaimLine_amounts_check (amount > 0)` as a validated constraint. 1.8.0 could store 0.00 claim lines (an Emergency consultation ticked into a claim), so `migrate deploy` would have failed on such a database ("violated by some row"). The new `test:migrations` legacy check reproduced it.
- **Fix:**
  - The constraint is added `NOT VALID`: existing lines are kept, and new or changed lines are checked. This is an edit to an unreleased migration that production has not applied.
  - `test:migrations` now seeds a 0.00 claim line at the 1.8.0 head (`20261109183000_order_price_handoff`), applies every later migration, and checks that the line is kept and that a new 0.00 line is refused.
  - The claims route returns 422 "… has no charge and cannot be claimed" instead of a database error, with or without cover. The billing claim form no longer ticks or allows no-charge lines.
  - Notes added to the payer_coverage ROLLBACK.md and the release checklist.
