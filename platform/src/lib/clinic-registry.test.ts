import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { activationProblem, CLINIC_REGISTRY_SEED, checkInClinic, clinicSeedRows, clinicUpdateSchema, legacyTariffCode } from "./clinic-registry";
import { careClinicNames } from "./care-service-points";

const migration = readFileSync(new URL("../../prisma/migrations/20261207090000_clinic_registry/migration.sql", import.meta.url), "utf8");
const fpMigration = readFileSync(new URL("../../prisma/migrations/20261208090000_fp_consultation_rule/migration.sql", import.meta.url), "utf8");

describe("clinic registry seed", () => {
  it("registers the MWEIN_HMIS clinics, with only built modules open", () => {
    const rows = clinicSeedRows("f");
    const byCode = Object.fromEntries(rows.map(row => [row.code, row]));
    for (const code of ["OPD", "ANC", "PNC", "CWC", "FP", "NCD", "DM", "HTN"]) expect(byCode[code]).toBeDefined();
    expect(byCode.OPD).toMatchObject({ name: "General Outpatient Clinic", department: "Outpatient Services", operatingHours: "24 hours", population: "All ages", active: true, checkInName: "Outpatient" });
    expect(byCode.NCD).toMatchObject({ active: false, checkInName: null, tariffCode: null });
    // Child Welfare is registered with its fixed check-in fee code but starts closed: no price was given.
    expect(byCode.CWC).toMatchObject({ active: false, checkInName: "Child Welfare", tariffCode: "CONSULT-CWC", consultationRule: "AT_CHECK_IN" });
    expect(byCode.FP).toMatchObject({ active: true, checkInName: "Family Planning", tariffCode: "CONSULT-FAMILY PLANNING", consultationRule: "ON_CLINICIAN_REQUEST" });
    for (const row of rows.filter(item => item.code !== "FP")) expect(row.consultationRule, row.code).toBe("AT_CHECK_IN");
    expect(byCode.DM.parentCode).toBe("NCD");
    expect(byCode.HTN.parentCode).toBe("NCD");
  });

  it("keeps every check-in clinic and the tariff code check-in already used", () => {
    const rows = clinicSeedRows("f");
    for (const name of careClinicNames) {
      const row = rows.find(item => item.checkInName === name);
      expect(row, name).toBeDefined();
      // Child Welfare is new, so its code follows the price screen's rule (no spaces).
      expect(row!.tariffCode).toBe(name === "Child Welfare" ? "CONSULT-CWC" : `CONSULT-${name.toUpperCase()}`);
    }
  });

  it("matches the migration that seeded existing facilities", () => {
    for (const seed of CLINIC_REGISTRY_SEED.filter(item => item.code !== "FP" && item.code !== "CWC")) {
      const tariff = seed.checkInName ? `'${legacyTariffCode(seed.checkInName)}'` : "NULL";
      const name = seed.checkInName ? `'${seed.checkInName}'` : "NULL";
      expect(migration, seed.code).toContain(`('${seed.code}', '${seed.name}', '${seed.department}', ${name}, ${tariff}, ${seed.parentCode ? `'${seed.parentCode}'` : "NULL"}`);
    }
    // Family Planning was registered empty, then given its check-in name, tariff and rule.
    expect(migration).toContain("('FP', 'Family Planning', 'Specialized clinics', NULL, NULL, NULL");
    // CWC was registered without a check-in name, then named (closed, no price) by the CWC migration.
    expect(migration).toContain("('CWC', 'Child Welfare and Immunization', 'Specialized clinics', NULL, NULL, NULL");
    const cwcMigration = readFileSync(new URL("../../prisma/migrations/20261218120000_cwc_immunization/migration.sql", import.meta.url), "utf8");
    expect(cwcMigration).toContain(`SET "checkInName" = 'Child Welfare', "tariffCode" = 'CONSULT-CWC', "consultationRule" = 'AT_CHECK_IN', "active" = false`);
    expect(cwcMigration).not.toMatch(/INSERT INTO "CatalogItem"/);
    expect(fpMigration).toContain(`SET "checkInName" = 'Family Planning', "tariffCode" = 'CONSULT-FAMILY PLANNING',`);
    // It opens only where its tariff is usable, and the prices are seeded before that check.
    expect(fpMigration.indexOf("WITH tariff")).toBeLessThan(fpMigration.indexOf('UPDATE "ClinicService"'));
    expect(fpMigration).toContain(`t."code" = 'CONSULT-FAMILY PLANNING' AND t."active" AND t."currency" = 'KES'`);
    expect(fpMigration).toContain(`"consultationRule" = 'ON_CLINICIAN_REQUEST'`);
  });

  it("seeds the owner's Family Planning prices and no others", () => {
    for (const line of ["('CONSULT-FAMILY PLANNING', 'Family Planning consultation (clinician-requested)', 500.00)", "('FP-IUCD-INSERTION', 'IUCD insertion', 1500.00)", "('FP-IUCD-REMOVAL', 'IUCD removal', 500.00)", "('FP-IMPLANT-REMOVAL', 'Implant removal', 500.00)"])
      expect(fpMigration).toContain(line);
    expect(fpMigration).toContain("ON CONFLICT (\"facilityId\", \"code\") DO NOTHING");
  });
});

describe("check-in against the registry", () => {
  const rows = [
    { code: "OPD", checkInName: "Outpatient", tariffCode: "CONSULT-OUTPATIENT", active: true },
    { code: "PAEDS", checkInName: "Paediatrics", tariffCode: "CONSULT-CHILD", active: false },
    { code: "DM", checkInName: "Diabetes", tariffCode: "CONSULT-DIABETES", active: true },
  ];
  it("uses the registry code and tariff", () => {
    expect(checkInClinic(rows, "Outpatient")).toEqual({ registered: true, code: "OPD", tariffCode: "CONSULT-OUTPATIENT", open: true, consultationAtCheckIn: true });
    expect(checkInClinic(rows, "Paediatrics")).toMatchObject({ code: "PAEDS", tariffCode: "CONSULT-CHILD", open: false });
  });
  it("keeps the old behaviour for names the registry does not know", () => {
    expect(checkInClinic(rows, "Other")).toEqual({ registered: false, code: null, tariffCode: "CONSULT-OTHER", open: true, consultationAtCheckIn: true });
    expect(checkInClinic(rows, "DM")).toEqual({ registered: false, code: "DM", tariffCode: "CONSULT-DM", open: true, consultationAtCheckIn: true });
  });
  it("posts no consultation fee at check-in for a clinic that charges on a clinician's request", () => {
    const fp = [{ code: "FP", checkInName: "Family Planning", tariffCode: "CONSULT-FAMILY PLANNING", active: true, consultationRule: "ON_CLINICIAN_REQUEST" }];
    expect(checkInClinic(fp, "Family Planning")).toEqual({ registered: true, code: "FP", tariffCode: "CONSULT-FAMILY PLANNING", open: true, consultationAtCheckIn: false });
  });
});

describe("opening a clinic", () => {
  it("needs a built module, a tariff code and a usable tariff", () => {
    expect(activationProblem({ checkInName: null, tariffCode: "X" }, true)).toMatch(/not built yet/);
    expect(activationProblem({ checkInName: "Outpatient", tariffCode: null }, true)).toMatch(/tariff code/);
    expect(activationProblem({ checkInName: "Outpatient", tariffCode: "CONSULT-OUTPATIENT" }, false)).toMatch(/active KES item/);
    expect(activationProblem({ checkInName: "Emergency", tariffCode: "CONSULT-EMERGENCY" }, false, true)).toBeNull();
    expect(activationProblem({ checkInName: "Outpatient", tariffCode: "CONSULT-OUTPATIENT" }, true)).toBeNull();
  });
});

describe("clinic update input", () => {
  it("requires a reason and refuses unknown fields such as the code", () => {
    expect(clinicUpdateSchema.safeParse({ active: false }).success).toBe(false);
    expect(clinicUpdateSchema.safeParse({ code: "NEW", reason: "Rename the clinic" }).success).toBe(false);
    expect(clinicUpdateSchema.safeParse({ checkInName: "New", reason: "Rename the clinic" }).success).toBe(false);
  });
  it("normalises the tariff code and clears empty text", () => {
    expect(clinicUpdateSchema.parse({ tariffCode: "consult-outpatient", description: "", reason: "Set tariff" })).toEqual({ tariffCode: "CONSULT-OUTPATIENT", description: null, reason: "Set tariff" });
  });
});
