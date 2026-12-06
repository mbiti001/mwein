import { isWaitingOverdue, servicePoints, type ServicePointCode } from "./service-points";

/**
 * Today & Queues (UX/UI brief; MWEIN_HMIS §3 OPD dashboard). One facility-wide view of the
 * day's visits by department and stage. Mwein runs 24 hours, so "today" is the Nairobi
 * calendar day plus any visit still open from earlier. Rows carry identity and workflow
 * state only: no clinical notes, results or diagnoses.
 */
export type TodayQueueEntry = { servicePoint: string; status: string; enteredAt: Date | string; startedAt?: Date | string | null; completedAt?: Date | string | null };
export type TodayVisit = {
  id: string; visitNumber: string; clinic: string; clinicCode?: string | null; visitType: string; priority: string; status: string;
  arrivedAt: Date | string; completedAt?: Date | string | null;
  patient: { fullName: string; patientNumber: string };
  queues: TodayQueueEntry[];
  clinician?: string | null;
  pendingInvestigations: number;
  disposition?: string | null;
  cancelled: boolean;
};
export type TodayState = "WAITING" | "IN_PROGRESS" | "DONE" | "CANCELLED";
export type TodayRow = {
  id: string; visitNumber: string; patientName: string; patientNumber: string; clinic: string; clinicCode: string | null; purpose: string;
  priority: string; arrivedAt: string; state: TodayState; departments: ServicePointCode[]; stage: string; waitMinutes: number;
  overdue: boolean; clinician: string | null; nextAction: string; pendingInvestigations: number; referred: boolean; token: string;
};

const ACTIVE = ["WAITING", "CALLED", "IN_PROGRESS"];
const RANK: Record<string, number> = { EMERGENCY: 0, URGENT: 1, PRIORITY: 2, ROUTINE: 3 };
const label = (code: string) => servicePoints.find(point => point.code === code)?.label ?? code.replaceAll("_", " ").toLowerCase();
const minutesBetween = (from: Date | string, to: Date) => Math.max(0, Math.floor((to.getTime() - new Date(from).getTime()) / 60000));
const purposeLabel: Record<string, string> = { WALK_IN: "Walk-in", NEW: "New visit", FOLLOW_UP: "Follow-up", APPOINTMENT: "Appointment", EMERGENCY: "Emergency", REFILL: "Refill", REFERRAL: "Referral in" };

/** Start of the Nairobi calendar day (UTC+3, no daylight saving) containing `now`. */
export function nairobiDayStart(now: Date) {
  const shifted = new Date(now.getTime() + 3 * 3600000);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - 3 * 3600000);
}

/**
 * Anonymized tokens for a public waiting-room display: the clinic code and the visit's arrival
 * order within the listed day (OPD-001, OPD-002, ...). Unique per clinic on the list, stable as
 * new patients arrive, and unrelated to patient or visit numbers.
 */
export function assignTokens<T extends { id: string; clinicCode: string | null; arrivedAt: string; token: string }>(rows: T[]): T[] {
  const counters = new Map<string, number>();
  const byArrival = [...rows].sort((a, b) => a.arrivedAt.localeCompare(b.arrivedAt) || a.id.localeCompare(b.id));
  const tokens = new Map<string, string>();
  for (const row of byArrival) {
    const code = row.clinicCode || "OPD";
    const next = (counters.get(code) ?? 0) + 1;
    counters.set(code, next);
    tokens.set(row.id, `${code}-${String(next).padStart(3, "0")}`);
  }
  return rows.map(row => ({ ...row, token: tokens.get(row.id)! }));
}

const nextActionFor: Record<string, string> = {
  TRIAGE: "Triage", CONSULTATION: "See clinician", LABORATORY: "Laboratory", IMAGING: "Imaging", PHARMACY: "Collect medicine", BILLING: "Pay at cashier",
};

export function todayRow(visit: TodayVisit, now: Date): TodayRow {
  const open = visit.queues.filter(entry => ACTIVE.includes(entry.status));
  const departments = [...new Set(open.map(entry => entry.servicePoint))] as ServicePointCode[];
  const inProgress = open.some(entry => entry.status === "IN_PROGRESS");
  const finished = ["COMPLETED", "DISCHARGED", "REFERRED", "ADMITTED"].includes(visit.status) && !open.length;
  const state: TodayState = visit.cancelled || visit.status === "CANCELLED" ? "CANCELLED" : finished ? "DONE" : open.length === 0 ? "WAITING" : inProgress ? "IN_PROGRESS" : "WAITING";
  const oldest = open.filter(entry => entry.status !== "IN_PROGRESS").sort((a, b) => new Date(a.enteredAt).getTime() - new Date(b.enteredAt).getTime())[0];
  const waitMinutes = state === "DONE" || state === "CANCELLED" ? 0 : oldest ? minutesBetween(oldest.enteredAt, now) : open[0] ? minutesBetween(open[0].enteredAt, now) : minutesBetween(visit.arrivedAt, now);
  const stage = state === "CANCELLED" ? "Cancelled" : state === "DONE" ? (visit.disposition ? `Closed · ${visit.disposition.replaceAll("_", " ").toLowerCase()}` : "Closed")
    : departments.length ? departments.map(label).join(" · ") : visit.status.replaceAll("_", " ").toLowerCase();
  const nextAction = state === "CANCELLED" || state === "DONE" ? "None"
    : departments.length ? departments.map(code => nextActionFor[code] ?? label(code)).join(" · ")
    : visit.pendingInvestigations ? "Awaiting results" : "Check the visit";
  return {
    id: visit.id, visitNumber: visit.visitNumber, patientName: visit.patient.fullName, patientNumber: visit.patient.patientNumber,
    clinic: visit.clinic, clinicCode: visit.clinicCode ?? null, purpose: purposeLabel[visit.visitType] ?? visit.visitType.replaceAll("_", " ").toLowerCase(),
    priority: visit.priority, arrivedAt: new Date(visit.arrivedAt).toISOString(), state, departments, stage, waitMinutes,
    overdue: state === "WAITING" && isWaitingOverdue(visit.priority, waitMinutes), clinician: visit.clinician ?? null, nextAction,
    pendingInvestigations: visit.pendingInvestigations, referred: visit.disposition === "REFERRED" || visit.status === "REFERRED", token: "",
  };
}

/** Clinical priority first, then longest wait; finished and cancelled visits last, newest first. */
export function sortTodayRows(rows: TodayRow[]) {
  const live = (row: TodayRow) => row.state === "WAITING" || row.state === "IN_PROGRESS";
  return [...rows].sort((a, b) => Number(live(b)) - Number(live(a))
    || (live(a) ? (RANK[a.priority] ?? 9) - (RANK[b.priority] ?? 9) || b.waitMinutes - a.waitMinutes : b.arrivedAt.localeCompare(a.arrivedAt)));
}

export function summarizeToday(rows: TodayRow[]) {
  const departments = servicePoints.map(point => {
    const here = rows.filter(row => row.departments.includes(point.code) && (row.state === "WAITING" || row.state === "IN_PROGRESS"));
    const waiting = here.filter(row => row.state === "WAITING");
    return { code: point.code, label: point.label, waiting: waiting.length, inProgress: here.length - waiting.length, longestWait: waiting.reduce((max, row) => Math.max(max, row.waitMinutes), 0) };
  });
  return {
    total: rows.length,
    waiting: rows.filter(row => row.state === "WAITING").length,
    inProgress: rows.filter(row => row.state === "IN_PROGRESS").length,
    done: rows.filter(row => row.state === "DONE").length,
    cancelled: rows.filter(row => row.state === "CANCELLED").length,
    overdue: rows.filter(row => row.overdue).length,
    emergencies: rows.filter(row => row.priority === "EMERGENCY" && row.state !== "DONE" && row.state !== "CANCELLED").length,
    pendingInvestigations: rows.reduce((sum, row) => sum + (row.state === "CANCELLED" ? 0 : row.pendingInvestigations), 0),
    referrals: rows.filter(row => row.referred).length,
    departments,
  };
}
