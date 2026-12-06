# Handoff log

Newest entry first. Record commit SHA, what changed, the exact commands run and their results, blockers and the next task. Do not record tests or reviews that did not happen.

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

**Next:**
- Independent review of the route change, then re-pin its hash.
- Consider moving the other bare Serializable audited writers to `workflowTransaction`: CI attempt 2 of the same run failed fixture setup with the same 40001→409 pattern (`1 of 60 parallel result verifications failed`).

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
