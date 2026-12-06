# Handoff log

Newest entry first. Record commit SHA, what changed, the exact commands run and their results, blockers and the next task. Do not record tests or reviews that did not happen.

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
