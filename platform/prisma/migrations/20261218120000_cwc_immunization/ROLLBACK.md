# Rollback: 20261218120000_cwc_immunization

Additive: two new tables and their triggers, plus a registry update for the CWC clinic.

- **Before any dose or measurement is recorded:**
  - drop the triggers, the functions and the tables `ImmunizationDose` and `GrowthMeasurement`;
  - set the CWC clinic back with `UPDATE "ClinicService" SET "checkInName" = NULL, "tariffCode" = NULL, "active" = false WHERE "code" = 'CWC'`;
  - close any open Child Welfare visits first.
- **After records exist:** doses and growth measurements are clinical records. Export them and keep them under the retention policy. Dropping the tables destroys records, needs explicit approval, and is not recommended.
- **Application:** roll back to the previous release first. Older code never reads these tables, and older code cannot check a patient in to "Child Welfare", so close the clinic in the registry before rolling back.
