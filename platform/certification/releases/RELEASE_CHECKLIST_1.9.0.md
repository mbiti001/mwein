# Release checklist: 1.9.0

Status: **draft, not executed.** Nothing in this file has been run against production. The release owner fills in each `[ ]` with evidence (who, when, output) and copies the results into the dated evidence JSON.

The general rules are in [README.md](README.md) and [OPERATIONS.md](../../OPERATIONS.md#mandatory-independent-test-and-retest-gate). This file applies them to the gap between 1.8.0 and current `main`.

## 0. Starting point

| | Value |
|---|---|
| Live baseline (per ledger) | 1.8.0, source `e24baeafc2b312649c116c70538acb7f273d4e95`, deployment `dpl_GqyVZE2MoifC7Gdyg13vr5SAw6Bz`, migration `20261109183000_order_price_handoff` |
| Candidate source | `main` at `1b20dd1` or later; freeze an exact full SHA in step 1 |
| Scope | 215 commits and about 280 platform files since 1.8.0, including **15 schema migrations** (1.8.0 had none) |
| Patient-use status | 1.8.0 is an "engineering pilot, patient use on hold". This release does not change that. Patient use still requires `ops:patient-use-verify` and owner approval. |

## 1. Freeze and allocate

- [ ] Fetch `main` and tags. Confirm no other contributor has reserved 1.9.0 in `versions.json`.
- [ ] Freeze the candidate: record the full 40-character SHA as `EXPECTED_RELEASE_SHA`.
- [ ] Bump `platform/package.json` `version` from `1.8.0` to `1.9.0`. Add a `versions.json` entry with status `candidate` (not `deployed`). Land this as a normal fast-forward commit. **This commit becomes the frozen SHA.**
- [ ] CI is green on the frozen SHA: unit tests, typecheck, lint, `npm audit`, `ENFORCE_AUDIT_COVERAGE` audit-coverage check, `vercel-build`, and the Playwright suite against the production-build fixture.
- [ ] Complete the all-agent independent test/retest gate on the frozen SHA. Record each reviewer, scope and result.
- [ ] Create the tag `mwein-v1.9.0` at the frozen SHA. If the tag already exists remotely, its target must match.
- [ ] Build the archive and record its sha256 and size, with the same scope as 1.8.0 (platform plus root `.vercelignore`).

## 2. Pre-deploy checks against production (read-only)

- [ ] `GET /api/health` on the live origin reports source `e24baeaf…`. If it reports something else, stop: another release went out and must be reconciled first.
- [ ] Confirm the live database's latest applied migration is `20261109183000_order_price_handoff` and there are no failed or partially applied rows in `_prisma_migrations`.
- [ ] Confirm the Vercel project settings: `autoAssignCustomDomains: false` and preview deployments disabled. Record the current alias inventory.

## 3. Backup (mandatory: this release migrates the schema)

- [ ] Run `DATABASE_URL=<prod> BACKUP_DIR=<secure path> npm run ops:backup`. Record the file name, size and checksum.
- [ ] **Verify the backup restores** into a disposable database, not production. Record row counts for `Patient`, `Visit`, `Invoice` and `AuditEvent`, and confirm the audit-chain head matches.
- [ ] Keep the backup until 1.9.0 has run cleanly for an agreed period.

## 4. Migrations

- [ ] Run `npm run release:migrate` (`prisma migrate deploy`) with the production `DATABASE_URL`, from the frozen SHA. Apply these in order:

| Migration | Notes |
|---|---|
| `20261206090000_payer_coverage` | **Seeds the SHA payer** |
| `20261206100000_allergy_lifecycle` | |
| `20261206120000_follow_up_appointment` | |
| `20261206130000_single_charge_per_service` | Adds partial unique indexes (one charge per non-medicine order; one `CONSULT-%` fee per invoice). **Aborts on existing duplicates**, so run the pre-check below first. |
| `20261206150000_eprescription_portal_fields` | |
| `20261206170000_prescription_refills` | |
| `20261206190000_refill_expiry_gap` | |
| `20261206210000_refill_appointments` | |
| `20261207090000_clinic_registry` | **Seeds `ClinicService` rows**, including REFILL with tariff `CONSULT-MEDICINE REFILL` (see step 5) |
| `20261207120000_invoice_discounts` | |
| `20261208090000_fp_consultation_rule` | **Seeds the FP consultation `CatalogItem` and price version** |
| `20261209090000_anc_pregnancy_episodes` | |
| `20261210090000_delivery_pnc_linkage` | |
| `20261211090000_delivery_without_anc` | |
| `20261212090000_medicine_refill_tariff` | **Seeds `CONSULT-MEDICINE REFILL` (KES 0.00) per facility**, never overwriting an existing item. Final migration: `EXPECTED_MIGRATION` |

- [ ] Pre-check for duplicates on production (read-only). Both queries must return 0 rows:
  ```sql
  SELECT "orderId" FROM "InvoiceItem" WHERE "orderId" IS NOT NULL AND "serviceCode" NOT LIKE 'MED-%' GROUP BY "orderId" HAVING COUNT(*) > 1;
  SELECT "invoiceId" FROM "InvoiceItem" WHERE "serviceCode" LIKE 'CONSULT-%' GROUP BY "invoiceId" HAVING COUNT(*) > 1;
  ```
- [ ] For information, run this read-only query: `SELECT count(*) FROM "ClaimLine" WHERE "amount" <= 0;`. Any 0.00 claim lines from 1.8.0 (for example a claimed Emergency consultation) are kept: `ClaimLine_amounts_check` is added `NOT VALID`, so it checks only new or changed lines. Record the count in the evidence.
- [ ] Before running, the release owner reads each migration's `ROLLBACK.md`, and rehearses the full sequence against a restored copy of the step 3 backup.
- [ ] Afterwards, `_prisma_migrations` shows all 15 rows as finished, none rolled back.

## 5. Data provisioning (owner-approved)

- [ ] **Payer permission.** Run `APPROVE_PAYER_ROLE_MAP=true node scripts/release-payer-permissions.mjs`. It grants `payers.manage` to FINANCE_MANAGER only. This is the only new permission since 1.8.0; the migrations insert none.
- [ ] **Medicine-refill tariff.** Formerly a blocking gap: only `scripts/bootstrap.mjs` created `CONSULT-MEDICINE REFILL`, and `POST /api/visits` refuses non-emergency check-in without an active KES tariff, so every refill check-in would have failed. Migration `20261212090000_medicine_refill_tariff` now seeds it. Afterwards confirm the item exists, active, KES 0.00, for each facility. If an item with that code already existed, the migration leaves it untouched: check it is active and KES. Then confirm a synthetic refill check-in on the staged deployment (step 6).
- [ ] **Family Planning tariffs.** `20261208090000_fp_consultation_rule` seeds CONSULT-FAMILY PLANNING 500, FP-IUCD-INSERTION 1500, FP-IUCD-REMOVAL 500 and FP-IMPLANT-REMOVAL 500, without overwriting existing codes. Confirm those prices are what the owner wants live. Do not run `bootstrap.mjs` against production.
- [ ] Check that every `ClinicService` row's `tariffCode` has an active KES `CatalogItem`. Any missing tariff blocks check-in for that clinic, except Emergency.

## 6. Deploy staged, not promoted

- [ ] Run `vercel deploy --prod --skip-domain` from the frozen SHA. Record the deployment ID.
- [ ] On the deployment URL, `/api/health` returns 200 with version `1.9.0` and the frozen SHA, and `/api/ready` returns 200.
- [ ] Run `RELEASE_ORIGIN=<deployment url> EXPECTED_RELEASE_SHA=<sha> EXPECTED_MIGRATION=20261212090000_medicine_refill_tariff EXPECTED_RELEASE_VERSION=1.9.0 npm run ops:release-verify`, and it passes.
- [ ] Synthetic smoke tests, using only synthetic patients, clearly labelled and reversed or voided afterwards:
  - log in with MFA;
  - outpatient check-in, triage, consultation and order;
  - **Medicine refill check-in**, which goes to AWAITING_PHARMACY;
  - an invoice with a discount, then a payment;
  - a local report saved twice (revision 2);
  - an ANC check-in with pregnancy evidence;
  - a PNC delivery recorded without ANC.

## 7. Promote

- [ ] Re-check that live `/api/health` still reports `e24baeaf…` (step 2). If it changed, stop.
- [ ] Promote the staged deployment and assign the production alias explicitly.
- [ ] Re-run `ops:release-verify` against the production origin.
- [ ] Re-check that `autoAssignCustomDomains` is still `false`, that preview deployments are still disabled, and that the alias inventory is unchanged apart from the intended production alias.
- [ ] The EMR link on the public site (mweinmedical.co.ke, staff page) opens the production origin, and the login page loads.

## 8. Record

- [ ] Create `certification/releases/<date>-1.9.0.json`, using the 1.8.0 evidence structure: version, source, tag, previous release, archive, migration (`changesToPrismaMigrationsOrSchema: true`, `provisioningPerformed: true`, with the step 5 details), local tests, reviews, CI run, backup, deployment ID and live verification.
- [ ] Change the `versions.json` entry to `deployed`, with `deploymentId` and `evidence`, in a fast-forward commit.

## Rollback

- **Application only** (no data written that needs the new schema): re-promote `dpl_GqyVZE2MoifC7Gdyg13vr5SAw6Bz`. **Caution:** 1.8.0 code was not built against the new schema, so check it against the migrated database before relying on it.
- **Schema:** follow each migration's `ROLLBACK.md` in reverse order (newest first). If any rollback is lossy, restore the step 3 backup instead. A restore discards everything written after the backup, so decide this early and record it.
- Record any rollback in the evidence JSON, with the reason.

## Owner decisions

1. Version: **1.9.0** (owner, 2026-12-11). Reserved in `versions.json`; `package.json` bumped.
2. Family Planning prices as seeded by `20261208090000_fp_consultation_rule` are approved (owner, 2026-12-11).

## Open question

- Who holds the production credentials and runs steps 3–7? This cannot be done from an agent session.
