import { describe, expect, it } from "vitest";
import { BASELINE_MIGRATION, compareProblems, migrationProblems, provisioningProblems, repositoryMigrations } from "./live-release-checks.mjs";

const repo = ["a_init", BASELINE_MIGRATION, "20261206090000_payer_coverage", "20261220090000_summary_reports"];
const rows = names => names.map(name => ({ name, finished: true, rolledBack: false }));

describe("live release migration checks", () => {
  it("accepts the 1.8.0 baseline before the release and the full set after it", () => {
    expect(migrationProblems(rows(["a_init", BASELINE_MIGRATION]), repo, BASELINE_MIGRATION)).toEqual([]);
    expect(migrationProblems(rows(repo), repo, repo.at(-1))).toEqual([]);
  });
  it("refuses a failed migration, one already applied, an unknown one, or a missing one", () => {
    expect(migrationProblems([...rows(["a_init", BASELINE_MIGRATION]), { name: "20261206090000_payer_coverage", finished: false, rolledBack: false }], repo, BASELINE_MIGRATION)[0]).toMatch(/unfinished or failed/);
    expect(migrationProblems(rows(["a_init", BASELINE_MIGRATION, "20261206090000_payer_coverage"]), repo, BASELINE_MIGRATION).join()).toMatch(/beyond/);
    expect(migrationProblems(rows(["a_init", BASELINE_MIGRATION, "x_other"]), repo, BASELINE_MIGRATION).join()).toMatch(/not in this release/);
    expect(migrationProblems(rows(["a_init"]), repo, BASELINE_MIGRATION).join()).toMatch(/not applied, first 20261109183000/);
  });
  it("ignores a rolled-back attempt that was later applied", () => {
    expect(migrationProblems([...rows(["a_init", BASELINE_MIGRATION]), { name: BASELINE_MIGRATION, finished: false, rolledBack: true }], repo, BASELINE_MIGRATION)).toEqual([]);
  });
  it("knows the real release ends at the summary reports migration after the baseline", () => {
    const real = repositoryMigrations();
    expect(real).toContain(BASELINE_MIGRATION);
    expect(real.length - real.indexOf(BASELINE_MIGRATION) - 1).toBe(19);
  });
});

describe("live release provisioning and copy checks", () => {
  const tariffs = ["CONSULT-MEDICINE REFILL", "CONSULT-FAMILY PLANNING", "FP-IUCD-INSERTION", "FP-IUCD-REMOVAL", "FP-IMPLANT-REMOVAL"].map(code => ({ facility: "MMS", code, active: true, currency: "KES" }));
  it("passes when every tariff is an active KES price and only finance manages payers", () => {
    expect(provisioningProblems({ facilities: ["MMS"], tariffs, clinicGaps: [], payerRoles: ["FINANCE_MANAGER"] })).toEqual([]);
  });
  it("names missing tariffs, unpriced open clinics and extra payer grants", () => {
    const problems = provisioningProblems({ facilities: ["MMS"], tariffs: tariffs.slice(1).map((t, i) => i ? t : { ...t, active: false }), clinicGaps: [{ facility: "MMS", clinic: "DM", tariff: "CONSULT-DM" }], payerRoles: ["BILLING", "FINANCE_MANAGER"] });
    expect(problems.join("\n")).toMatch(/CONSULT-MEDICINE REFILL is missing/);
    expect(problems.join("\n")).toMatch(/CONSULT-FAMILY PLANNING is not an active KES price/);
    expect(problems.join("\n")).toMatch(/open clinic DM/);
    expect(problems.join("\n")).toMatch(/FINANCE_MANAGER only/);
  });
  it("compares the live database with its restored copy", () => {
    const live = { counts: { Patient: 3, Visit: 4, Invoice: 2, AuditEvent: 9 }, auditDigest: "abc" };
    expect(compareProblems(live, structuredClone(live))).toEqual([]);
    expect(compareProblems(live, { counts: { ...live.counts, Visit: 3 }, auditDigest: "abd" })).toEqual(["Visit: live 4, copy 3", "the audit chains differ"]);
  });
});
