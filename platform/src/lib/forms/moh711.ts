import { cellId, type CellDef, type ColumnDef, type RowDef, type RuleDef, type SummaryFormDef, type TableDef } from "../summary-forms";

/**
 * MOH 711 – Integrated Programme Summary Report Form: Reproductive & Child Health, Medical &
 * Rehabilitation Services. Transcribed from the facility's own completed copy (a photograph of the
 * form in use, supplied by the facility). Codes and labels are as printed; wording that was hard to
 * read is listed in `checkWording`. EMR rules are proposals that the facility checks.
 */

const manual: CellDef = { kind: "manual" };
const blocked: CellDef = { kind: "blocked" };
const emr = (rule: string): CellDef => ({ kind: "emr", rule });
const total = (...sum: string[]): CellDef => ({ kind: "total", sum });
const TOTAL: ColumnDef[] = [{ key: "total", label: "Total" }];

type Spec = [key: string, code: string, label: string, cell?: CellDef];
const single = (specs: Spec[]): RowDef[] => specs.map(([key, code, label, cell]) => ({ key, code, label, cells: { total: cell ?? manual } }));
/** Rows typed in across every column. */
const grid = (columns: ColumnDef[], specs: [key: string, code: string, label: string][], blockedColumns: Record<string, string[]> = {}): RowDef[] =>
  specs.map(([key, code, label]) => ({
    key, code, label,
    cells: Object.fromEntries(columns.map(column => [column.key, blockedColumns[key]?.includes(column.key) ? blocked : manual])),
  }));
const sexColumns: ColumnDef[] = [{ key: "f", label: "F" }, { key: "m", label: "M" }, { key: "total", label: "Total" }];
/** F / M typed in or counted, Total = F + M. */
function sexRow(key: string, code: string, label: string, rule?: string, style?: RowDef["style"]): RowDef {
  return { key, code, label, style, cells: { f: rule ? emr(`${rule}.f`) : manual, m: rule ? emr(`${rule}.m`) : manual, total: total(cellId(key, "f"), cellId(key, "m")) } };
}

const anc: TableDef = {
  key: "A",
  title: "A. ANC / PMCT",
  columns: TOTAL,
  rows: single([
    ["A1n", "1", "No. of ANC Clients – New", emr("anc.new")],
    ["A1r", "2", "No. of ANC Clients – Re-visit", emr("anc.revisit")],
    ["A3", "3", "No. of Clients given IPT (1st dose)", emr("anc.iptp1")],
    ["A4", "4", "No. of Clients given IPT (2nd dose)", emr("anc.iptp2")],
    ["A5", "5", "No. of Clients given IPT (3rd dose)", emr("anc.iptp3")],
    ["A6", "6", "No. of Clients with Hb < 11 g/dl", emr("anc.hbLow")],
    ["A7", "7", "No. of clients with pregnancy at 1st ANC contact at 12 or Less weeks", emr("anc.early")],
    ["A8", "8", "No. of Clients completed 4th ANC Contacts", emr("anc.contact4")],
    ["A9", "9", "No. of Clients completed 8th ANC Contacts", emr("anc.contact8")],
    ["A10", "10", "No. of LLINs distributed to under 1 year"],
    ["A11", "11", "No. of LLINs distributed to ANC clients", emr("anc.llin")],
    ["A12", "12", "No. of clients – Tested for Syphilis", emr("anc.syphilisTested")],
    ["A13", "13", "No. of clients – Positive (+ve)", emr("anc.syphilisPositive")],
    ["A14", "14", "Total women done breast examination"],
    ["A15", "15", "No. of adolescents (10-14 years) presenting with pregnancy at 1st ANC contact", emr("anc.age10to14")],
    ["A16", "16", "No. of adolescents (15-19 years) presenting with pregnancy at 1st ANC contact", emr("anc.age15to19")],
    ["A17", "17", "No. of youth (20-24 years) presenting with pregnancy at 1st ANC contact", emr("anc.age20to24")],
    ["A18", "18", "No. of clients issued with Iron"],
    ["A19", "19", "No. of clients issued with Folic"],
    ["A20", "20", "No. of clients issued with Combined Ferrous Folate", emr("anc.ifas")],
    ["A21", "21", "No. of pregnant women presenting in ANC with complication associated with FGM"],
  ]),
};

const maternity: TableDef = {
  key: "B",
  title: "B. Maternity and Newborn",
  columns: TOTAL,
  rows: [
    ...single([
      ["B1", "1", "Normal Deliveries", emr("delivery.normal")],
      ["B2", "2", "Caesarean Sections", emr("delivery.caesarean")],
      ["B3", "3", "Breech Delivery"],
      ["B4", "4", "Assisted Vaginal Deliveries (Vacuum Extraction)", emr("delivery.assisted")],
    ]),
    { key: "Btotal", code: "", label: "Total deliveries", style: "total", cells: { total: total(...["B1", "B2", "B3", "B4"].map(key => cellId(key, "total"))) } },
    ...single([
      ["B5o", "5", "No. of Mothers given uterotonics within 1 minute – Oxytocin"],
      ["B5c", "5", "No. of Mothers given uterotonics within 1 minute – Carbatosin"],
      ["B6", "6", "Live Births", emr("delivery.liveBirths")],
      ["B7", "7", "No. of Low Birth Weight Babies (below 2500 grams)"],
      ["B8", "8", "No of Low APGAR Score (≤ 6 at 5 Min)"],
      ["B9", "9", "No. of births with deformities"],
      ["B10", "10", "No. of babies applied chlorhexidine for cord care"],
      ["B11", "11", "No. of neonates given Vit \"K\""],
      ["B12", "12", "No. of babies given tetracycline at birth"],
      ["B13", "13", "Pre-Term babies"],
      ["B14", "14", "No. of babies discharged alive"],
      ["B15", "15", "No. of Infants initiated on breastfeeding within 1 hour after birth"],
      ["B16", "16", "Total Deliveries from HIV +ve women"],
      ["B17", "17", "Perinatal Deaths – Fresh still birth"],
      ["B18", "18", "Perinatal Deaths – Macerated still birth"],
      ["B19", "19", "Perinatal Deaths – Death 0-7 days"],
      ["B20", "20", "Neonatal Deaths 0-28 days"],
      ["B21", "21", "Maternal deaths 10-14 Years"],
      ["B22", "22", "Maternal deaths 15-19 Years"],
      ["B23", "23", "Maternal deaths 20-24 Years"],
      ["B24", "24", "Maternal deaths 25+ Years"],
      ["B25", "25", "Maternal deaths audited within 7 days"],
      ["B26", "26", "No. of neonatal deaths audited within 7 days"],
    ]),
  ],
  note: "Stillbirths are not split into fresh and macerated in the EMR, so B17 and B18 are typed in.",
};

const complicationColumns: ColumnDef[] = [{ key: "alive", label: "Alive" }, { key: "dead", label: "Dead" }, { key: "total", label: "Total" }];
const complications: TableDef = {
  key: "Bc",
  title: "Maternal complications",
  columns: complicationColumns,
  rows: [
    ["B27", "27", "A.P.H. (Ante Partum Haemorrhage)"],
    ["B28", "28", "P.P.H. (Post Partum Haemorrhage)"],
    ["B29", "29", "Eclampsia"],
    ["B30", "30", "Ruptured Uterus"],
    ["B31", "31", "Obstructed labour"],
    ["B32", "32", "Sepsis"],
    ["B33", "33", "Number of Mothers with delivery complications associated with FGM"],
  ].map(([key, code, label]) => ({ key, code, label, cells: { alive: manual, dead: manual, total: total(cellId(key, "alive"), cellId(key, "dead")) } })),
};

const neonates: TableDef = {
  key: "Bn",
  title: "Neonate Care and Outcome",
  columns: TOTAL,
  rows: single([
    ["B34", "34", "Causes of neonatal deaths – No of neonatal deaths due to Sepsis"],
    ["B35", "35", "Causes of neonatal deaths – No. of neonatal deaths due to Prematurity"],
    ["B36", "36", "Causes of neonatal deaths – No. of neonatal deaths due to Asphyxia"],
    ["B37", "37", "No. of Neonatal initiated on Kangaroo Mother Care"],
    ["B38", "38", "No. of Referrals from Community Unit"],
  ]),
};

const sgbvColumns: ColumnDef[] = [{ key: "a0", label: "0-9 yrs" }, { key: "a10", label: "10-17 yrs" }, { key: "a18", label: "18-49yrs" }, { key: "a50", label: "50+yrs" }];
const sgbv: TableDef = {
  key: "C",
  title: "C. Sexual and Gender Based Violence (SGBV)",
  columns: sgbvColumns,
  rows: grid(sgbvColumns, [
    ["C1", "1", "Total SGBV survivors seen (Rape, attempted rape, defilement and assault)"],
    ["C2", "2", "No. of SGBV survivors presenting within 72 hrs"],
    ["C3", "3", "No. of eligible survivors initiating PEP"],
    ["C4", "4", "No. of eligible survivors Completed PEP"],
    ["C5", "5", "No. of SGBV survivors seroconverting 3 months after exposure"],
    ["C6", "6", "No. of SGBV survivors eligible for ECP"],
    ["C7", "7", "No. of eligible SGBV survivors who received ECP"],
    ["C8", "8", "No. of rape/defilement Survivors Pregnant after 4weeks"],
    ["C9", "9", "No. of RC IPV clients seen"],
    ["C10", "10", "No. of survivors with disability"],
  ]),
};

const nr: ColumnDef[] = [{ key: "new", label: "NEW" }, { key: "revisit", label: "RE-VISITS" }];
const fp: TableDef = {
  key: "D",
  title: "D. Family Planning (Number of clients issued with contraceptives)",
  columns: nr,
  rows: grid(nr, [
    ["D1", "1", "No. of 1st ever users of contraceptive"],
    ["D2", "2", "Pills – Progestin only pills"],
    ["D3", "3", "Pills – Combined Oral Contraceptive pills"],
    ["D4", "4", "Pills – Emergency contraceptive pill"],
    ["D5", "5", "Injectables – DMPA- IM"],
    ["D6", "6", "Injectables – DMPA - SC"],
    ["D7", "7", "Condoms – No. of clients received (Male condoms)"],
    ["D8", "8", "Condoms – No. of clients received (Female condoms)"],
    ["D9", "9", "Condoms – No. of clients received (Both Male and Female condoms)"],
    ["D10", "10", "Natural FP – No. of clients counselled on Natural FP"],
    ["D11", "11", "Natural FP – No. of clients given cycle beads"],
  ], { D1: ["revisit"], D10: ["revisit"], D11: ["revisit"] }),
  note: "Family planning is typed in until the FP clinic records which method was given.",
};
const larcColumns: ColumnDef[] = [{ key: "first", label: "1st time Insertion" }, { key: "re", label: "Reinsertion" }];
const larc: TableDef = {
  key: "Dl",
  title: "Long acting and permanent methods",
  columns: larcColumns,
  rows: grid(larcColumns, [
    ["D12", "12", "Implants – 1 Rod"],
    ["D13", "13", "Implants – 2 Rods"],
    ["D14", "14", "I.U.C.D insertion – Hormonal"],
    ["D15", "15", "I.U.C.D insertion – Non- Hormonal"],
    ["D16", "16", "Voluntary surgical contraception – BTL"],
    ["D17", "17", "Voluntary surgical contraception – Vasectomy"],
  ], { D16: ["re"], D17: ["re"] }),
};
const fpOther: TableDef = {
  key: "Dr",
  title: "Removals and FP services",
  columns: nr,
  rows: grid(nr, [
    ["D18", "18", "Removals – I.U.C.D"],
    ["D19", "19", "Removals – Implants"],
    ["D20", "20", "Number of Clients receiving All FP services (Issued with commodities plus other FP services) – Adolescent clients (10-14 Years) receiving FP Services"],
    ["D21", "21", "Adolescent clients (15-19 Years) receiving FP Services"],
    ["D22", "22", "Youth clients (20-24 Years) receiving FP Services"],
    ["D23", "23", "Adults 25+ Years"],
    ["D24", "24", "No. of clients receiving immediate post partum FP Method – within 48 Hours"],
    ["D25", "25", "No. of clients receiving immediate post partum FP Method – 3 days to 6 weeks"],
    ["D26", "26", "No. of clients receiving post abortion FP Method"],
  ], Object.fromEntries(["D18", "D19", "D20", "D21", "D22", "D23", "D24", "D25", "D26"].map(key => [key, ["revisit"]]))),
};

const pac: TableDef = {
  key: "E",
  title: "E. Post Abortal Care (PAC) Services",
  columns: TOTAL,
  rows: single([
    ["E1", "1", "No. of adolescents (10-19 years) receiving PAC Services"],
    ["E2", "2", "No. of youth (20-24 years) receiving PAC Services"],
    ["E3", "3", "No. Receiving PAC (25 Years plus)"],
  ]),
};

const WEIGHT_BANDS = [["0to6", "1", "0 - <6 months"], ["6to23", "2", "6-23 months"], ["24to59", "3", "24-59 months"]] as const;
const weightRows = WEIGHT_BANDS.flatMap(([band, code, label]) => [
  sexRow(`F${code}normal`, code, `${label}: Normal Weight for Age`),
  sexRow(`F${code}under`, code, `${label}: Underweight`),
  sexRow(`F${code}severe`, code, `${label}: Severe Underweight`),
  sexRow(`F${code}over`, code, `${label}: Overweight`),
  sexRow(`F${code}obese`, code, `${label}: Obese`),
  sexRow(`F${code}weighed`, code, `${label}: Total Weighed`, `growth.weighed.${band}`, "total"),
]);
const heightRows = ([["0to6", "5", "0-<6 Months"], ["6to23", "6", "6 - 23 months"], ["24to59", "7", "24 - 59 months"]] as const).flatMap(([band, code, label]) => [
  sexRow(`F${code}normal`, code, `${label}: Normal Height for Age`),
  sexRow(`F${code}stunted`, code, `${label}: Stunted`),
  sexRow(`F${code}severe`, code, `${label}: Severely Stunted`),
  sexRow(`F${code}measured`, code, `${label}: Total Measured`, `growth.measured.${band}`, "total"),
]);
const chanis: TableDef = {
  key: "F",
  title: "F. Child Health and Nutrition Information System (CHANIS)",
  columns: sexColumns,
  rows: [
    ...weightRows,
    sexRow("F4green", "4", "MUAC 6-59 months: Normal (Green)", "muac.green"),
    sexRow("F4yellow", "4", "MUAC 6-59 months: Moderate (Yellow)", "muac.yellow"),
    sexRow("F4red", "4", "MUAC 6-59 months: Severe (Red)", "muac.red"),
    ...heightRows,
    sexRow("F8new", "8", "0 - 59 Months: New visits", "cwc.newVisits"),
    sexRow("F8kwash", "8", "0 - 59 Months: Kwashiorkor"),
    sexRow("F8marasmus", "8", "0 - 59 Months: Marasmus"),
    sexRow("F8faltering", "8", "0 - 59 Months: Faltering Growth"),
    sexRow("F9", "9", "0 - <6: Exclusive breast feeding"),
    sexRow("F10", "10", "12 - 59 months: Dewormed"),
    sexRow("F11", "11", "6 - 23 months: MNPs Supplementation"),
    sexRow("F12", "12", "No of children who have diarrhoea with severe dehydration"),
    sexRow("F13", "13", "No of children who have diarrhoea with some dehydration"),
    sexRow("F14", "14", "No of children who have diarrhoea with no dehydration"),
    sexRow("F15", "15", "No. of children with diarrhea treated with ORS and Zinc (Co-pack)"),
    sexRow("F16", "16", "No. of children with pneumonia treated with Amoxycillin (DT)"),
    sexRow("F17", "17", "Under five deaths"),
  ],
  note: "Weight-for-age and height-for-age classes are typed in: WHO growth standard tables are not loaded. \"Total Weighed\" and \"Total Measured\" are counted from growth records.",
};
const disabilityColumns: ColumnDef[] = [{ key: "u5", label: "<5 yrs" }, { key: "a5to19", label: "5 - 19 yrs" }];
const disability: TableDef = {
  key: "Fd",
  title: "Disability and milestones",
  columns: disabilityColumns,
  rows: grid(disabilityColumns, [
    ["F18", "18", "No. of children with any kind of disability"],
    ["F19", "19", "No. of children with delayed milestones"],
  ]),
};

const cervicalColumns: ColumnDef[] = [{ key: "u25", label: "<25yrs" }, { key: "a25", label: "25-49yrs" }, { key: "a50", label: "50+yrs" }];
const cervical: TableDef = {
  key: "G",
  title: "G. Cervical cancer screening",
  columns: cervicalColumns,
  rows: grid(cervicalColumns, [
    ["G1", "1", "No. of Client receiving VIA /VILI /HPV VILI / HPV"],
    ["G2", "2", "No Screened for Pap smear"],
    ["G3", "3", "No Screened for HPV test"],
    ["G4", "4", "Number of clients with Positive VIA/VILI result"],
    ["G5", "5", "Number of clients with Positive Cytology result"],
    ["G6", "6", "Number of clients with Positive HPV result"],
    ["G7", "7", "Number of clients with suspicious cancer lesions"],
    ["G8", "8", "Number of clients treated using Cryotherapy"],
    ["G9", "9", "Number of clients treated using LEEP"],
    ["G10", "10", "Number of HIV positive clients screened"],
  ]),
};

const pnc: TableDef = {
  key: "H",
  title: "H. Post Natal Care (PNC)",
  columns: TOTAL,
  rows: single([
    ["H1n", "1", "No. of PNC Clients – New", emr("pnc.new")],
    ["H1r", "2", "No. of PNC Clients – Revisit", emr("pnc.revisit")],
    ["H3", "3", "No of Women counselled on Post Partum FP"],
    ["H4", "4", "No of clients who received Post Partum FP"],
    ["H5a", "5", "No. of Mothers received Postpartum Care – Within 48 hours", emr("pnc.mother.48h")],
    ["H5b", "5", "No. of Mothers received Postpartum Care – Between 3 days to 6 weeks", emr("pnc.mother.6w")],
    ["H5c", "5", "No. of Mothers received Postpartum Care – After 6 weeks", emr("pnc.mother.after")],
    ["H6a", "6", "No. of Babies received Postpartum Care – Within 48 hours", emr("pnc.baby.48h")],
    ["H6b", "6", "No. of Babies received Postpartum Care – Between 3 days to 6 weeks", emr("pnc.baby.6w")],
    ["H6c", "6", "No. of Babies received Postpartum Care – After 6 weeks", emr("pnc.baby.after")],
    ["H7", "7", "Number of Cases of Fistula"],
    ["H8", "8", "No Referred from the community unit for PNC"],
  ]),
};

const rehabilitation: TableDef = {
  key: "I",
  title: "I. Rehabilitation Services",
  columns: TOTAL,
  rows: single([
    ["I1", "1", "Number Assessed"],
    ["I2", "2", "Number Treated"],
    ["I3", "3", "Number Rehabilitated"],
    ["I4", "4", "Number Referred for further Interventions"],
    ["I5", "5", "Number Integrated to Communities"],
  ]),
};
const socialWork: TableDef = {
  key: "J",
  title: "J. Medical Social Work / Mental Health",
  columns: TOTAL,
  rows: single([
    ["J1", "1", "Psycho-Social Counselling"],
    ["J2", "2", "Alcohol and Drug Abuse"],
    ["J3", "3", "Mental illness"],
    ["J4", "4", "Adolescent issues"],
    ["J5", "5", "Psycho-Social Assessments (psycho, social and economic)"],
    ["J6", "6", "Social investigations ( home visits /Followups)"],
    ["J7", "7", "Social Rehabilitation"],
    ["J8", "8", "Outreach Services / Health Talks"],
    ["J9", "9", "Referrals"],
  ]),
};
const physiotherapy: TableDef = {
  key: "K",
  title: "K. Physiotherapy Service",
  columns: TOTAL,
  rows: single([
    ["K1", "1", "Number of PWDs identified and received physiotherapy – OPD"],
    ["K2", "2", "Number of PWDs identified and received physiotherapy – In-patient"],
    ["K3", "3", "Number of other clients /patients receiving physiotherapy – OPD"],
    ["K4", "4", "Number of other clients /patients receiving physiotherapy – In-patient"],
    ["K5", "5", "Total number of treatments"],
    ["K6", "6", "PWDs assessed for registration"],
  ]),
};
const other: TableDef = {
  key: "L",
  title: "L. OTHER",
  columns: TOTAL,
  rows: single([
    ["L1", "1", "Amount of FIF collected"],
    ["L2", "2", "Amount of FIF Waived"],
    ["L3", "3", "Amount of FIF exempted"],
    ["L4", "4", "Number of Disability committee meetings held"],
  ]),
};
const tbColumns: ColumnDef[] = [{ key: "u15", label: "0 -14 years" }, { key: "o15", label: "15 years +" }];
const tb: TableDef = {
  key: "M",
  title: "M. TB SCREENING",
  columns: tbColumns,
  rows: grid(tbColumns, [
    ["M1", "1", "Total Number of people screened"],
    ["M2", "2", "Total Number of presumptive TB cases"],
  ]),
};

const ancRule = (text: string): RuleDef => ({ howCounted: `${text} Counted from ANC assessments saved at visits in the month (cancelled visits left out).` });
const deliveryRule = (what: string): RuleDef => ({ howCounted: `${what} from delivery records whose delivery date falls in the month and whose place of delivery is "This facility".` });
const pncTiming = (who: string, when: string): RuleDef => ({
  howCounted: `Postnatal reviews in the month of ${who}, linked to a recorded delivery, where the visit was ${when} after the delivery date (by facility day).`,
});
const sexRule = (text: string) => (sex: "f" | "m"): RuleDef => ({ howCounted: `${text} ${sex === "f" ? "Girls" : "Boys"} only, by sex recorded at registration.` });
const bandText = { "0to6": "aged 0 to under 6 months", "6to23": "aged 6 to 23 months", "24to59": "aged 24 to 59 months" } as const;
const growthRules: Record<string, RuleDef> = {};
for (const band of ["0to6", "6to23", "24to59"] as const)
  for (const sex of ["f", "m"] as const) {
    growthRules[`growth.weighed.${band}.${sex}`] = sexRule(`Children ${bandText[band]} on the day, with a weight recorded in a growth measurement during the month (one per child).`)(sex);
    growthRules[`growth.measured.${band}.${sex}`] = sexRule(`Children ${bandText[band]} on the day, with a length or height recorded in a growth measurement during the month (one per child).`)(sex);
  }
const muacRules: Record<string, RuleDef> = {};
for (const [colour, text] of [["green", "12.5 cm or more (green)"], ["yellow", "11.5 to under 12.5 cm (yellow)"], ["red", "under 11.5 cm (red)"]] as const)
  for (const sex of ["f", "m"] as const)
    muacRules[`muac.${colour}.${sex}`] = sexRule(`Children aged 6 to 59 months whose latest MUAC in the month was ${text}. These are the WHO cut-offs; check them against current MOH guidance.`)(sex);

export const MOH711: SummaryFormDef = {
  code: "MOH711",
  version: "MOH711-facility-copy-2026-11",
  title: "Integrated Programme Summary Report Form",
  subtitle: "Reproductive & Child Health, Medical & Rehabilitation Services",
  source: "Transcribed from the facility's completed copy of the form in use (November 2026). Compare the wording with your printed form.",
  instructions:
    "Complete every line – leave no blanks. Where the facility does not offer a service, enter NS (No Service); where it does but the data were not recorded, enter NR (Not Recorded).",
  sections: [
    { key: "A", title: "A. ANC / PMCT", tables: [anc] },
    { key: "B", title: "B. Maternity and Newborn", tables: [maternity, complications, neonates] },
    { key: "C", title: "C. Sexual and Gender Based Violence (SGBV)", tables: [sgbv] },
    { key: "D", title: "D. Family Planning", tables: [fp, larc, fpOther] },
    { key: "E", title: "E. Post Abortal Care (PAC) Services", tables: [pac] },
    { key: "F", title: "F. Child Health and Nutrition Information System (CHANIS)", tables: [chanis, disability] },
    { key: "G", title: "G. Cervical cancer screening", tables: [cervical] },
    { key: "H", title: "H. Post Natal Care (PNC)", tables: [pnc] },
    { key: "I", title: "I – M. Rehabilitation, social work, physiotherapy, other and TB screening", tables: [rehabilitation, socialWork, physiotherapy, other, tb] },
  ],
  rules: {
    "anc.new": ancRule("ANC visits that were the 1st contact of the pregnancy at this facility."),
    "anc.revisit": ancRule("ANC visits that were the 2nd or a later contact of the pregnancy."),
    "anc.iptp1": ancRule("Visits where IPTp-SP given was \"SP dose 1\"."),
    "anc.iptp2": ancRule("Visits where IPTp-SP given was \"SP dose 2\"."),
    "anc.iptp3": ancRule("Visits where IPTp-SP given was \"SP dose 3\"."),
    "anc.hbLow": ancRule("Visits where the haemoglobin recorded was below 11 g/dL."),
    "anc.early": ancRule("1st contacts where the gestational age recorded was 12 weeks or less."),
    "anc.contact4": ancRule("Visits that were the 4th contact of the pregnancy."),
    "anc.contact8": ancRule("Visits that were the 8th contact of the pregnancy."),
    "anc.llin": ancRule("Visits where a bed net (LLIN) was recorded as given."),
    "anc.syphilisTested": ancRule("Visits where the syphilis test was recorded as non-reactive or reactive."),
    "anc.syphilisPositive": ancRule("Visits where the syphilis test was recorded as reactive."),
    "anc.age10to14": ancRule("1st contacts of mothers aged 10 to 14 on the day (age from the date of birth at registration)."),
    "anc.age15to19": ancRule("1st contacts of mothers aged 15 to 19 on the day."),
    "anc.age20to24": ancRule("1st contacts of mothers aged 20 to 24 on the day."),
    "anc.ifas": ancRule("Visits where iron and folic acid (IFAS) was recorded as given."),
    "delivery.normal": deliveryRule("Spontaneous vaginal deliveries"),
    "delivery.caesarean": deliveryRule("Caesarean sections"),
    "delivery.assisted": deliveryRule("Assisted vaginal deliveries (vacuum or forceps)"),
    "delivery.liveBirths": deliveryRule("The number of live births"),
    "pnc.new": { howCounted: "Postnatal reviews in the month that were the person's first review after that delivery at this facility (mothers and babies)." },
    "pnc.revisit": { howCounted: "Postnatal reviews in the month that followed an earlier review of the same person after the same delivery." },
    "pnc.mother.48h": pncTiming("mothers", "0 to 2 days"),
    "pnc.mother.6w": pncTiming("mothers", "3 days to 6 weeks (42 days)"),
    "pnc.mother.after": pncTiming("mothers", "more than 6 weeks"),
    "pnc.baby.48h": pncTiming("babies", "0 to 2 days"),
    "pnc.baby.6w": pncTiming("babies", "3 days to 6 weeks (42 days)"),
    "pnc.baby.after": pncTiming("babies", "more than 6 weeks"),
    ...growthRules,
    ...muacRules,
    "cwc.newVisits.f": sexRule("Children under 5 on the day whose first ever Child Welfare visit at this facility was in the month.")("f"),
    "cwc.newVisits.m": sexRule("Children under 5 on the day whose first ever Child Welfare visit at this facility was in the month.")("m"),
  },
  hints: {},
  checkWording: [
    "C. SGBV: each age band may be split in two on the printed form (for example female / male). Here each band has one box.",
    "C9: \"No. of RC IPV clients seen\" was hard to read.",
    "F18–F19: the columns read \"<5 yrs\" and \"5 - 19 yrs\".",
    "J: the row numbers are not visible on the copy; they are numbered 1–9 here.",
    "M: rows after M2 may be cut off on the copy.",
  ],
};
