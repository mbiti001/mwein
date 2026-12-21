# Release checklist: 1.10.0

Status: **candidate.** The owner approved releasing to the live site on 2026-12-18. The live steps run in the GitHub workflow **"Release to the live site"** (`.github/workflows/live-release.yml`). Each stage is started by hand and waits for the owner's **Approve** in the `live-release` environment. Fill in each `[ ]` with who, when and the run link, and copy the results into the dated evidence JSON.

General rules: [README.md](README.md) and [OPERATIONS.md](../../OPERATIONS.md#mandatory-independent-test-and-retest-gate). The repository is public, so the workflow prints migration names, setting names and yes/no results only, never patient data, row counts or connection details.

## 0. Starting point

| | Value |
|---|---|
| Live baseline | 1.8.0, source `e24baeafc2b312649c116c70538acb7f273d4e95`, deployment `dpl_GqyVZE2MoifC7Gdyg13vr5SAw6Bz`, migration `20261109183000_order_price_handoff` |
| Candidate | `main`, frozen as tag `mwein-v1.10.0` |
| Schema | **19 migrations**, `20261206090000_payer_coverage` → `20261220090000_summary_reports` (`EXPECTED_MIGRATION`) |
| Provisioning | `payers.manage` for FINANCE_MANAGER (`scripts/release-payer-permissions.mjs`). Tariffs (SHA payer, clinic registry, FP prices, refill KES 0.00) are seeded by the migrations without overwriting existing codes. No new environment variables. |
| Patient use | Unchanged: on hold until `ops:patient-use-verify` and owner approval |

## 1. Owner one-time setup
- [ ] GitHub → repository **Settings → Environments → New environment** `live-release`:
  - tick **Required reviewers** and add yourself; leave **Prevent self-review** off (you start and approve the runs yourself);
  - under **Deployment branches and tags**, choose **Selected branches and tags** and add the tag rule `mwein-v*`. This is required: the workflow refuses to run from anything but the release tag.
- [ ] Add these **environment secrets** to `live-release` (never paste them in chat or in an issue):
  - `LIVE_DATABASE_URL`: the live Neon **unpooled** (direct) connection string. Vercel → `mwein-hmis-platform` → Storage → the database → `.env.local` → `DATABASE_URL_UNPOOLED`. The workflow refuses a `-pooler` address.
  - `VERCEL_TOKEN`: Vercel → Account Settings → Tokens → Create, scoped to `mbitis-projects`, with a short expiry (for example 7 days). Delete it after the release.
  - `NEON_API_KEY`: Neon console (Vercel → Storage → the database → Open in Neon) → Account settings → API keys → Create. Delete it after the release.
  - `NEON_PROJECT_ID`: Neon console → the project → Settings → General → Project ID.

## 2. Freeze
- [ ] Hosted CI is green on the candidate SHA: types, unit tests, migrations, build and browser suite.
- [ ] Independent test and retest gate: reviewers, scope, results and resolutions recorded in the evidence JSON. Unresolved findings block the release.
- [ ] Tag `mwein-v1.10.0` at the frozen SHA and push it. A tag that already exists must point at the same SHA.

How to start a stage: **Actions → Release to the live site → Run workflow**. Under **Use workflow from**, choose **Tags → `mwein-v1.10.0`**. Pick the stage, paste the full SHA, then **Approve** the run when GitHub asks. If several runs are queued, GitHub keeps only the newest waiting one; start one stage at a time.

## 3. Stage `check` (read-only on live)
- [ ] Live `/api/health` reports source `e24baeaf…`. Vercel settings match PRODUCTION_LINKS.md (automatic domain assignment off, previews disabled, root `platform`, protection `all_except_custom_domains`); the alias inventory is recorded.
- [ ] Audit coverage of every API route is reviewed for this source. The Vercel command line accepts the token. All 13 redirect hosts are present (every stage before promotion stops otherwise).
- [ ] `live-release-checks before`:
  - the live migrations end at the baseline, with none failed, and the address is the direct one;
  - no duplicate order charges or consultation fees (migration `20261206130000` would abort);
  - no allergy records that break the new severity or substance rules (they could never be ended);
  - whether any 0.00 claim lines exist is recorded (kept: the check is added `NOT VALID`); the live PostgreSQL version is recorded.
- [ ] `prisma migrate status` on live lists exactly 19 pending migrations.
- [ ] Backup: `ops:backup` of live is restored into the runner's own PostgreSQL 18. `compare` shows every table present on both sides, no table with more rows in the copy than in live (except tables the app deletes from in normal use, such as sign-in sessions), and the copy's audit chain equal to the start of the live chain. The dump is deleted with the runner and never uploaded.
- [ ] Rehearsal on the restored copy: all 19 migrations apply (names listed), the payer permission is provisioned and `live-release-checks after` passes.

## 4. Stage `migrate-and-stage`
- [ ] Tell staff not to check patients in during the window if possible (visits checked in on 1.8.0 meanwhile get their clinic at promotion).
- [ ] Workflow:
  - `before` again;
  - creates the Neon restore point `pre-1.10.0-<run id>` from the live branch and waits until it is ready (its name is in the run summary). It is a copy inside the same Neon project, so it is not an off-site backup;
  - `npm run release:migrate` (migration names only in the log);
  - payer permission;
  - `after` passes on live;
  - deploys a `git archive` of the tagged `platform` folder with `vercel deploy --prod --skip-domain`, with `DEPLOYMENT_VERSION`/`RELEASE_BRANCH` set; records the archive's sha256 and the deployment URL and ID.
- [ ] **Owner check** on the staged URL, signed in to Vercel: sign in with MFA and open the main screens (check-in, triage, consultation, pharmacy, billing, specialty clinics, reports). **View only:** this is the live database, so do not create patients, visits or invoices. Signing in still records a session and audit events, as it should.

### If a stage fails
- **Before the migration step:** nothing changed. Fix the cause and run the stage again.
- **During the migration:** live still serves 1.8.0, which keeps working on a partly migrated schema (every migration is additive). The run summary names the migration and the Prisma error code. Do not start `migrate-and-stage` again: its baseline check now refuses. Choose with the coordinator:
  - restore the Neon restore point onto the live branch (Neon → Branches → the restore point → Restore), then start again from `check`; or
  - correct the cause, mark the failed migration with `prisma migrate resolve --rolled-back <name>` (or `--applied` if it did finish), then run `finish-migration`. It applies the remaining migrations, provisions the payer permission, checks `after` and deploys.
- **After the migration (payer permission, `after` or the deploy failed):** run `finish-migration`. With nothing left to apply it only provisions, checks and deploys.
- `finish-migration` refuses to run unless a release migration is already on live and a `pre-1.10.0-*` restore point of the live branch exists, so it can never be the first stage.
- **The promote step itself failed:** open `https://mwein-hmis-platform.vercel.app/api/health`. If it still shows `e24baeaf…`, fix the cause and run `promote` again. If it shows the release, the address moved anyway: run `verify`.
- **After promotion (backfill, verification or settings check failed):** once the address has moved, all three run even if one fails, so the summary shows every problem. Fix the cause and run `verify`, which repeats the backfill, turns automatic domain assignment off again and repeats the release, settings, protection and redirect checks (13 hosts, 307). It does not repeat the alias comparison with the pre-promotion inventory: compare the aliases in the promote run's summary by hand. If the alias check fails only because Vercel also moved the team-qualified alias, compare with the 1.8.0 promotion record before deciding; it must end as a redirect.

## 5. Stage `promote`
- [ ] Live is still `e24baeaf…` and `after` passes. The staged deployment belongs to the live project, targets production, was built from the SHA with `release=1.10.0` and is READY.
- [ ] `vercel promote`, then the clinic-code backfill for visits checked in during the window.
- [ ] `ops:release-verify` against `https://mwein-hmis-platform.vercel.app` (SHA, 1.10.0, `EXPECTED_MIGRATION`); the sign-in page returns HTTP 200.
- [ ] Automatic domain assignment is false (turned off again if promotion flipped it), previews are still disabled, protection is unchanged, and the alias inventory differs from the one before only in `mwein-hmis-platform.vercel.app`, which now points at the promoted deployment.
- [ ] The project domains are unchanged and all 13 alternate hosts (PRODUCTION_LINKS.md) still redirect to the live address with 307, keeping path and query.
- [ ] The EMR link on the public site still opens the production origin.
- `verify` re-runs these after-promotion checks at any time. It changes nothing except to repeat the clinic-code backfill and to turn automatic domain assignment off if it was turned on.

## 6. Record
- [ ] `certification/releases/<date>-1.10.0.json` in the 1.8.0 structure, with `changesToPrismaMigrationsOrSchema: true` and `provisioningPerformed: true`, plus the CI run, reviews, backup (Neon restore point, restore-verified compare), deployment ID, archive sha256 and live verification.
- [ ] `versions.json`: 1.10.0 → `deployed`, with `deploymentId` and `evidence`.
- [ ] Owner deletes the `VERCEL_TOKEN` and `NEON_API_KEY`. Keep the Neon restore point until 1.10.0 has run cleanly for an agreed period.

## Rollback
- **Before `promote`:** nothing to undo on the site, which still serves 1.8.0. The migrations are additive: no column is dropped or renamed, and every new required column has a default. 1.8.0 keeps working on the migrated schema; the new constraints only refuse duplicate charges and invalid new records.
- **After `promote`:** re-promote `dpl_GqyVZE2MoifC7Gdyg13vr5SAw6Bz` (Vercel → Deployments → Promote), then re-check aliases and settings as in section 5.
- **Data:** if the data itself must go back, restore the Neon restore point. This discards everything written after it was created, so decide early and record it.
- **Single migrations:** each migration's `ROLLBACK.md` describes its own reversal. Reverse them newest first (`20261220090000` back to `20261206090000`), and only with approval.

## Owner decisions
1. Version **1.10.0** (owner, 2026-12-21: release current `main`). 1.9.0 was reserved on 2026-12-11 and tagged `mwein-v1.9.0` at `bd670a0`, but never released; tags never move, so this release takes the next number.
2. Family Planning prices as seeded by `20261208090000_fp_consultation_rule` (2026-12-11).
3. Release to the live project through the GitHub workflow with approval at each stage, with a Neon restore point as the retained backup (2026-12-18).
