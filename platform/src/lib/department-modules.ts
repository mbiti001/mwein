import { activeServiceTasks, type FlowVisit, type ServicePointCode } from "./service-points";

/**
 * The staff application is organised as department modules. Each department owns its
 * screens and, where it serves a patient queue, shows how many patients wait there.
 * Screens and their permissions are unchanged; only how they are grouped and found.
 */
export type ModuleScreen =
  | "dashboard" | "today" | "registration" | "visit" | "appointments" | "followUps"
  | "triage" | "consultation" | "diagnosticReviews" | "summaries"
  | "servicePoints" | "ancRegister" | "pncRegister" | "cwcRegister" | "forms" | "diagnostics" | "imaging" | "pharmacy" | "billing"
  | "reports" | "surveillance" | "admin";

/** A screen is shown when the user holds any one of the listed permissions. */
export type ModuleEntry = { screen: ModuleScreen; label: string; anyOf: readonly string[] };

export type DepartmentModule = {
  key: string;
  label: string;
  /** The patient queue this department serves, if any. */
  queue?: ServicePointCode;
  entries: readonly ModuleEntry[];
};

export const FORMS_PERMISSION = "clinic.forms";

export const departmentModules: readonly DepartmentModule[] = [
  { key: "home", label: "Home", entries: [
    { screen: "dashboard", label: "Home", anyOf: [] },
    { screen: "today", label: "Today & Queues", anyOf: ["visit.read"] },
  ] },
  { key: "reception", label: "Reception", entries: [
    { screen: "registration", label: "Registration", anyOf: ["patient.create"] },
    { screen: "visit", label: "Patient check-in", anyOf: ["visit.create"] },
    { screen: "appointments", label: "Appointments", anyOf: ["visit.create"] },
    { screen: "followUps", label: "Follow-up work", anyOf: ["visit.read"] },
  ] },
  { key: "triage", label: "Triage", queue: "TRIAGE", entries: [
    { screen: "triage", label: "Triage queue", anyOf: ["triage.write", "vitals.write"] },
  ] },
  { key: "consultation", label: "Consultation", queue: "CONSULTATION", entries: [
    { screen: "consultation", label: "Consultation queue", anyOf: ["encounter.write"] },
    { screen: "diagnosticReviews", label: "Diagnostic review work", anyOf: ["clinical.results.read"] },
    { screen: "summaries", label: "Patient records", anyOf: ["clinical.summary.read"] },
  ] },
  { key: "clinics", label: "Specialty clinics", entries: [
    { screen: "servicePoints", label: "Specialty clinics", anyOf: ["encounter.write"] },
    { screen: "ancRegister", label: "ANC register", anyOf: ["clinical.summary.read"] },
    { screen: "pncRegister", label: "Postnatal register", anyOf: ["clinical.summary.read"] },
    { screen: "cwcRegister", label: "Child welfare register", anyOf: ["clinical.summary.read"] },
    { screen: "forms", label: "Clinic forms", anyOf: [FORMS_PERMISSION] },
  ] },
  { key: "laboratory", label: "Laboratory", queue: "LABORATORY", entries: [
    { screen: "diagnostics", label: "Laboratory", anyOf: ["laboratory.write"] },
  ] },
  { key: "radiology", label: "Radiology", queue: "IMAGING", entries: [
    { screen: "imaging", label: "Imaging", anyOf: ["imaging.write"] },
  ] },
  { key: "pharmacy", label: "Pharmacy", queue: "PHARMACY", entries: [
    { screen: "pharmacy", label: "Pharmacy & stock", anyOf: ["inventory.view"] },
  ] },
  { key: "cashier", label: "Cashier & claims", queue: "BILLING", entries: [
    { screen: "billing", label: "Billing", anyOf: ["billing.read"] },
  ] },
  { key: "reports", label: "Reports & public health", entries: [
    { screen: "reports", label: "Reports", anyOf: ["reports.clinical", "reports.operations"] },
    { screen: "surveillance", label: "Local IDSR", anyOf: ["surveillance.read"] },
  ] },
  { key: "admin", label: "Administration", entries: [
    { screen: "admin", label: "Administration", anyOf: ["admin.dashboard"] },
  ] },
];

/** The permission that lets a user act on a department's patient queue (matches the home task list). */
export function queuePermissions(point: ServicePointCode, permissions: readonly string[]): boolean {
  const has = (permission: string) => permissions.includes(permission);
  switch (point) {
    case "TRIAGE": return has("triage.write") || has("vitals.write");
    case "CONSULTATION": return has("encounter.write");
    case "LABORATORY": return has("laboratory.write");
    case "IMAGING": return has("imaging.write");
    case "PHARMACY": return has("pharmacy.dispense");
    case "BILLING": return has("billing.read");
  }
}

/**
 * Departments and entries this user may open. `extraPermissions` grants pseudo-permissions
 * computed by the caller (for example clinic forms, which depend on several form permissions).
 */
export function visibleDepartments(permissions: readonly string[], extraPermissions: readonly string[] = []) {
  const held = new Set([...permissions, ...extraPermissions]);
  return departmentModules
    .map(department => ({ ...department, entries: department.entries.filter(entry => !entry.anyOf.length || entry.anyOf.some(permission => held.has(permission))) }))
    .filter(department => department.entries.length > 0);
}

export function departmentForScreen(screen: string) {
  return departmentModules.find(department => department.entries.some(entry => entry.screen === screen)) ?? null;
}

/** Patients waiting at each department queue the user can act on; one count per visit and queue. */
export function departmentQueueCounts(visits: readonly FlowVisit[], permissions: readonly string[], now = new Date()) {
  const counts: Partial<Record<ServicePointCode, number>> = {};
  for (const visit of visits)
    for (const task of activeServiceTasks(visit, now))
      if (queuePermissions(task.point, permissions)) counts[task.point] = (counts[task.point] || 0) + 1;
  return counts;
}

/**
 * Home "My work" tiles: one large button per department queue the user works, in patient-flow
 * order, each with its waiting count. Names stay short and plain so staff with little computer
 * experience can find their queue without reading the menu.
 */
export type HomeWorkTile = { department: string; screen: ModuleScreen; label: string; hint: string; queue?: ServicePointCode; waiting?: number };

const HOME_TILES: readonly (Omit<HomeWorkTile, "waiting"> & { allowed: (has: (permission: string) => boolean) => boolean })[] = [
  { department: "triage", screen: "triage", label: "Triage", hint: "Vitals and triage", queue: "TRIAGE", allowed: has => has("triage.write") || has("vitals.write") },
  { department: "consultation", screen: "consultation", label: "Consultation", hint: "See the doctor's patients", queue: "CONSULTATION", allowed: has => has("encounter.write") },
  { department: "clinics", screen: "servicePoints", label: "Specialty clinics", hint: "ANC, postnatal, diabetes and other clinics", allowed: has => has("encounter.write") },
  { department: "laboratory", screen: "diagnostics", label: "Lab queue", hint: "Collect and report tests", queue: "LABORATORY", allowed: has => has("laboratory.write") },
  { department: "radiology", screen: "imaging", label: "Imaging queue", hint: "X-ray and ultrasound", queue: "IMAGING", allowed: has => has("imaging.write") },
  { department: "pharmacy", screen: "pharmacy", label: "Pharmacy queue", hint: "Dispense medicines", queue: "PHARMACY", allowed: has => has("pharmacy.dispense") && has("inventory.view") },
  { department: "cashier", screen: "billing", label: "Cashier queue", hint: "Receive payments", queue: "BILLING", allowed: has => has("billing.read") },
];

export function homeWorkTiles(permissions: readonly string[], counts: Partial<Record<ServicePointCode, number>>): HomeWorkTile[] {
  const has = (permission: string) => permissions.includes(permission);
  return HOME_TILES.filter(tile => tile.allowed(has)).map(({ allowed: _allowed, ...tile }) => tile.queue ? { ...tile, waiting: counts[tile.queue] || 0 } : tile);
}
