import { cellId, type CellDef, type RowDef, type RuleDef, type SummaryFormDef, type TableDef } from "../summary-forms";

/**
 * MOH 717 – Monthly Service Workload Report for Health Facilities, Revised April 2019.
 * Row codes and labels are copied from the printed form (including its own repeated codes,
 * "A.1.5" and "A.3.8"). EMR rules are proposals that the facility checks against its registers.
 */

const manual: CellDef = { kind: "manual" };
const emr = (rule: string): CellDef => ({ kind: "emr", rule });
const total = (...sum: string[]): CellDef => ({ kind: "total", sum });

const NRT = [
  { key: "new", label: "NEW" },
  { key: "reatt", label: "RE-ATT" },
  { key: "total", label: "TOTAL" },
];
const NUMBER = [{ key: "number", label: "Number" }];

/** Outpatient service groups counted from visits; each has a New and a Re-attendance rule. */
export const MOH717_VISIT_GROUPS = {
  "opd.over5.male": "general outpatient visits (filter clinics) by males aged 5 years or more",
  "opd.over5.female": "general outpatient visits (filter clinics) by females aged 5 years or more",
  "opd.under5.male": "general outpatient visits (filter clinics) by boys under 5 years",
  "opd.under5.female": "general outpatient visits (filter clinics) by girls under 5 years",
  "opd.over60": "general outpatient visits (filter clinics) by patients aged 60 years or more (already counted in the rows above)",
  casualty: "visits checked in to the Emergency clinic",
  "special.medical": "visits to the Diabetes, Hypertension and other NCD clinics",
  "special.paediatrics": "visits checked in to the Paediatrics clinic",
  "special.oncology": "visits to the Cancer care clinic",
  "special.renal": "visits to the Dialysis clinic",
  "special.other": "visits to the Sickle-cell care clinic and to any other clinic this form does not list",
  "mch.cwc": "visits to the Child Welfare clinic",
  "mch.anc": "visits to the ANC clinic",
  "mch.pnc": "visits to the MCH / PNC clinic",
  "mch.fp": "visits to the Family Planning clinic",
} as const;
export type Moh717VisitGroup = keyof typeof MOH717_VISIT_GROUPS;

/** Shared by every visit-counted row; shown once per table. */
export const MOH717_VISIT_NOTE = "New = the patient's first visit to that service this calendar year; RE-ATT = any later visit. Cancelled visits are left out. Age is worked out from the date of birth recorded at registration, on the day of the visit.";
const visitRules: Record<string, RuleDef> = {};
for (const [group, who] of Object.entries(MOH717_VISIT_GROUPS)) {
  visitRules[`${group}.new`] = { howCounted: `NEW – ${who.charAt(0).toUpperCase()}${who.slice(1)}: first visit this year.` };
  visitRules[`${group}.reatt`] = { howCounted: `RE-ATT – ${who.charAt(0).toUpperCase()}${who.slice(1)}: a later visit this year.` };
}

function nrtRow(key: string, code: string, label: string, group?: Moh717VisitGroup, style?: RowDef["style"]): RowDef {
  const cell = (column: "new" | "reatt") => (group ? emr(`${group}.${column}`) : manual);
  return { key, code, label, style, cells: { new: cell("new"), reatt: cell("reatt"), total: total(cellId(key, "new"), cellId(key, "reatt")) } };
}
function nrtTotalRow(key: string, code: string, label: string, parts: string[]): RowDef {
  return {
    key, code, label, style: "total",
    cells: Object.fromEntries(NRT.map(column => [column.key, total(...parts.map(part => cellId(part, column.key)))])),
  };
}
function numberRows(rows: [key: string, code: string, label: string, cell?: CellDef][]): RowDef[] {
  return rows.map(([key, code, label, cell]) => ({ key, code, label, cells: { number: cell ?? manual } }));
}

const opd: TableDef = {
  key: "A1",
  title: "A.1 GENERAL OUTPATIENTS (FILTER CLINICS)",
  columns: NRT,
  rows: [
    nrtRow("A.1.1", "A.1.1", "Over 5 - Male", "opd.over5.male"),
    nrtRow("A.1.2", "A.1.2", "Over 5 - Female", "opd.over5.female"),
    nrtRow("A.1.3", "A.1.3", "Children Under 5 - Male", "opd.under5.male"),
    nrtRow("A.1.4", "A.1.4", "Children Under 5 - Female", "opd.under5.female"),
    nrtRow("A.1.5-over60", "A.1.5", "Over 60 years", "opd.over60"),
    nrtTotalRow("A.1.5-total", "A.1.5", "TOTAL GENERAL OUTPATIENTS", ["A.1.1", "A.1.2", "A.1.3", "A.1.4"]),
    nrtRow("A.2", "A.2.", "CASUALTY", "casualty"),
  ],
  note: `General outpatients are visits checked in to Outpatient, Walk-in, Medicine refill or Other (or with no clinic recorded). "Over 60 years" is part of the over-5 rows, so it is not added again in the total. ${MOH717_VISIT_NOTE} Patients with no recorded sex of male or female are left out of the male/female rows.`,
};

const specialRows: [string, string, Moh717VisitGroup?][] = [
  ["A.3.1", "E.N.T. Clinic"],
  ["A.3.2", "Eye Clinic"],
  ["A.3.3", "TB and Leprosy"],
  ["A.3.4", "Comprehensive Care Clinic (CCC)"],
  ["A.3.5", "Psychiatry"],
  ["A.3.6", "Orthopaedic Clinic"],
  ["A.3.7", "Occupational Therapy Clinic"],
  ["A.3.8", "Physiotherapy Clinic"],
  ["A.3.9", "Medical Clinics", "special.medical"],
  ["A.3.10", "Surgical Clinics"],
  ["A.3.11", "Paediatrics", "special.paediatrics"],
  ["A.3.12", "Obstetrics/Gynaecology"],
  ["A.3.13", "Nutrition Clinic"],
  ["A.3.14", "Oncology Clinic", "special.oncology"],
  ["A.3.15", "Renal Clinic", "special.renal"],
  ["A.3.16", "All other Special Clinics", "special.other"],
];
const special: TableDef = {
  key: "A3",
  title: "A.3 SPECIAL CLINICS (if recorded separately from General Filter Clinics)",
  columns: NRT,
  rows: [
    ...specialRows.map(([code, label, group]) => nrtRow(code, code, label, group)),
    nrtTotalRow("A.3.8-total", "A.3.8", "TOTAL SPECIAL CLINICS", specialRows.map(([code]) => code)),
  ],
  note: MOH717_VISIT_NOTE,
};

const mch: TableDef = {
  key: "A4",
  title: "A.4 MCH/FP CLIENTS",
  columns: NRT,
  rows: [
    nrtRow("A.4.1", "A.4.1", "CWC Attendances", "mch.cwc"),
    nrtRow("A.4.2", "A.4.2", "ANC Attendances", "mch.anc"),
    nrtRow("A.4.3", "A.4.3", "PNC Attendances", "mch.pnc"),
    nrtRow("A.4.4", "A.4.4", "FP Attendances", "mch.fp"),
    nrtTotalRow("A.4.5", "A.4.5", "TOTAL MCH/FP", ["A.4.1", "A.4.2", "A.4.3", "A.4.4"]),
  ],
  note: MOH717_VISIT_NOTE,
};

const dental: TableDef = {
  key: "A5",
  title: "A.5 DENTAL CLINIC",
  columns: NRT,
  rows: [
    nrtRow("A.5.1", "A.5.1", "Attendances (Excluding fillings and extractions)"),
    nrtRow("A.5.2", "A.5.2", "Fillings"),
    nrtRow("A.5.3", "A.5.3", "Extractions"),
    nrtTotalRow("A.5.4", "A.5.4", "TOTAL DENTAL SERVICES", ["A.5.1", "A.5.2", "A.5.3"]),
    nrtTotalRow("A.6", "A.6", "TOTAL OUTPATIENT SERVICES (= A.1.5 + A.2 + A.3.7 + A.4.5 + A.5.4)", ["A.1.5-total", "A.2", "A.3.8-total", "A.4.5", "A.5.4"]),
  ],
  note: "The printed A.6 formula names A.3.7 (Occupational Therapy Clinic). This total uses the total of special clinics (the second \"A.3.8\" line), which appears to be what the form means. Check this against your sub-county's practice.",
};

const otherOutpatient: TableDef = {
  key: "A7",
  title: "A.7 – A.12 OTHER OUTPATIENT SERVICES",
  columns: NUMBER,
  rows: numberRows([
    ["A.7", "A.7", "MEDICAL EXAMINATIONS (except p3)"],
    ["A.8", "A.8", "MEDICAL REPORTS (incl. P3, compensation, insurance, etc.)"],
    ["A.9", "A.9", "DRESSINGS"],
    ["A.10", "A.10", "REMOVAL OF STITCHES"],
    ["A.11", "A.11", "INJECTIONS"],
    ["A.12", "A.12", "STITCHING"],
  ]),
};

export const MOH717_WARDS = [
  ["medical", "MEDICAL"], ["surgical", "SURGICAL"], ["obsgyn", "OBST/GYN"], ["paediatrics", "PAEDIATRICS"],
  ["maternity", "MATERNITY"], ["eye", "EYE"], ["nursery", "NURSERY/ NEWBORN"], ["orthopaedic", "ORTHOPAEDIC"],
  ["isolation", "ISOLATION"], ["amenity", "AMENITY"], ["psychiatry", "PSYCHIATRY"], ["icu", "ICU"],
  ["renal", "RENAL"], ["other", "OTHER"],
] as const;
const wardColumns = [...MOH717_WARDS.map(([key, label]) => ({ key, label })), { key: "total", label: "TOTAL" }];
function wardRow(key: string, code: string, label: string): RowDef {
  return {
    key, code, label,
    cells: { ...Object.fromEntries(MOH717_WARDS.map(([ward]) => [ward, manual])), total: total(...MOH717_WARDS.map(([ward]) => cellId(key, ward))) },
  };
}
function wardTotalRow(key: string, code: string, label: string, parts: string[]): RowDef {
  return {
    key, code, label, style: "total",
    cells: Object.fromEntries(wardColumns.map(column => [column.key, total(...parts.map(part => cellId(part, column.key)))])),
  };
}
const inpatients: TableDef = {
  key: "B1",
  title: "B.1 INPATIENTS",
  columns: wardColumns,
  rows: [
    wardRow("B.1.1", "B.1.1", "Discharges"),
    wardRow("B.1.2", "B.1.2", "Deaths"),
    wardRow("B.1.3", "B.1.3", "Abscondees"),
    wardRow("B.1.4", "B. 1.4", "Referrals Out of the Facility"),
    wardTotalRow("B.1.5", "B.1.5", "TOTAL DISCHARGES, DEATHS, etc.", ["B.1.1", "B.1.2", "B.1.3", "B.1.4"]),
    wardTotalRow("B.1.6", "B.1.6", "Admissions", ["B.1.7a", "B.1.7b"]),
    wardRow("B.1.7a", "B.1.7a", "Admission Under Five"),
    wardRow("B.1.7b", "B.1.7.b", "Admission over Five"),
    wardRow("B.1.8", "B.1.8", "Paroles"),
    wardRow("B.1.9", "B.1.9", "Occupied Bed Days- NHIF Members/ And other Insurers"),
    wardRow("B.1.10", "B.1.10", "Occupied Bed Days- Cash"),
    wardRow("B.1.11", "B.1.11", "Well Persons Days"),
    wardRow("B.1.12", "B.1.12", "Beds- Authorized"),
    wardRow("B.1.13", "B.1.13", "Beds- Actual Physical"),
    wardRow("B.1.14", "B.1.14", "Cots- Authorized"),
    wardRow("B.1.15", "B.1.15", "Cots- Actual Physical"),
    wardRow("B.1.16", "B.1.16", "Incubator- Authorized"),
    wardRow("B.1.17", "B.1.17", "Incubator- Actual Physical"),
  ],
  note: "Admissions (B.1.6) is the sum of B.1.7a and B.1.7b. If the facility has no inpatient wards, use \"No service\" for this table.",
};

const maternity: TableDef = {
  key: "B2",
  title: "B.2 MATERNITY SERVICES",
  columns: NUMBER,
  rows: numberRows([
    ["B.2.1", "B.2.1", "Normal deliveries", emr("delivery.normal")],
    ["B.2.2", "B.2.2", "Caesarean sections", emr("delivery.caesarean")],
    ["B.2.3", "B.2.3", "Breech Deliveries"],
    ["B.2.4", "B.2.4", "Assisted Vaginal Delivery", emr("delivery.assisted")],
    ["B.2.5a", "B.2.5a", "BBA (Born before arrival)", emr("delivery.bba")],
    ["B.2.5b", "B.2.5b", "Maternal deaths"],
    ["B.2.6", "B.2.6", "Maternal deaths audited"],
    ["B.2.7", "B.2.7", "Live births", emr("delivery.liveBirths")],
    ["B.2.8", "B.2.8", "Still births", emr("delivery.stillBirths")],
    ["B.2.9", "B.2.9", "Neonatal deaths"],
    ["B.2.10", "B.2.10", "Neonatal deaths Audits"],
    ["B.2.11", "B.2.11", "Low Birth weight babies (under 2500gms)"],
    ["B.2.12", "B.2.12", "Total Discharges: new born"],
  ]),
};

const operations: TableDef = {
  key: "B3",
  title: "B.3 OPERATIONS",
  columns: [{ key: "booked", label: "No. Booked" }, { key: "operated", label: "No. Operated" }],
  rows: [
    ["B.3.1", "B.3.1", "Minor Surgeries (excluding circumcision)"],
    ["B.3.1.1", "B.3.1.1.", "Emergencies"],
    ["B.3.1.2", "B.3.1.2.", "Cold Cases"],
    ["B.3.2", "B.3.2", "Circumcision"],
    ["B.3.3", "B.3.3", "Major Surgeries"],
  ].map(([key, code, label]) => ({ key, code, label, cells: { booked: manual, operated: manual } })),
};

const orthoColumns = [
  { key: "u5new", label: "<5 years New" }, { key: "u5rev", label: "<5 years Revisit" },
  { key: "o5new", label: ">5 years New" }, { key: "o5rev", label: ">5 years Revisit" },
];
const orthoRow = (key: string, label: string, noRevisit = false): RowDef => ({
  key, code: "", label,
  cells: { u5new: manual, u5rev: noRevisit ? { kind: "blocked" } : manual, o5new: manual, o5rev: noRevisit ? { kind: "blocked" } : manual },
});
const orthopaedic: TableDef = {
  key: "B4",
  title: "B4. ORTHOPAEDIC TRAUMA SERVICES",
  columns: orthoColumns,
  columnGroups: [{ label: "<5years", span: 2 }, { label: "> 5years", span: 2 }],
  rows: [
    orthoRow("B4.casts", "No of Casts fixed"),
    orthoRow("B4.tractions", "No of Tractions fixed.", true),
    orthoRow("B4.reductions", "No of Closed Reductions (Fractures, Dislocation)"),
    orthoRow("B4.theatre", "No of Orthopeadic Cases assisted in theatre", true),
    orthoRow("B4.clubfoot", "No of club foot seen /corrected (Ponseti method)"),
    orthoRow("B4.crepe", "No of Crepe bandages and arm slings applied"),
  ],
};
const removals: TableDef = {
  key: "B4R",
  title: "Removals",
  columns: [
    { key: "castsU5", label: "Casts <5 years" }, { key: "castsO5", label: "Casts >5 years" },
    { key: "tractionsU5", label: "Tractions <5 years" }, { key: "tractionsO5", label: "Tractions >5 years" },
    { key: "exfixO5", label: "Ex-Fixator >5 years" },
  ],
  columnGroups: [{ label: "Casts", span: 2 }, { label: "Tractions", span: 2 }, { label: "Ex-Fixator", span: 1 }],
  rows: [{ key: "B4.removals", code: "", label: "No of Removals done", cells: { castsU5: manual, castsO5: manual, tractionsU5: manual, tractionsO5: manual, exfixO5: manual } }],
};

const specialServices: TableDef = {
  key: "C",
  title: "C. SPECIAL SERVICES (includes both inpatients and outpatients)",
  columns: NUMBER,
  rows: [
    ...numberRows([
      ["C.1.routine", "C.1", "Laboratory- Number of Tests: Routine"],
      ["C.1.special", "C.1", "Laboratory- Number of Tests: Special"],
      ["C.2.plain", "C.2", "X-Ray & Imaging- Number of Examinations: Routine – Plain X-Ray without contrast enhancement"],
      ["C.2.contrast", "C.2", "Special – Contrast enhanced examinations"],
      ["C.2.mri", "C.2", "Special – Magnetic Resonance Imaging"],
      ["C.2.ct", "C.2", "Special – Computerized Tomography"],
      ["C.2.mammography", "C.2", "Special – Mammography"],
      ["C.2.cxrPtb", "C.2", "Special – Chest x-ray for PTB with specialist's report"],
      ["C.3.general", "C 3", "Number of ultrasound examinations: Routine – General ultrasound"],
      ["C.3.obstetric", "C 3", "Special – Obstetric ultrasound"],
    ]),
    { key: "C.4.routine", code: "C.4", label: "Total routine (X-Ray and Imaging)", style: "total", cells: { number: total(cellId("C.2.plain", "number"), cellId("C.3.general", "number")) } },
    {
      key: "C.4.special", code: "C.4", label: "Total special exams (X-Ray and Imaging)", style: "total",
      cells: { number: total(...["C.2.contrast", "C.2.mri", "C.2.ct", "C.2.mammography", "C.2.cxrPtb", "C.3.obstetric"].map(key => cellId(key, "number"))) },
    },
    ...numberRows([
      ["C.5", "C.5", "Physiotherapy - Number of Treatments"],
      ["C.6", "C.6", "Occupational therapy – Number of treatments"],
      ["C.7", "C.7", "Orthopaedic Technology (Prosthetist & Orthotist) - No of ITEMS Prepared and issued e.g. a pair of crutches, Wheelchair, Prosthesis etc. count as one item"],
      ["C.8", "C.8", "Orthopaedic Technology (Prosthetist & Orthotist) - No of ITEMS issued e.g. a pair of crutches, Wheelchair, Prosthesis etc. count as one item"],
    ]),
  ],
  hints: ["laboratoryOrders", "imagingOrders"],
};

const pharmacy: TableDef = {
  key: "D",
  title: "D. PHARMACY",
  columns: [{ key: "number", label: "No. of Prescriptions" }],
  rows: numberRows([
    ["D.1", "D.1", "Common Drugs"],
    ["D.2", "D.2", "Antibiotics"],
    ["D.3", "D.3", "Special Drugs"],
    ["D.4", "D.4", "Drugs For Children"],
  ]),
  hints: ["prescriptionsDispensed"],
};
const mortuary: TableDef = {
  key: "E",
  title: "E. MORTUARY",
  columns: NUMBER,
  rows: numberRows([
    ["E.1", "E.1", "Body days"],
    ["E.2", "E.2", "Embalmment"],
    ["E.3", "E.3", "Post-mortem"],
    ["E.4", "E.4", "Unclaimed body days"],
  ]),
};
const records: TableDef = {
  key: "F",
  title: "F. MEDICAL RECORDS ISSUED",
  columns: NUMBER,
  rows: numberRows([
    ["F.1", "F.1", "New Files/Folders", emr("records.newPatients")],
    ["F.2", "F.2", "Outpatient Cards/booklets"],
  ]),
};
const finance: TableDef = {
  key: "G",
  title: "G. FINANCE",
  columns: NUMBER,
  rows: numberRows([
    ["G.1", "G.1", "Total Amount Collected (Ksh)", emr("finance.collected")],
    ["G.2", "G.2", "Total Amount Received"],
    ["G.3", "G.3", "Clients waived"],
    ["G.4", "G.4", "Total waived (Ksh)"],
    ["G.5", "G.5", "Clients exempted"],
    ["G.6", "G.6", "Total Exempted (Ksh)"],
  ]),
};

const deliveryRule = (what: string): RuleDef => ({
  howCounted: `${what} from delivery records whose delivery date falls in the month and whose place of delivery is "This facility". Deliveries recorded as entered in error are left out.`,
});

export const MOH717: SummaryFormDef = {
  code: "MOH717",
  version: "MOH717-2019-04",
  title: "MOH 717 Monthly Service Workload Report for Health Facilities",
  subtitle: "Revised April 2019",
  source: "Republic of Kenya, Ministry of Health – MOH 717 Workload Summary, Edition April 2019 (copy supplied by the facility).",
  instructions:
    "Complete every line – leave no blanks. If the health institution does not provide a specific service, write \"NS\" (\"No Service\"). If the institution provides the service, but workload data are unavailable, write \"NR\" (\"Not Recorded\"). At the end of each month, this form should be completed in 2 copies and delivered by the 5th day of the following month. The original form should be sent to the Sub County Health Records and Information Office; the copy should be retained by the facility's Health Records and Information Office.",
  sections: [
    { key: "A", title: "A. OUTPATIENT SERVICES", tables: [opd, special, mch, dental, otherOutpatient] },
    { key: "B", title: "B. INPATIENT, MATERNITY AND THEATRE SERVICES", tables: [inpatients, maternity, operations, orthopaedic, removals] },
    { key: "C", title: "C. SPECIAL SERVICES", tables: [specialServices] },
    { key: "D", title: "D. PHARMACY, E. MORTUARY AND F. MEDICAL RECORDS", tables: [pharmacy, mortuary, records] },
    { key: "G", title: "G. FINANCE", tables: [finance] },
  ],
  rules: {
    ...visitRules,
    "delivery.normal": deliveryRule("Spontaneous vaginal deliveries"),
    "delivery.caesarean": deliveryRule("Caesarean sections"),
    "delivery.assisted": deliveryRule("Assisted vaginal deliveries (vacuum or forceps)"),
    "delivery.liveBirths": deliveryRule("The number of live births"),
    "delivery.stillBirths": deliveryRule("The number of stillbirths"),
    "delivery.bba": { howCounted: "Delivery records whose delivery date falls in the month and whose place of delivery is \"On the way, before arrival\"." },
    "records.newPatients": { howCounted: "Patients registered at this facility during the month (new patient records)." },
    "finance.collected": { howCounted: "Confirmed payments received during the month, in whole shillings. Reversed or refunded payments are left out." },
  },
  hints: {
    laboratoryOrders: { label: "Laboratory orders on this month's visits", howCounted: "Laboratory orders (not cancelled) on visits that arrived in the month. Split them into routine and special yourself." },
    imagingOrders: { label: "Imaging orders on this month's visits", howCounted: "Imaging orders (not cancelled) on visits that arrived in the month. Split them by type yourself." },
    prescriptionsDispensed: { label: "Prescriptions dispensed on this month's visits", howCounted: "Medicine orders on visits that arrived in the month that pharmacy dispensed in full or in part. Split them by drug group yourself." },
  },
};
