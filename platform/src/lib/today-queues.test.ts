import { describe, expect, it } from "vitest";
import { assignTokens, nairobiDayStart, sortTodayRows, summarizeToday, todayRow, type TodayVisit } from "./today-queues";

const now = new Date("2026-12-06T09:00:00Z"); // 12:00 in Nairobi
const base = (over: Partial<TodayVisit> = {}): TodayVisit => ({
  id: "v1", visitNumber: "MMS-VIS-2026-000123", clinic: "Outpatient", clinicCode: "OPD", visitType: "WALK_IN", priority: "ROUTINE", status: "AWAITING_CLINICIAN",
  arrivedAt: "2026-12-06T07:00:00Z", patient: { fullName: "Synthetic Patient", patientNumber: "P-1" }, queues: [], pendingInvestigations: 0, cancelled: false, ...over,
});

describe("today and queues", () => {
  it("uses the Nairobi calendar day", () => {
    expect(nairobiDayStart(now).toISOString()).toBe("2026-12-05T21:00:00.000Z");
    expect(nairobiDayStart(new Date("2026-12-05T21:30:00Z")).toISOString()).toBe("2026-12-05T21:00:00.000Z");
    expect(nairobiDayStart(new Date("2026-12-05T20:59:00Z")).toISOString()).toBe("2026-12-04T21:00:00.000Z");
  });

  it("numbers anonymized tokens per clinic by arrival, unrelated to patient or visit numbers", () => {
    const rows = [
      todayRow(base({ id: "b", visitNumber: "MMS-VIS-2026-000500", arrivedAt: "2026-12-06T08:00:00Z" }), now),
      todayRow(base({ id: "a", visitNumber: "MMS-VIS-2026-001500", arrivedAt: "2026-12-06T07:00:00Z" }), now),
      todayRow(base({ id: "c", clinicCode: "ANC", clinic: "ANC", arrivedAt: "2026-12-06T07:30:00Z" }), now),
      todayRow(base({ id: "d", clinicCode: null, arrivedAt: "2026-12-06T08:30:00Z" }), now),
    ];
    expect(Object.fromEntries(assignTokens(rows).map(row => [row.id, row.token]))).toEqual({ a: "OPD-001", b: "OPD-002", c: "ANC-001", d: "OPD-003" });
  });

  it("derives stage, wait, overdue and next action from open queue tasks", () => {
    const row = todayRow(base({ queues: [{ servicePoint: "CONSULTATION", status: "WAITING", enteredAt: "2026-12-06T08:15:00Z" }, { servicePoint: "TRIAGE", status: "COMPLETED", enteredAt: "2026-12-06T07:00:00Z" }] }), now);
    expect(row).toMatchObject({ state: "WAITING", departments: ["CONSULTATION"], stage: "Consultation", waitMinutes: 45, overdue: true, nextAction: "See clinician", purpose: "Walk-in" });
    const parallel = todayRow(base({ queues: [{ servicePoint: "LABORATORY", status: "IN_PROGRESS", enteredAt: "2026-12-06T08:50:00Z" }, { servicePoint: "BILLING", status: "WAITING", enteredAt: "2026-12-06T08:55:00Z" }] }), now);
    expect(parallel).toMatchObject({ state: "IN_PROGRESS", stage: "Laboratory · Billing", waitMinutes: 5, nextAction: "Laboratory · Pay at cashier" });
  });

  it("marks finished, referred and cancelled visits", () => {
    expect(todayRow(base({ status: "COMPLETED", disposition: "REFERRED" }), now)).toMatchObject({ state: "DONE", referred: true, nextAction: "None", waitMinutes: 0, stage: "Closed · referred" });
    expect(todayRow(base({ cancelled: true, status: "CANCELLED" }), now)).toMatchObject({ state: "CANCELLED", overdue: false });
    expect(todayRow(base({ status: "AWAITING_RESULTS", pendingInvestigations: 2 }), now)).toMatchObject({ nextAction: "Awaiting results" });
  });

  it("orders live visits by clinical priority then wait, finished last", () => {
    const mk = (id: string, priority: string, entered: string, status = "AWAITING_CLINICIAN") => todayRow(base({ id, priority, status, queues: status === "COMPLETED" ? [] : [{ servicePoint: "CONSULTATION", status: "WAITING", enteredAt: entered }] }), now);
    const sorted = sortTodayRows([mk("done", "EMERGENCY", "2026-12-06T06:00:00Z", "COMPLETED"), mk("routine-long", "ROUTINE", "2026-12-06T07:00:00Z"), mk("urgent", "URGENT", "2026-12-06T08:59:00Z"), mk("routine-short", "ROUTINE", "2026-12-06T08:50:00Z")]);
    expect(sorted.map(row => row.id)).toEqual(["urgent", "routine-long", "routine-short", "done"]);
  });

  it("summarizes by department with longest waits, investigations and referrals", () => {
    const rows = [
      todayRow(base({ id: "a", queues: [{ servicePoint: "CONSULTATION", status: "WAITING", enteredAt: "2026-12-06T08:00:00Z" }], pendingInvestigations: 1 }), now),
      todayRow(base({ id: "b", queues: [{ servicePoint: "CONSULTATION", status: "IN_PROGRESS", enteredAt: "2026-12-06T08:30:00Z" }] }), now),
      todayRow(base({ id: "c", status: "COMPLETED", disposition: "REFERRED" }), now),
      todayRow(base({ id: "d", status: "CANCELLED", cancelled: true, pendingInvestigations: 3 }), now),
    ];
    const summary = summarizeToday(rows);
    expect(summary).toMatchObject({ total: 4, waiting: 1, inProgress: 1, done: 1, cancelled: 1, pendingInvestigations: 1, referrals: 1 });
    expect(summary.departments.find(item => item.code === "CONSULTATION")).toMatchObject({ waiting: 1, inProgress: 1, longestWait: 60 });
  });
});
