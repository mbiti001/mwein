import { describe, expect, it } from "vitest";
import { departmentForScreen, departmentModules, departmentQueueCounts, FORMS_PERMISSION, homeWorkTiles, visibleDepartments } from "./department-modules";

const visit = (id: string, status: string, queues?: { servicePoint: string; status: string }[]) => ({ id, status, priority: "ROUTINE", arrivedAt: "2026-12-06T07:00:00.000Z", patient: { fullName: "Synthetic", patientNumber: id }, queues });

describe("department modules", () => {
  it("lists every screen in exactly one department", () => {
    const screens = departmentModules.flatMap(department => department.entries.map(entry => entry.screen));
    expect(new Set(screens).size).toBe(screens.length);
    expect(departmentForScreen("billing")?.label).toBe("Cashier & claims");
    expect(departmentForScreen("security")).toBeNull();
  });
  it("shows a receptionist only home and the reception screens they hold", () => {
    const shown = visibleDepartments(["patient.create", "visit.create", "visit.read"]);
    expect(shown.map(department => department.key)).toEqual(["home", "reception"]);
    expect(shown[1].entries.map(entry => entry.label)).toEqual(["Registration", "Patient check-in", "Appointments", "Follow-up work"]);
  });
  it("opens triage to vitals-only staff and clinic forms only through the computed grant", () => {
    expect(visibleDepartments(["vitals.write"]).map(department => department.key)).toEqual(["home", "triage"]);
    expect(visibleDepartments(["encounter.write"]).find(department => department.key === "clinics")?.entries.map(entry => entry.screen)).toEqual(["servicePoints"]);
    expect(visibleDepartments(["encounter.write"], [FORMS_PERMISSION]).find(department => department.key === "clinics")?.entries.map(entry => entry.screen)).toEqual(["servicePoints", "forms"]);
  });
  it("counts waiting patients only in queues the user can act on", () => {
    const visits = [
      visit("a", "AWAITING_TRIAGE"),
      visit("b", "AWAITING_CLINICIAN"),
      visit("c", "AWAITING_RESULTS", [{ servicePoint: "LABORATORY", status: "WAITING" }, { servicePoint: "LABORATORY", status: "CALLED" }, { servicePoint: "IMAGING", status: "WAITING" }]),
      visit("d", "COMPLETED", [{ servicePoint: "BILLING", status: "WAITING" }]),
      visit("e", "CANCELLED"),
    ];
    expect(departmentQueueCounts(visits, ["triage.write", "encounter.write", "laboratory.write"])).toEqual({ TRIAGE: 1, CONSULTATION: 1, LABORATORY: 1 });
    expect(departmentQueueCounts(visits, ["vitals.write"])).toEqual({ TRIAGE: 1 });
    expect(departmentQueueCounts(visits, [])).toEqual({});
  });

  it("gives each user one home tile per queue they work, in patient-flow order, with counts", () => {
    const tiles = homeWorkTiles(["vitals.write", "billing.read", "laboratory.write"], { TRIAGE: 2, BILLING: 1 });
    expect(tiles.map(tile => [tile.label, tile.waiting])).toEqual([["Triage", 2], ["Lab queue", 0], ["Cashier queue", 1]]);
    expect(homeWorkTiles(["visit.create", "patient.create"], {})).toEqual([]);
    const clinician = homeWorkTiles(["encounter.write"], { CONSULTATION: 4 });
    expect(clinician.map(tile => tile.label)).toEqual(["Consultation", "Specialty clinics"]);
    expect(clinician[1].waiting).toBeUndefined();
    // Each tile opens a screen that its department's menu also offers.
    for (const tile of homeWorkTiles(["triage.write", "encounter.write", "laboratory.write", "imaging.write", "pharmacy.dispense", "inventory.view", "billing.read"], {}))
      expect(departmentForScreen(tile.screen)?.key).toBe(tile.department);
  });
});
