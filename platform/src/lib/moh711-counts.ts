import { cellId } from "./summary-forms";

/**
 * Pure counting rules for MOH 711 (proposals the facility checks against its registers). The
 * database layer gathers what each service already recorded; nothing here asks for new data.
 */

export type AncVisit = {
  /** Position of this contact in the pregnancy at this facility (1 = first); null when not linked to an episode. */
  contactNumber: number | null;
  ageYears: number | null;
  data: Record<string, unknown>;
};

const total = (row: string) => cellId(row, "total");
const add = (counts: Record<string, number>, id: string, by = 1) => { counts[id] = (counts[id] ?? 0) + by; };
const number = (value: unknown) => {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

export function countAnc(visits: AncVisit[]) {
  const counts: Record<string, number> = {};
  for (const visit of visits) {
    const { data } = visit;
    const first = visit.contactNumber === 1;
    if (visit.contactNumber !== null) add(counts, total(first ? "A1n" : "A1r"));
    const iptp = { "SP dose 1": "A3", "SP dose 2": "A4", "SP dose 3": "A5" }[String(data.iptpDose ?? "")];
    if (iptp) add(counts, total(iptp));
    const hb = number(data.haemoglobin);
    if (hb !== null && hb < 11) add(counts, total("A6"));
    if (first) {
      const weeks = number(data.gestationWeeks);
      if (weeks !== null && weeks <= 12) add(counts, total("A7"));
      const age = visit.ageYears;
      if (age !== null && age >= 10 && age <= 14) add(counts, total("A15"));
      if (age !== null && age >= 15 && age <= 19) add(counts, total("A16"));
      if (age !== null && age >= 20 && age <= 24) add(counts, total("A17"));
    }
    if (visit.contactNumber === 4) add(counts, total("A8"));
    if (visit.contactNumber === 8) add(counts, total("A9"));
    if (data.llin === "Given") add(counts, total("A11"));
    if (data.syphilisTest === "Non-reactive" || data.syphilisTest === "Reactive") add(counts, total("A12"));
    if (data.syphilisTest === "Reactive") add(counts, total("A13"));
    if (data.ifas === "Given") add(counts, total("A20"));
  }
  return counts;
}

export type Delivery = { deliveryMode: string | null; deliveryPlace: string | null; liveBirths: number | null };
export function countDeliveries(deliveries: Delivery[]) {
  const here = deliveries.filter(item => item.deliveryPlace === "THIS_FACILITY");
  return {
    [total("B1")]: here.filter(item => item.deliveryMode === "SPONTANEOUS_VAGINAL").length,
    [total("B2")]: here.filter(item => item.deliveryMode === "CAESAREAN").length,
    [total("B4")]: here.filter(item => item.deliveryMode === "ASSISTED_VAGINAL").length,
    [total("B6")]: here.reduce((sum, item) => sum + (item.liveBirths ?? 0), 0),
  };
}

export type PncReview = {
  isBaby: boolean;
  /** 1 = this person's first review after the delivery at this facility. */
  position: number;
  /** Days from the delivery date to the visit (facility days); null when the delivery date is unknown. */
  days: number | null;
};
export function countPnc(reviews: PncReview[]) {
  const counts: Record<string, number> = {};
  for (const review of reviews) {
    add(counts, total(review.position === 1 ? "H1n" : "H1r"));
    if (review.days === null || review.days < 0) continue;
    const timing = review.days <= 2 ? "a" : review.days <= 42 ? "b" : "c";
    add(counts, total(`${review.isBaby ? "H6" : "H5"}${timing}`));
  }
  return counts;
}

/** Whole months between a date of birth and a day (both `YYYY-MM-DD`). */
export function ageInMonths(dateOfBirth: string, on: string) {
  const [y1, m1, d1] = dateOfBirth.split("-").map(Number);
  const [y2, m2, d2] = on.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
}
const band = (months: number) => months < 0 ? null : months < 6 ? "0to6" : months < 24 ? "6to23" : months < 60 ? "24to59" : null;
const WEIGHT_ROW = { "0to6": "F1weighed", "6to23": "F2weighed", "24to59": "F3weighed" } as const;
const HEIGHT_ROW = { "0to6": "F5measured", "6to23": "F6measured", "24to59": "F7measured" } as const;

export type Growth = { patientId: string; measuredOn: string; dateOfBirth: string | null; sex: "f" | "m" | null; weightKg: number | null; lengthCm: number | null; muacCm: number | null };
/**
 * One count per child per measure in the month: weighed, measured, and the colour of the latest
 * MUAC. Children without a recorded date of birth or sex are left out (age in months is needed).
 */
export function countGrowth(measurements: Growth[]) {
  const counts: Record<string, number> = {};
  const latest = (pick: (item: Growth) => number | null) => {
    const byChild = new Map<string, Growth>();
    for (const item of measurements) {
      if (pick(item) === null || !item.dateOfBirth || !item.sex) continue;
      const current = byChild.get(item.patientId);
      if (!current || item.measuredOn > current.measuredOn) byChild.set(item.patientId, item);
    }
    return [...byChild.values()];
  };
  for (const item of latest(item => item.weightKg)) {
    const group = band(ageInMonths(item.dateOfBirth!, item.measuredOn));
    if (group) add(counts, cellId(WEIGHT_ROW[group], item.sex!));
  }
  for (const item of latest(item => item.lengthCm)) {
    const group = band(ageInMonths(item.dateOfBirth!, item.measuredOn));
    if (group) add(counts, cellId(HEIGHT_ROW[group], item.sex!));
  }
  for (const item of latest(item => item.muacCm)) {
    const months = ageInMonths(item.dateOfBirth!, item.measuredOn);
    if (months < 6 || months >= 60) continue;
    const colour = item.muacCm! < 11.5 ? "F4red" : item.muacCm! < 12.5 ? "F4yellow" : "F4green";
    add(counts, cellId(colour, item.sex!));
  }
  return counts;
}

export type CwcFirstVisit = { dateOfBirth: string | null; ageYears: number | null; sex: "f" | "m" | null; firstVisitDay: string };
/** Children under 5 on the day whose first ever Child Welfare visit here was in the month. */
export function countCwcNew(children: CwcFirstVisit[], first: string, next: string) {
  const counts: Record<string, number> = {};
  for (const child of children) {
    if (!child.sex || child.firstVisitDay < first || child.firstVisitDay >= next) continue;
    const underFive = child.dateOfBirth ? ageInMonths(child.dateOfBirth, child.firstVisitDay) < 60 : child.ageYears !== null && child.ageYears < 5;
    if (underFive) add(counts, cellId("F8new", child.sex));
  }
  return counts;
}
