import { z } from "zod";

/**
 * Care schedules (ANC contacts, postnatal contacts, immunization). The standard drafts below are
 * laid out as the schedules normally appear, on the owner's instruction ("make it as it should
 * appear, we will sort it ourselves"). They are DRAFTS: the facility checks every row against
 * current MOH guidance, edits it, and a clinical-safety administrator switches it on. Nothing in
 * the system uses a schedule that is not switched on.
 */
export const SCHEDULE_KINDS = ["ANC", "PNC", "IMMUNIZATION"] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];

export const SCHEDULE_KIND_LABELS: Record<ScheduleKind, string> = {
  ANC: "ANC contacts",
  PNC: "Postnatal contacts",
  IMMUNIZATION: "Immunization",
};

/** What each kind's days count from. */
export const SCHEDULE_ANCHORS: Record<ScheduleKind, string> = {
  ANC: "days of gestation",
  PNC: "days after delivery",
  IMMUNIZATION: "days after birth",
};

const MAX_DAY: Record<ScheduleKind, number> = { ANC: 300, PNC: 400, IMMUNIZATION: 7300 };

const optionalText = (max: number) => z.union([z.string().trim().max(max).transform(value => value || null), z.null()]).optional().transform(value => value ?? null);

export const scheduleItemSchema = z.object({
  label: z.string().trim().min(2, "Give each row a name").max(120),
  dueDay: z.number().int().min(0),
  windowStartDay: z.number().int().min(0),
  windowEndDay: z.number().int().min(0),
  vaccineCode: z.union([z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,23}$/, "Use a short vaccine code, for example PENTA"), z.null()]).optional().transform(value => value ?? null),
  vaccineName: optionalText(120),
  doseNumber: z.union([z.number().int().min(0).max(20), z.null()]).optional().transform(value => value ?? null),
  route: optionalText(60),
  site: optionalText(80),
  optional: z.boolean().default(false),
  note: optionalText(300),
}).strict();
export type ScheduleItemInput = z.input<typeof scheduleItemSchema>;
export type ScheduleItem = z.output<typeof scheduleItemSchema>;

export function itemsSchemaFor(kind: ScheduleKind) {
  return z.array(scheduleItemSchema).min(1, "A schedule needs at least one row").max(80).superRefine((items, context) => {
    const doses = new Set<string>();
    items.forEach((item, index) => {
      const issue = (message: string, path: string) => context.addIssue({ code: "custom", path: [index, path], message: `Row ${index + 1}: ${message}` });
      if (item.windowStartDay > item.dueDay) issue("the window cannot start after the due day", "windowStartDay");
      if (item.dueDay > item.windowEndDay) issue("the window cannot end before the due day", "windowEndDay");
      if (item.windowEndDay > MAX_DAY[kind]) issue(`days must be at most ${MAX_DAY[kind]} (${SCHEDULE_ANCHORS[kind]})`, "windowEndDay");
      if (kind === "IMMUNIZATION") {
        if (!item.vaccineCode || !item.vaccineName || item.doseNumber === null) issue("name the vaccine, its code and the dose number", "vaccineCode");
        else {
          const key = `${item.vaccineCode}:${item.doseNumber}`;
          if (doses.has(key)) issue(`${item.vaccineCode} dose ${item.doseNumber} is listed twice`, "doseNumber");
          doses.add(key);
        }
      } else if (item.vaccineCode || item.vaccineName || item.doseNumber !== null || item.route || item.site) {
        issue("vaccine details belong only in the immunization schedule", "vaccineCode");
      }
    });
  });
}

export const updateDraftSchema = z.object({
  title: z.string().trim().min(3).max(120),
  sourceNote: z.string().trim().min(3).max(600),
  items: z.array(z.unknown()),
}).strict();

export const activateSchema = z.object({
  approvalNote: z.string().trim().min(10, "Write who checked the schedule and against which guidance (at least 10 characters)").max(600),
  confirm: z.literal(true),
}).strict();

export const createDraftSchema = z.object({ kind: z.enum(SCHEDULE_KINDS) }).strict();

const week = (weeks: number) => weeks * 7;

type DraftRow = Omit<ScheduleItem, "optional" | "note" | "vaccineCode" | "vaccineName" | "doseNumber" | "route" | "site"> & Partial<ScheduleItem>;
const row = (value: DraftRow): ScheduleItem => ({ vaccineCode: null, vaccineName: null, doseNumber: null, route: null, site: null, optional: false, note: null, ...value });

function ancContact(number: number, weeks: number, startWeeks: number, endWeeks: number, note?: string) {
  return row({ label: `Contact ${number} (${number === 1 ? "up to 12" : weeks} weeks)`, dueDay: week(weeks), windowStartDay: week(startWeeks), windowEndDay: week(endWeeks) + 6, note: note ?? null });
}

const dose = (vaccineCode: string, vaccineName: string, doseNumber: number, dueDay: number, endDay: number, route: string, site: string | null, extra: Partial<ScheduleItem> = {}) =>
  row({ label: `${vaccineName}${doseNumber === 0 ? " (birth dose)" : ` dose ${doseNumber}`}`, vaccineCode, vaccineName, doseNumber, dueDay, windowStartDay: dueDay, windowEndDay: endDay, route, site, ...extra });

export const STANDARD_DRAFTS: Record<ScheduleKind, { title: string; sourceNote: string; items: ScheduleItem[] }> = {
  ANC: {
    title: "ANC contacts: standard draft",
    sourceNote: "Draft laid out from the WHO 2016 ANC model of eight contacts as used in Kenya's MOH ANC guidance. Check every row against the current MOH guideline before switching it on.",
    items: [
      ancContact(1, 12, 0, 12, "First contact as early as possible, ideally before 12 weeks."),
      ancContact(2, 20, 13, 20),
      ancContact(3, 26, 21, 26),
      ancContact(4, 30, 27, 30),
      ancContact(5, 34, 31, 34),
      ancContact(6, 36, 35, 36),
      ancContact(7, 38, 37, 38),
      ancContact(8, 40, 39, 40, "Review at 41 weeks if not yet delivered."),
    ],
  },
  PNC: {
    title: "Postnatal contacts: standard draft",
    sourceNote: "Draft laid out from the usual postnatal contact timing (within 48 hours, 1–2 weeks, 4–6 weeks and 4–6 months after delivery). Check every row against the current MOH guideline before switching it on.",
    items: [
      row({ label: "Within 48 hours", dueDay: 0, windowStartDay: 0, windowEndDay: 2 }),
      row({ label: "1–2 weeks", dueDay: 7, windowStartDay: 7, windowEndDay: 14 }),
      row({ label: "4–6 weeks", dueDay: 28, windowStartDay: 28, windowEndDay: 42, note: "Include family-planning counselling." }),
      row({ label: "4–6 months", dueDay: 120, windowStartDay: 120, windowEndDay: 183 }),
    ],
  },
  IMMUNIZATION: {
    title: "Immunization (KEPI): standard draft",
    sourceNote: "Draft laid out from the Kenya Expanded Programme on Immunization childhood schedule. Check vaccines, timing, routes and sites against the current KEPI schedule before switching it on; add a hepatitis B birth dose or HPV if current guidance includes them. County-specific vaccines are marked optional.",
    items: [
      dose("BCG", "BCG", 1, 0, 364, "Intradermal", null, { label: "BCG (at birth)" }),
      dose("OPV", "Oral polio vaccine", 0, 0, 13, "Oral", null, { note: "Birth dose: give within 2 weeks of birth." }),
      dose("OPV", "Oral polio vaccine", 1, week(6), week(10) - 1, "Oral", null),
      dose("PENTA", "DPT-HepB-Hib (pentavalent)", 1, week(6), week(10) - 1, "Intramuscular", "Left thigh (anterolateral)"),
      dose("PCV", "Pneumococcal conjugate vaccine", 1, week(6), week(10) - 1, "Intramuscular", "Right thigh (anterolateral)"),
      dose("ROTA", "Rotavirus vaccine", 1, week(6), week(10) - 1, "Oral", null),
      dose("OPV", "Oral polio vaccine", 2, week(10), week(14) - 1, "Oral", null),
      dose("PENTA", "DPT-HepB-Hib (pentavalent)", 2, week(10), week(14) - 1, "Intramuscular", "Left thigh (anterolateral)"),
      dose("PCV", "Pneumococcal conjugate vaccine", 2, week(10), week(14) - 1, "Intramuscular", "Right thigh (anterolateral)"),
      dose("ROTA", "Rotavirus vaccine", 2, week(10), week(14) - 1, "Oral", null),
      dose("OPV", "Oral polio vaccine", 3, week(14), week(18) - 1, "Oral", null),
      dose("PENTA", "DPT-HepB-Hib (pentavalent)", 3, week(14), week(18) - 1, "Intramuscular", "Left thigh (anterolateral)"),
      dose("PCV", "Pneumococcal conjugate vaccine", 3, week(14), week(18) - 1, "Intramuscular", "Right thigh (anterolateral)"),
      dose("IPV", "Inactivated polio vaccine", 1, week(14), week(18) - 1, "Intramuscular", "Right thigh (anterolateral)"),
      dose("VITA", "Vitamin A", 1, 182, 364, "Oral", null, { label: "Vitamin A (6 months)", note: "Then every 6 months up to 59 months." }),
      dose("MALARIA", "Malaria vaccine", 1, 182, 212, "Intramuscular", "Left upper arm", { optional: true, note: "Only in counties where the malaria vaccine is given." }),
      dose("MALARIA", "Malaria vaccine", 2, 213, 243, "Intramuscular", "Left upper arm", { optional: true, note: "Only in counties where the malaria vaccine is given." }),
      dose("MR", "Measles-Rubella", 1, 273, 364, "Subcutaneous", "Right upper arm"),
      dose("YF", "Yellow fever", 1, 273, 364, "Subcutaneous", "Left upper arm", { optional: true, note: "Only in counties where yellow fever vaccine is given." }),
      dose("MALARIA", "Malaria vaccine", 3, 273, 303, "Intramuscular", "Left upper arm", { optional: true, note: "Only in counties where the malaria vaccine is given." }),
      dose("VITA", "Vitamin A", 2, 365, 547, "Oral", null, { label: "Vitamin A (12 months)" }),
      dose("MR", "Measles-Rubella", 2, 547, 729, "Subcutaneous", "Right upper arm", { label: "Measles-Rubella dose 2 (18 months)" }),
      dose("VITA", "Vitamin A", 3, 547, 729, "Oral", null, { label: "Vitamin A (18 months)" }),
      dose("VITA", "Vitamin A", 4, 730, 912, "Oral", null, { label: "Vitamin A (24 months)" }),
      dose("MALARIA", "Malaria vaccine", 4, 730, 790, "Intramuscular", "Left upper arm", { optional: true, note: "Only in counties where the malaria vaccine is given." }),
      dose("VITA", "Vitamin A", 5, 912, 1094, "Oral", null, { label: "Vitamin A (30 months)" }),
      dose("VITA", "Vitamin A", 6, 1095, 1277, "Oral", null, { label: "Vitamin A (36 months)" }),
      dose("VITA", "Vitamin A", 7, 1277, 1459, "Oral", null, { label: "Vitamin A (42 months)" }),
      dose("VITA", "Vitamin A", 8, 1460, 1642, "Oral", null, { label: "Vitamin A (48 months)" }),
      dose("VITA", "Vitamin A", 9, 1642, 1824, "Oral", null, { label: "Vitamin A (54 months)" }),
    ],
  },
};

// ---- Using an active schedule -------------------------------------------------------------

const DAY_MS = 86_400_000;
const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
export const addDays = (iso: string, days: number) => new Date((dayNumber(iso) + days) * DAY_MS).toISOString().slice(0, 10);
const TERM_DAYS = 280;

export type ScheduledContact = { label: string; dueDate: string; windowStart: string; windowEnd: string; overdue: boolean };
type ContactItem = Pick<ScheduleItem, "label" | "dueDay" | "windowStartDay" | "windowEndDay">;

/**
 * The next scheduled contact: the first contact whose window has not ended by the last contact
 * date (a contact inside a window covers it). Overdue when its window has ended before today.
 * Returns null when every contact is covered or past.
 */
function nextContact(anchor: string, lastContact: string | null, today: string, items: ContactItem[]): ScheduledContact | null {
  const sorted = [...items].sort((a, b) => a.dueDay - b.dueDay);
  const covered = lastContact ? dayNumber(lastContact) : -Infinity;
  for (const item of sorted) {
    const windowEnd = addDays(anchor, item.windowEndDay);
    if (dayNumber(windowEnd) <= covered) continue;
    if (lastContact && dayNumber(addDays(anchor, item.windowStartDay)) <= covered) continue;
    // A window that ended before today with a later window already open is skipped, not owed.
    const later = sorted.find(other => other.dueDay > item.dueDay);
    if (dayNumber(windowEnd) < dayNumber(today) && later && dayNumber(addDays(anchor, later.windowStartDay)) <= dayNumber(today)) continue;
    return { label: item.label, dueDate: addDays(anchor, item.dueDay), windowStart: addDays(anchor, item.windowStartDay), windowEnd, overdue: dayNumber(windowEnd) < dayNumber(today) };
  }
  return null;
}

/** ANC: days count from the start of pregnancy dated by the EDD (EDD − 280 days). */
export function nextAncContact(estimatedDeliveryDate: string, lastContact: string | null, today: string, items: ContactItem[]) {
  return nextContact(addDays(estimatedDeliveryDate, -TERM_DAYS), lastContact, today, items);
}

/** PNC: days count from the delivery date. */
export function nextPncContact(deliveryDate: string, lastContact: string | null, today: string, items: ContactItem[]) {
  return nextContact(deliveryDate, lastContact, today, items);
}

export type DoseStatus = "GIVEN" | "DUE" | "OVERDUE" | "UPCOMING" | "OPTIONAL";
export type ImmunizationRow = {
  itemId?: string; label: string; vaccineCode: string; vaccineName: string; doseNumber: number; route: string | null; site: string | null;
  optional: boolean; note: string | null; dueDate: string; windowEnd: string; status: DoseStatus; givenOn: string | null;
};
type DoseItem = Pick<ScheduleItem, "label" | "dueDay" | "windowStartDay" | "windowEndDay" | "vaccineCode" | "vaccineName" | "doseNumber" | "route" | "site" | "optional" | "note"> & { id?: string };

/**
 * Each scheduled dose's status for a child born on dateOfBirth. A dose counts as given when a
 * dose with the same vaccine code and dose number is recorded (not entered in error). Optional
 * rows never become due or overdue.
 */
export function immunizationStatus(dateOfBirth: string, today: string, given: { vaccineCode: string; doseNumber: number; givenOn: string }[], items: DoseItem[]): ImmunizationRow[] {
  const givenByDose = new Map(given.map(dose => [`${dose.vaccineCode}:${dose.doseNumber}`, dose.givenOn]));
  const now = dayNumber(today);
  return [...items].sort((a, b) => a.dueDay - b.dueDay).flatMap(item => {
    if (!item.vaccineCode || !item.vaccineName || item.doseNumber === null) return [];
    const givenOn = givenByDose.get(`${item.vaccineCode}:${item.doseNumber}`) ?? null;
    const dueDate = addDays(dateOfBirth, item.dueDay);
    const windowEnd = addDays(dateOfBirth, item.windowEndDay);
    const status: DoseStatus = givenOn ? "GIVEN"
      : item.optional ? "OPTIONAL"
        : now < dayNumber(addDays(dateOfBirth, item.windowStartDay)) ? "UPCOMING"
          : now <= dayNumber(windowEnd) ? "DUE" : "OVERDUE";
    return [{
      itemId: item.id, label: item.label, vaccineCode: item.vaccineCode, vaccineName: item.vaccineName, doseNumber: item.doseNumber,
      route: item.route, site: item.site, optional: item.optional, note: item.note, dueDate, windowEnd, status, givenOn,
    }];
  });
}
