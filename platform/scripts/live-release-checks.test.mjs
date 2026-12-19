import { describe, expect, it } from "vitest";
import { BASELINE_MIGRATION, DELETING_TABLES, resumeProblems, addressProblems, compareProblems, migrationProblems, provisioningProblems, repositoryMigrations } from "./live-release-checks.mjs";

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
  it("accepts a live database that only grew after the dump and refuses a restore that lost or changed data", () => {
    const copy = { counts: { Patient: 3, Visit: 4, AuditEvent: 9 }, auditDigest: "abc" };
    expect(compareProblems({ counts: { Patient: 3, Visit: 6, AuditEvent: 12 }, auditDigest: "abc" }, copy)).toEqual([]);
    const problems = compareProblems({ counts: { Patient: 2, AuditEvent: 9, Invoice: 1 }, auditDigest: "abd" }, copy);
    expect(problems).toEqual([
      "Patient: the copy has more rows than live", "Visit exists in the copy but not in live",
      "Invoice is missing from the restored copy", "the copy's audit chain is not the start of the live audit chain",
    ]);
    expect(problems.join(" ")).not.toMatch(/\d/);
  });
});

describe("live release database address", () => {
  it("refuses the pooled address and accepts the direct one", () => {
    expect(addressProblems("postgresql://u:p@ep-quiet-sun-123-pooler.eu-central-1.aws.neon.tech/db?sslmode=require")).toHaveLength(1);
    expect(addressProblems("postgresql://u:p@ep-quiet-sun-123.eu-central-1.aws.neon.tech/db?sslmode=require")).toEqual([]);
    expect(addressProblems("not a url")).toHaveLength(1);
  });
});

describe("live release compare with normal deletions", () => {
  it("lets live lose sign-in sessions after the dump but not clinical rows", () => {
    expect(DELETING_TABLES).toContain("Session");
    const copy = { counts: { Session: 5, Patient: 3 }, auditDigest: "a" };
    expect(compareProblems({ counts: { Session: 2, Patient: 3 }, auditDigest: "a" }, copy)).toEqual([]);
    expect(compareProblems({ counts: { Session: 5, Patient: 2 }, auditDigest: "a" }, copy)).toHaveLength(1);
  });
});

describe("live release resume", () => {
  it("continues only a release that has started", () => {
    expect(resumeProblems([{ name: BASELINE_MIGRATION, finished: true, rolledBack: false }])).toHaveLength(1);
    expect(resumeProblems([{ name: BASELINE_MIGRATION, finished: true, rolledBack: false }, { name: "20261206090000_payer_coverage", finished: false, rolledBack: false }])).toEqual([]);
  });
});
