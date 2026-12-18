# Release checklist: 1.9.0

Status: **candidate.** The owner approved releasing to the live site on 2026-12-19. The live steps run in the GitHub workflow **"Release to the live site"** (`.github/workflows/live-release.yml`). Each stage is started by hand and waits for the owner's **Approve** in the `live-release` environment. Fill in each `[ ]` with who, when and the run link, and copy the results into the dated evidence JSON.

General rules: [README.md](README.md) and [OPERATIONS.md](../../OPERATIONS.md#mandatory-independent-test-and-retest-gate). The repository is public, so the workflow prints counts, migration names and setting names only, never patient data.

## 0. Starting point

| | Value |
|---|---|
| Live baseline | 1.8.0, source `e24baeafc2b312649c116c70538acb7f273d4e95`, deployment `dpl_GqyVZE2MoifC7Gdyg13vr5SAw6Bz`, migration `20261109183000_order_price_handoff` |
| Candidate | `main`, frozen as tag `mwein-v1.9.0` |
| Schema | **19 migrations**, `20261206090000_payer_coverage` → `20261220090000_summary_reports` (`EXPECTED_MIGRATION`) |
| Provisioning | `payers.manage` for FINANCE_MANAGER (`scripts/release-payer-permissions.mjs`). Tariffs (SHA payer, clinic registry, FP prices, refill KES 0.00) are seeded by the migrations without overwriting existing codes. No new environment variables. |
| Patient use | Unchanged: on hold until `ops:patient-use-verify` and owner approval |

## 1. Owner one-time setup
- [ ] GitHub → repository **Settings → Environments → New environment** `live-release`. Tick **Required reviewers** and add yourself. Optionally limit deployment branches and tags to `mwein-v*`.
- [ ] In that environment, add the secret `LIVE_DATABASE_URL`: the live Neon **unpooled** connection string. Find it in Vercel → `mwein-hmis-platform` → Storage → the database → `.env.local` → `DATABASE_URL_UNPOOLED`.
- [ ] In that environment, add the secret `VERCEL_TOKEN`: Vercel → Account Settings → Tokens → Create, scoped to `mbitis-projects`, with a short expiry (for example 7 days). Delete it after the release.

## 2. Freeze
- [ ] Hosted CI is green on the candidate SHA: types, unit tests, migrations, build and browser suite.
- [ ] Independent test and retest gate: reviewers, scope, results and resolutions recorded in the evidence JSON. Unresolved findings block the release.
- [ ] Tag `mwein-v1.9.0` at the frozen SHA and push it. A tag that already exists must point at the same SHA.

## 3. Stage `check` (read-only on live)
- [ ] Live `/api/health` reports source `e24baeaf…`.
- [ ] `live-release-checks before`:
  - the live migrations end at the baseline, with none failed;
  - no duplicate order charges or consultation fees (migration `20261206130000` would abort);
  - the count of 0.00 claim lines is recorded (kept: the check is added `NOT VALID`).
- [ ] Vercel readback (`autoAssignCustomDomains`, `previewDeploymentsDisabled`, protection, production branch, aliases) is recorded.
- [ ] Backup: `ops:backup` of live is restored into the runner's own PostgreSQL. `compare` shows identical Patient, Visit, Invoice and AuditEvent counts and the same audit chain. The dump is deleted with the runner and never uploaded.
- [ ] Rehearsal on the restored copy passes `live-release-checks after`: all 19 migrations, the payer permission, and the required tariffs.

## 4. Stage `migrate-and-stage`
- [ ] **Owner, just before starting:** create the restore point. Vercel → Storage → the live database → Open in Neon → Branches → **Create branch** from `main`, named for example `pre-1.9.0`, at the current point in time. Enter that name as `restore_point`.
- [ ] Workflow:
  - `before` again;
  - `npm run release:migrate`;
  - payer permission;
  - `after` passes on live;
  - `vercel deploy --prod --skip-domain` with `DEPLOYMENT_VERSION`/`RELEASE_BRANCH` set;
  - the deployment URL and ID are printed.
- [ ] **Owner smoke test** on the staged URL, signed in to Vercel. Use clearly labelled made-up patients only, and void or cancel them afterwards:
  - sign in with MFA;
  - outpatient check-in → triage → consultation → order;
  - medicine refill check-in;
  - invoice with a discount, then payment;
  - ANC check-in with pregnancy evidence;
  - PNC delivery without ANC;
  - CWC check-in;
  - Reports → start a MOH 711.

## 5. Stage `promote`
- [ ] Live is still `e24baeaf…` before promotion. The staged deployment belongs to the live project, was built from the SHA and is READY.
- [ ] `vercel promote`, then `ops:release-verify` against `https://mwein-hmis-platform.vercel.app` (SHA, 1.9.0, `EXPECTED_MIGRATION`) and the login page returns 200.
- [ ] `autoAssignCustomDomains` is false (turned off again if promotion flipped it) and previews are still disabled. The alias inventory is unchanged apart from the production alias.
- [ ] The EMR link on the public site still opens the production origin.

## 6. Record
- [ ] `certification/releases/<date>-1.9.0.json` in the 1.8.0 structure, with `changesToPrismaMigrationsOrSchema: true` and `provisioningPerformed: true`, plus the CI run, reviews, backup (Neon branch name and restore-verified counts), deployment ID and live verification.
- [ ] `versions.json`: 1.9.0 → `deployed`, with `deploymentId` and `evidence`.
- [ ] Owner deletes the `VERCEL_TOKEN`. Keep the Neon branch until 1.9.0 has run cleanly for an agreed period.

## Rollback
- **Before `promote`:** nothing to undo on the site, which still serves 1.8.0. The migrations are additive: no column is dropped or renamed, and every new required column has a default. 1.8.0 keeps working on the migrated schema; the new constraints only refuse duplicate charges and invalid new records.
- **After `promote`:** re-promote `dpl_GqyVZE2MoifC7Gdyg13vr5SAw6Bz` (Vercel → Deployments → Promote).
- **Data:** if the data itself must go back, restore the Neon branch `pre-1.9.0` (Neon → Branches → Restore). This discards everything written after the branch was created, so decide early and record it.

## Owner decisions
1. Version **1.9.0** (2026-12-11).
2. Family Planning prices as seeded by `20261208090000_fp_consultation_rule` (2026-12-11).
3. Release to the live project through the GitHub workflow with approval at each stage, with a Neon restore point as the retained backup (2026-12-19).
