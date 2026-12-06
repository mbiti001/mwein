"use client";

import { useEffect, useRef, useState } from "react";
import AllergyPanel from "./AllergyPanel";
import { flushSync } from "react-dom";
import { confirmWorkspaceNavigation, useUnsavedConsultation } from "@/components/useUnsavedConsultation";
import { consultationRevision } from "@/lib/consultation-revision";
import ConsultationRecovery from "@/components/ConsultationRecovery";
import { patientClinicalGroup } from "@/lib/domain";
import { jsonRequest } from "@/lib/client-http";
import ProcedureDocumentation from "./ProcedureDocumentation";
import ClinicianConsultationCharge from "./ClinicianConsultationCharge";
import RefillHistory from "./RefillHistory";
import PrescriptionComposer from "@/components/PrescriptionComposer";
import { EncounterNavigation, encounterSections, neighbourSections, type EncounterStep, type EncounterExitActions } from "./EncounterNavigation";
import VisitVitalsPanel from "@/components/VisitVitalsPanel";
import InvestigationReviewPanel from "@/components/InvestigationReviewPanel";
import { isVerifiedResult } from "@/lib/verified-results";
import PatientTrends, { type TrendVisit } from "@/components/PatientTrends";
import {
  SearchableMultiPicker,
} from "@/components/SearchablePicker";

export type ConsultationVisit = {
  id: string;
  visitNumber: string;
  clinic: string;
  clinicCode?: string | null;
  priority: string;
  status?: string;
  arrivedAt: string;
  patient: {
    id: string;
    fullName: string;
    patientNumber: string;
    sexAtBirth: "FEMALE" | "MALE" | "INTERSEX" | "UNKNOWN";
    dateOfBirth?: string | null;
    estimatedAgeYears?: number | null;
    contacts?: {
      type?: string;
      value: string;
      primary?: boolean;
    }[];
    identifiers?: {
      type: string;
      value: string;
    }[];
    allergies?: {
      substance: string;
      reaction?: string | null;
      severity?: string | null;
    }[];
  };
  triage?: {
    triageCategory: string;
    chiefComplaint?: string | null;
    notes?: string | null;
    completedAt?: string | null;
    lastMenstrualPeriod?: string | null;
    estimatedDeliveryDate?: string | null;
    gestationalAgeWeeks?: number | null;
    gestationalAgeDays?: number | null;
    pregnancyDatingMethod?: string | null;
    observations: {
      code: string;
      valueDecimal?: string | null;
      valueText?: string | null;
      unit?: string | null;
    }[];
  } | null;
  encounters?: {
    id?: string;
    updatedAt?: string;
    clinician?: { displayName: string };
    status?: string;
    subjective?: string | null;
    objective?: string | null;
    plan?: string | null;
    diagnoses: {
      id?: string;
      code?: string | null;
      description: string;
      primary: boolean;
      type?: string;
    }[];
  }[];
  orders?: { id: string; type: string; status: string; displayName: string; clinicalIndication?: string | null; prescription?: { id?: string; medicineCode: string; genericName?: string | null; strength?: string | null; dosageForm?: string | null; dose: string; route: string; frequency: string; duration?: string | null; quantity: string; instructions: string; dispenseStatus: string } | null }[];
  invoice?: {
    /** Clinical users see only the consultation fee line, if any. */
    items?: { id: string; serviceCode: string; unitPrice: string | number; quantity?: string | number }[];
    claims: {
      payer: string;
      memberNumber: string;
      status: string;
    }[];
  } | null;
};
type CatalogItem = {
  modality?: string | null;
  code: string;
  name: string;
  category: "LABORATORY_TEST" | "PROCEDURE" | "PHARMACEUTICAL";
  unitPrice: string;
  active: boolean;
  genericName?: string | null;
  medicationConceptId?: string | null;
  therapeuticClass?: string | null;
  strength?: string | null;
  dosageForm?: string | null;
};
type DiagnosisSearchResult = {
  code: string;
  title: string;
  foundationUri?: string;
  linearizationUri?: string;
  codingVersion?: string;
  source: string;
};
type HistoryVisit = {
  triage?: TrendVisit["triage"];
  id: string;
  visitNumber: string;
  clinic: string;
  arrivedAt: string;
  status: string;
  encounters: {
    diagnoses: {
      description: string;
      code?: string | null;
      primary: boolean;
    }[];
  }[];
  orders: {
    type: string;
    displayName: string;
    prescription?: {
      genericName?: string | null;
      strength?: string | null;
      dose: string;
      frequency: string;
      duration?: string | null;
      dispenseStatus: string;
    } | null;
    laboratory?: {
      result?: {
        status: string;
        verifiedAt?: string | null;
        items: {
          analyte: string;
          value: string;
          unit?: string | null;
          flag?: string | null;
        }[];
      } | null;
    } | null;
    imaging?: { result?: { status: string; verifiedAt?: string | null; conclusion: string } | null } | null;
  }[];
};
type PatientProblem = {
  id: string;
  description: string;
  codeSystem: string;
  code?: string | null;
  clinicalStatus: string;
  onsetDate?: string | null;
  updatedAt: string;
  recordedBy: { displayName: string };
};
type TimelineEvent = { id: string; type: string; occurredAt: string; title: string; detail: string };
type ComplaintDurationUnit = "HOURS" | "DAYS" | "WEEKS" | "MONTHS" | "YEARS";
type ComplaintDraft = {
  key: string;
  complaint: string;
  durationValue: string;
  durationUnit: ComplaintDurationUnit | "";
};
const complaintDurationOptions: {
  value: ComplaintDurationUnit;
  label: string;
}[] = [
  { value: "HOURS", label: "Hours" },
  { value: "DAYS", label: "Days" },
  { value: "WEEKS", label: "Weeks" },
  { value: "MONTHS", label: "Months" },
  { value: "YEARS", label: "Years" },
];
function parseRecord(value?: string | null): Record<string, string> {
  try {
    return value ? JSON.parse(value) : {};
  } catch {
    return {};
  }
}
function parseSavedComplaints(
  subjective: Record<string, string>,
): ComplaintDraft[] {
  const raw = (subjective as Record<string, unknown>).complaints;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.slice(0, 8).map((value, index) => {
      const item = value as Record<string, unknown>;
      const legacyDuration = String(item.legacyDuration || "");
      const legacyMatch = legacyDuration.match(
        /^([0-9]+(?:\.[0-9]+)?)\s+(hours?|days?|weeks?|months?|years?)$/i,
      );
      const savedUnit = String(item.durationUnit || "").toUpperCase();
      const durationUnit = complaintDurationOptions.some(
        (option) => option.value === savedUnit,
      )
        ? (savedUnit as ComplaintDurationUnit)
        : legacyMatch
          ? (`${legacyMatch[2].replace(/s$/i, "")}S`.toUpperCase() as ComplaintDurationUnit)
          : "";
      return {
        key: `saved-${index}`,
        complaint: String(item.complaint || ""),
        durationValue: String(item.durationValue || legacyMatch?.[1] || ""),
        durationUnit,
      };
    });
  }
  const legacyDuration = subjective.symptomDuration || "";
  const legacyMatch = legacyDuration.match(
    /^([0-9]+(?:\.[0-9]+)?)\s+(hours?|days?|weeks?|months?|years?)$/i,
  );
  return [
    {
      key: "saved-0",
      complaint: subjective.chiefComplaint || "",
      durationValue: legacyMatch?.[1] || "",
      durationUnit: legacyMatch
        ? (`${legacyMatch[2].replace(/s$/i, "")}S`.toUpperCase() as ComplaintDurationUnit)
        : "",
    },
  ];
}
function parseFindings(value?: string) {
  return Object.fromEntries(
    (value || "")
      .split("\n")
      .map((line) => line.split(": "))
      .filter((parts) => parts.length > 1)
      .map(([label, ...rest]) => [label, rest.join(": ")]),
  );
}

async function post(url: string, body: unknown) {
  return jsonRequest<Record<string, any>>(
    url,
    { method: "POST", body: JSON.stringify(body) },
    "The consultation could not be saved",
  );
}

type FindingDefinition = {
  key: string;
  label: string;
  options: readonly string[];
};
const reviewSystems: FindingDefinition[] = [
  {
    key: "fever",
    label: "Fever",
    options: [
      "Not asked",
      "Denied",
      "Subjective fever",
      "Measured fever",
      "Fever with chills / rigors",
    ],
  },
  {
    key: "weight",
    label: "Weight change",
    options: [
      "Not asked",
      "No unintended change",
      "Unintended weight loss",
      "Unintended weight gain",
    ],
  },
  {
    key: "cough",
    label: "Cough",
    options: [
      "Not asked",
      "Denied",
      "Dry",
      "Productive",
      "Barking",
      "Paroxysmal / whooping",
    ],
  },
  {
    key: "sputum",
    label: "Sputum",
    options: [
      "Not asked",
      "None",
      "Mucoid",
      "Purulent",
      "Blood-streaked",
      "Frank haemoptysis",
    ],
  },
  {
    key: "dyspnoea",
    label: "Breathlessness",
    options: [
      "Not asked",
      "Denied",
      "On exertion",
      "At rest",
      "Orthopnoea",
      "Paroxysmal nocturnal dyspnoea",
    ],
  },
  {
    key: "wheeze",
    label: "Wheeze",
    options: ["Not asked", "Denied", "Intermittent", "Persistent", "Nocturnal"],
  },
  {
    key: "chest_pain",
    label: "Chest pain",
    options: [
      "Not asked",
      "Denied",
      "Central / exertional",
      "Pleuritic",
      "Positional",
      "Reproducible on palpation",
      "Other",
    ],
  },
  {
    key: "palpitations",
    label: "Palpitations",
    options: [
      "Not asked",
      "Denied",
      "Regular rapid",
      "Irregular",
      "With syncope / presyncope",
    ],
  },
  {
    key: "oedema_symptom",
    label: "Swelling",
    options: [
      "Not asked",
      "Denied",
      "Unilateral leg",
      "Bilateral legs",
      "Facial / periorbital",
      "Generalised",
    ],
  },
  {
    key: "vomiting",
    label: "Nausea / vomiting",
    options: [
      "Not asked",
      "Denied",
      "Nausea only",
      "Vomiting",
      "Bilious vomiting",
      "Haematemesis",
      "Vomits everything",
    ],
  },
  {
    key: "abdominal_pain",
    label: "Abdominal pain",
    options: [
      "Not asked",
      "Denied",
      "Epigastric",
      "Right upper quadrant",
      "Right lower quadrant",
      "Suprapubic",
      "Generalised",
      "Other site",
    ],
  },
  {
    key: "bowel",
    label: "Bowel symptoms",
    options: [
      "Not asked",
      "No change",
      "Diarrhoea",
      "Constipation",
      "Blood in stool",
      "Melaena",
    ],
  },
  {
    key: "urinary",
    label: "Urinary symptoms",
    options: [
      "Not asked",
      "Denied",
      "Dysuria",
      "Frequency / urgency",
      "Haematuria",
      "Reduced urine output",
      "Incontinence",
    ],
  },
  {
    key: "headache",
    label: "Headache",
    options: [
      "Not asked",
      "Denied",
      "Acute sudden onset",
      "Progressive",
      "Recurrent",
      "With visual symptoms",
      "With neck stiffness",
    ],
  },
  {
    key: "neurological",
    label: "Neurological symptoms",
    options: [
      "Not asked",
      "Denied",
      "Seizure",
      "Syncope",
      "Focal weakness",
      "Sensory change",
      "Speech disturbance",
      "Confusion",
    ],
  },
  {
    key: "joint",
    label: "Joint symptoms",
    options: [
      "Not asked",
      "Denied",
      "Pain only",
      "Swelling",
      "Morning stiffness",
      "Reduced function",
    ],
  },
  {
    key: "skin",
    label: "Skin symptoms",
    options: [
      "Not asked",
      "Denied",
      "Rash",
      "Pruritus",
      "Ulcer / wound",
      "Petechiae / purpura",
    ],
  },
  {
    key: "polyuria",
    label: "Diabetes symptoms",
    options: [
      "Not asked",
      "Denied",
      "Polyuria",
      "Polydipsia",
      "Polyphagia",
      "Hypoglycaemic symptoms",
      "Foot symptoms",
    ],
  },
  {
    key: "anc_bleeding",
    label: "Vaginal bleeding",
    options: [
      "Not asked",
      "Denied",
      "Spotting",
      "Light bleeding",
      "Heavy bleeding",
    ],
  },
  {
    key: "anc_fluid",
    label: "Fluid loss",
    options: [
      "Not asked",
      "Denied",
      "Suspected leakage of liquor",
      "Confirmed / continuous leakage",
    ],
  },
  {
    key: "anc_movement",
    label: "Fetal movement",
    options: [
      "Not applicable / not asked",
      "Normal for gestation",
      "Reduced",
      "Absent",
    ],
  },
  {
    key: "anc_preeclampsia",
    label: "Pre-eclampsia warning symptoms",
    options: [
      "Not asked",
      "Denied",
      "Severe headache",
      "Visual disturbance",
      "Epigastric / RUQ pain",
      "Sudden face / hand swelling",
    ],
  },
  {
    key: "child_feeding",
    label: "Feeding / drinking",
    options: [
      "Not asked",
      "Feeding normally",
      "Feeding less",
      "Not able to drink / breastfeed",
    ],
  },
  {
    key: "child_activity",
    label: "Child’s activity",
    options: [
      "Not asked",
      "Alert / usual activity",
      "Restless / irritable",
      "Lethargic",
      "Unconscious",
    ],
  },
];
const reviewKeysByClinic: Record<string, string[]> = {
  ANC: [
    "anc_bleeding",
    "anc_fluid",
    "anc_movement",
    "anc_preeclampsia",
    "fever",
    "urinary",
    "vomiting",
  ],
  HTN: [
    "headache",
    "chest_pain",
    "dyspnoea",
    "palpitations",
    "neurological",
    "oedema_symptom",
    "urinary",
  ],
  DM: [
    "polyuria",
    "weight",
    "neurological",
    "skin",
    "chest_pain",
    "dyspnoea",
    "urinary",
  ],
  Paediatrics: [
    "child_feeding",
    "child_activity",
    "fever",
    "cough",
    "dyspnoea",
    "wheeze",
    "vomiting",
    "bowel",
    "skin",
    "neurological",
  ],
  Emergency: [
    "fever",
    "dyspnoea",
    "chest_pain",
    "palpitations",
    "vomiting",
    "abdominal_pain",
    "headache",
    "neurological",
    "urinary",
  ],
  Outpatient: [
    "fever",
    "weight",
    "cough",
    "dyspnoea",
    "chest_pain",
    "vomiting",
    "abdominal_pain",
    "bowel",
    "urinary",
    "headache",
    "neurological",
    "joint",
    "skin",
  ],
};
function reviewFindingsForClinic(clinic: string) {
  const keys = reviewKeysByClinic[clinic] || reviewKeysByClinic.Outpatient;
  return reviewSystems.filter((item) => keys.includes(item.key));
}
const generalFindings: FindingDefinition[] = [
  {
    key: "appearance",
    label: "General appearance",
    options: [
      "Not assessed",
      "Well appearing",
      "Acutely ill appearing",
      "Chronically ill appearing",
      "Distressed",
      "Toxic appearing",
    ],
  },
  {
    key: "hydration",
    label: "Hydration",
    options: [
      "Not assessed",
      "Clinically hydrated",
      "Mild dehydration suspected",
      "Moderate dehydration suspected",
      "Severe dehydration suspected",
    ],
  },
  {
    key: "pallor",
    label: "Pallor",
    options: ["Not assessed", "Absent", "Mild", "Moderate", "Severe"],
  },
  {
    key: "pallor_site",
    label: "Pallor assessment site",
    options: [
      "Not recorded",
      "Conjunctival",
      "Palmar",
      "Nail bed",
      "Generalised",
    ],
  },
  {
    key: "jaundice",
    label: "Jaundice",
    options: [
      "Not assessed",
      "Absent",
      "Scleral icterus",
      "Generalised jaundice",
    ],
  },
  {
    key: "cyanosis",
    label: "Cyanosis",
    options: [
      "Not assessed",
      "Absent",
      "Central",
      "Peripheral",
      "Central and peripheral",
    ],
  },
  {
    key: "oedema",
    label: "Pitting oedema grade",
    options: ["Not assessed", "Absent", "1+", "2+", "3+", "4+", "Non-pitting"],
  },
  {
    key: "oedema_distribution",
    label: "Oedema distribution",
    options: [
      "Not applicable",
      "Unilateral lower limb",
      "Bilateral ankles",
      "Bilateral to knees",
      "Sacral",
      "Periorbital",
      "Generalised",
    ],
  },
  {
    key: "lymph_nodes",
    label: "Lymph nodes",
    options: [
      "Not examined",
      "No palpable lymphadenopathy",
      "Localised lymphadenopathy",
      "Generalised lymphadenopathy",
    ],
  },
];
const examinationGroups: { title: string; findings: FindingDefinition[] }[] = [
  {
    title: "Respiratory",
    findings: [
      {
        key: "resp_effort",
        label: "Respiratory effort",
        options: [
          "Not examined",
          "Unlaboured",
          "Accessory muscle use",
          "Intercostal recession",
          "Subcostal recession",
          "Paradoxical breathing",
        ],
      },
      {
        key: "resp_expansion",
        label: "Chest expansion",
        options: [
          "Not examined",
          "Symmetrical",
          "Reduced bilaterally",
          "Reduced on right",
          "Reduced on left",
        ],
      },
      {
        key: "resp_percussion",
        label: "Percussion note",
        options: [
          "Not examined",
          "Resonant bilaterally",
          "Dull",
          "Stony dull",
          "Hyperresonant",
        ],
      },
      {
        key: "resp_breath_sounds",
        label: "Breath sounds",
        options: [
          "Not examined",
          "Vesicular bilaterally",
          "Reduced air entry",
          "Bronchial breathing",
          "Absent",
        ],
      },
      {
        key: "resp_added_sounds",
        label: "Added sounds",
        options: [
          "Not examined",
          "None",
          "Wheeze",
          "Crackles — early inspiratory",
          "Crackles — late inspiratory",
          "Crackles — pan-inspiratory",
          "Pleural rub",
          "Stridor",
        ],
      },
    ],
  },
  {
    title: "Cardiovascular",
    findings: [
      {
        key: "cvs_pulse_rhythm",
        label: "Pulse rhythm",
        options: [
          "Not examined",
          "Regular",
          "Regularly irregular",
          "Irregularly irregular",
        ],
      },
      {
        key: "cvs_pulse_volume",
        label: "Pulse volume",
        options: ["Not examined", "Normal volume", "Low volume", "Bounding"],
      },
      {
        key: "cvs_jvp",
        label: "JVP",
        options: ["Not examined", "Not elevated", "Elevated"],
      },
      {
        key: "cvs_heart_sounds",
        label: "Heart sounds",
        options: [
          "Not examined",
          "S1 and S2 present",
          "Additional heart sound",
          "Heart sounds diminished",
        ],
      },
      {
        key: "cvs_murmur",
        label: "Murmur",
        options: [
          "Not examined",
          "No murmur heard",
          "Systolic murmur",
          "Diastolic murmur",
          "Continuous murmur",
        ],
      },
      {
        key: "cvs_perfusion",
        label: "Peripheral perfusion",
        options: [
          "Not examined",
          "Warm; capillary refill ≤2 s",
          "Cool peripheries",
          "Capillary refill >2 s",
        ],
      },
    ],
  },
  {
    title: "Abdominal",
    findings: [
      {
        key: "abd_contour",
        label: "Contour",
        options: ["Not examined", "Flat", "Scaphoid", "Distended"],
      },
      {
        key: "abd_tenderness",
        label: "Tenderness",
        options: [
          "Not examined",
          "Non-tender",
          "Localised tenderness",
          "Generalised tenderness",
        ],
      },
      {
        key: "abd_guarding",
        label: "Guarding / rebound",
        options: [
          "Not examined",
          "Absent",
          "Voluntary guarding",
          "Involuntary guarding",
          "Rebound tenderness",
          "Rigidity",
        ],
      },
      {
        key: "abd_masses",
        label: "Masses",
        options: ["Not examined", "No mass palpable", "Mass palpable"],
      },
      {
        key: "abd_organs",
        label: "Liver / spleen",
        options: [
          "Not examined",
          "Not palpably enlarged",
          "Hepatomegaly",
          "Splenomegaly",
          "Hepatosplenomegaly",
        ],
      },
      {
        key: "abd_bowel",
        label: "Bowel sounds",
        options: [
          "Not auscultated",
          "Present",
          "Hyperactive",
          "Reduced",
          "Absent",
        ],
      },
      {
        key: "abd_ascites",
        label: "Ascites",
        options: [
          "Not assessed",
          "No clinical ascites",
          "Shifting dullness present",
          "Fluid thrill present",
        ],
      },
    ],
  },
  {
    title: "Neurological",
    findings: [
      {
        key: "neuro_mental",
        label: "Mental status",
        options: [
          "Not examined",
          "Alert and oriented",
          "Confused",
          "Drowsy",
          "Obtunded",
          "Unresponsive",
        ],
      },
      {
        key: "neuro_cranial",
        label: "Cranial nerves",
        options: ["Not examined", "No gross deficit", "Deficit identified"],
      },
      {
        key: "neuro_tone",
        label: "Muscle tone",
        options: [
          "Not examined",
          "Normal",
          "Hypotonia",
          "Spasticity",
          "Rigidity",
          "Flaccidity",
        ],
      },
      {
        key: "neuro_power",
        label: "Lowest MRC muscle power",
        options: ["Not examined", "5/5", "4/5", "3/5", "2/5", "1/5", "0/5"],
      },
      {
        key: "neuro_reflexes",
        label: "Deep tendon reflexes",
        options: [
          "Not examined",
          "0 absent",
          "1+ reduced",
          "2+ average",
          "3+ brisk",
          "4+ clonus",
        ],
      },
      {
        key: "neuro_sensation",
        label: "Sensation",
        options: [
          "Not examined",
          "Intact to tested modalities",
          "Reduced",
          "Absent",
          "Asymmetrical",
        ],
      },
      {
        key: "neuro_gait",
        label: "Gait",
        options: [
          "Not examined",
          "Normal",
          "Antalgic",
          "Ataxic",
          "Hemiplegic",
          "Parkinsonian",
          "Unable to walk",
        ],
      },
    ],
  },
  {
    title: "Musculoskeletal",
    findings: [
      {
        key: "msk_joint",
        label: "Joint findings",
        options: [
          "Not examined",
          "No swelling or tenderness",
          "Tenderness",
          "Swelling",
          "Warmth",
          "Deformity",
        ],
      },
      {
        key: "msk_rom",
        label: "Range of movement",
        options: [
          "Not examined",
          "Full active and passive",
          "Reduced active",
          "Reduced passive",
          "Reduced active and passive",
        ],
      },
    ],
  },
  {
    title: "ENT and skin",
    findings: [
      {
        key: "ent_ears",
        label: "Ear examination",
        options: [
          "Not examined",
          "Canals and tympanic membranes unremarkable",
          "Canal finding",
          "Tympanic membrane finding",
          "Discharge",
        ],
      },
      {
        key: "ent_throat",
        label: "Oropharynx",
        options: [
          "Not examined",
          "No visible abnormality",
          "Erythema",
          "Tonsillar enlargement",
          "Exudate",
          "Oral lesion",
        ],
      },
      {
        key: "skin",
        label: "Skin",
        options: [
          "Not examined",
          "No visible lesion",
          "Rash",
          "Ulcer",
          "Wound",
          "Petechiae / purpura",
          "Other lesion",
        ],
      },
    ],
  },
];
const examinationSystems = examinationGroups.flatMap((group) => group.findings);
const examinationOrderByClinic: Record<string, string[]> = {
  ANC: ["Abdominal", "Cardiovascular"],
  HTN: ["Cardiovascular", "Neurological"],
  DM: ["Neurological", "ENT and skin", "Cardiovascular"],
  Paediatrics: ["Respiratory", "Abdominal", "Neurological", "ENT and skin"],
  Emergency: ["Respiratory", "Cardiovascular", "Neurological", "Abdominal"],
};
function examinationGroupsForClinic(clinic: string) {
  const order = examinationOrderByClinic[clinic] || [];
  return [...examinationGroups].sort((a, b) => {
    const ai = order.indexOf(a.title);
    const bi = order.indexOf(b.title);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });
}

function serializeFindings(
  form: FormData,
  prefix: string,
  systems: readonly FindingDefinition[],
  notesField: string,
) {
  const findings = systems.flatMap(({ key, label }) => {
    const value = String(form.get(`${prefix}_${key}`) || "").trim();
    return value && value !== "Not recorded" ? [`${label}: ${value}`] : [];
  });
  const notes = String(form.get(notesField) || "").trim();
  return [
    ...findings,
    ...(notes ? [`Additional findings: ${notes}`] : []),
  ].join("\n");
}

export default function ConsultationWorkstation({
  visits,
  onCompleted,
  onOpenServicePoints,
  initialVisitId,
  onInitialVisitOpened,
  onWorkspaceChange, onHome, onSignOut,
}: EncounterExitActions & {
  visits: ConsultationVisit[];
  onCompleted: (patientName: string) => void;
  onOpenServicePoints?: (visitId: string) => void;
  initialVisitId?: string | null;
  onInitialVisitOpened?: () => void;
  onWorkspaceChange?: (open: boolean) => void;
}) {
  const [active, setActive] = useState<ConsultationVisit | null>(null);
  useEffect(() => { onWorkspaceChange?.(!!active); return () => onWorkspaceChange?.(false); }, [active?.id, onWorkspaceChange]);
  useEffect(() => {
    if (!initialVisitId) return;
    const visit = visits.find((item) => item.id === initialVisitId);
    if (visit) {
      setActive(visit);
      onInitialVisitOpened?.();
    }
  }, [initialVisitId, visits, onInitialVisitOpened]);
  if (!active)
    return (
      <>
        <header>
          <div>
            <p className="eyebrow">Consultation room</p>
            <h1>Awaiting clinician</h1>
            <p>Select a triaged patient to open the private clinical record.</p>
          </div>
        </header>
        <section className="card">
          {visits.length === 0 ? (
            <div className="empty">
              <strong>No patients awaiting consultation</strong>
              <p>Patients appear here after completed triage.</p>
            </div>
          ) : (
            <div className="queue">
              {visits.map((visit) => (
                <button
                  className={`row ${visit.priority.toLowerCase()}`}
                  key={visit.id}
                  onClick={() => setActive(visit)}
                >
                  <span className="dot" />
                  <div>
                    <strong>{visit.patient.fullName}</strong>
                    <small>
                      {visit.patient.patientNumber} ·{" "}
                      {patientClinicalGroup(visit.patient).label} ·{" "}
                      {visit.clinic}
                    </small>
                  </div>
                  <b>{visit.priority}</b>
                  <time>{visit.visitNumber}</time>
                </button>
              ))}
            </div>
          )}
        </section>
      </>
    );
  return (
    <ConsultationForm onHome={onHome} onSignOut={onSignOut}
      key={active.id}
      visit={active}
      onBack={() => setActive(null)}
      onCompleted={(name) => { setActive(null); onCompleted(name); }}
      onOpenServicePoints={onOpenServicePoints}
    />
  );
}

export function ConsultationForm(props: EncounterExitActions & {
  visit: ConsultationVisit;
  onBack: () => void;
  onCompleted: (name: string) => void;
  onOpenServicePoints?: (visitId: string) => void;
}) {
  const [recovered, setRecovered] = useState<{ visit: ConsultationVisit; generation: number } | null>(null);
  const visit = recovered?.visit.id === props.visit.id ? recovered.visit : props.visit;
  return <ConsultationEditor {...props} visit={visit} key={`${visit.id}:${recovered?.generation || 0}`} onRecover={snapshot => setRecovered(current => ({ visit: { ...visit, ...snapshot }, generation: (current?.generation || 0) + 1 }))} />;
}

function ConsultationEditor({
  visit,
  onBack,
  onCompleted,
  onOpenServicePoints,
  onRecover, onHome, onSignOut,
}: EncounterExitActions & {
  visit: ConsultationVisit;
  onBack: () => void;
  onCompleted: (name: string) => void;
  onOpenServicePoints?: (visitId: string) => void;
  onRecover: (snapshot: Partial<ConsultationVisit>) => void;
}) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [catalogue, setCatalogue] = useState<CatalogItem[]>([]);
  const [diagnosisQuery, setDiagnosisQuery] = useState("");
  const [diagnosisCode, setDiagnosisCode] = useState("");
  const [diagnosisUri, setDiagnosisUri] = useState("");
  const [diagnosisLinearizationUri, setDiagnosisLinearizationUri] = useState("");
  const [diagnosisCodingVersion, setDiagnosisCodingVersion] = useState("");
  const [diagnosisSelectionToken, setDiagnosisSelectionToken] = useState("");
  const [diagnosisResults, setDiagnosisResults] = useState<
    (DiagnosisSearchResult & { selectionToken: string })[]
  >([]);
  const [diagnosisSearching, setDiagnosisSearching] = useState(false);
  const [diagnosisSourceWarning, setDiagnosisSourceWarning] = useState("");
  const [activeStep, setActiveStep] = useState<EncounterStep>("history");
  const activeSection = encounterSections.find(section => section.id === activeStep)!;
  const paneTitle = useRef<HTMLHeadingElement>(null);
  function openSection(step: EncounterStep) {
    flushSync(() => setActiveStep(step));
    paneTitle.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  const [investigationRevision, setInvestigationRevision] = useState(0);
  const draft =
    visit.encounters?.find((item) => item.status === "DRAFT") ||
    visit.encounters?.[0];
  const savedSubjective = parseRecord(draft?.subjective);
  const savedObjective = parseRecord(draft?.objective);
  const savedPlan = parseRecord(draft?.plan);
  const revision = useRef(consultationRevision(draft));
  const actionPending = useRef(false);
  const activeForm = useRef(true);
  useEffect(() => { activeForm.current = true; return () => { activeForm.current = false; }; }, []);
  const [savingAction, setSavingAction] = useState(false);
  const [signing, setSigning] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [complaints, setComplaints] = useState<ComplaintDraft[]>(() =>
    parseSavedComplaints(savedSubjective),
  );
  const [savedDiagnoses, setSavedDiagnoses] = useState(draft?.diagnoses || []);
  const [history, setHistory] = useState<HistoryVisit[]>([]);
  const [problems, setProblems] = useState<PatientProblem[]>([]);
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [problemDescription, setProblemDescription] = useState("");
  const [savingProblem, setSavingProblem] = useState(false);
  const changes = useUnsavedConsultation(problemDescription, savingAction || savingProblem);
  useEffect(() => {
    fetch("/api/catalog")
      .then((response) => response.json())
      .then((data) =>
        setCatalogue(
          (data.items || []).filter((item: CatalogItem) => item.active),
        ),
      )
      .catch(() => setError("The order catalogue could not be loaded"));
  }, []);
  useEffect(() => {
    jsonRequest<{ visits: HistoryVisit[]; problems: PatientProblem[]; timeline: TimelineEvent[] }>(
      `/api/patients/${visit.patient.id}/history?exclude=${visit.id}`,
      undefined,
      "Previous clinical history could not be loaded",
    )
      .then((result) => { setHistory(result.visits); setProblems(result.problems); setTimeline(result.timeline); })
      .catch((reason) => setError((reason as Error).message));
  }, [visit.id, visit.patient.id]);
  async function addProblem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingProblem) return;
    const submitted = problemDescription;
    setSavingProblem(true);
    try {
      const result = await jsonRequest<{ problem: PatientProblem }>(`/api/patients/${visit.patient.id}/problems`, {
        method: "POST",
        body: JSON.stringify({ description: problemDescription }),
      });
      if (!activeForm.current) return;
      setProblems((current) => [result.problem, ...current]);
      setProblemDescription(current => current === submitted ? "" : current);
      setNotice("The problem was added to the longitudinal record.");
    } catch (reason) { if (activeForm.current) setError((reason as Error).message); }
    finally { if (activeForm.current) setSavingProblem(false); }
  }
  async function resolveProblem(problem: PatientProblem) {
    const reason = window.prompt("Reason for resolving this problem");
    if (!reason) return;
    try {
      const result = await jsonRequest<{ problem: PatientProblem }>(`/api/patients/${visit.patient.id}/problems/${problem.id}`, {
        method: "PATCH",
        body: JSON.stringify({ clinicalStatus: "RESOLVED", reason }),
      });
      setProblems((current) => current.map((item) => item.id === problem.id ? result.problem : item));
      setNotice("The problem was marked resolved.");
    } catch (reasonValue) { setError((reasonValue as Error).message); }
  }
  useEffect(() => {
    if (diagnosisQuery.trim().length < 2 || diagnosisCode)
      return setDiagnosisResults([]);
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setDiagnosisSearching(true);
      try {
        const response = await fetch(
          `/api/diagnoses/search?q=${encodeURIComponent(diagnosisQuery)}`,
          { signal: controller.signal },
        );
        const data = await response.json();
        if (response.ok) {
          setDiagnosisResults(data.results || []);
          setDiagnosisSourceWarning(
            data.configurationRequired
              ? "WHO ICD-11 live search needs API credentials. Only diagnoses previously used at this facility are currently shown."
              : data.upstreamUnavailable
                ? "WHO ICD-11 search is temporarily unavailable. Results are limited to diagnoses previously used at this facility."
              : "",
          );
        } else {
          setDiagnosisResults([]);
          setDiagnosisSourceWarning(data.reason || data.error || "Diagnosis search could not be completed.");
        }
      } catch (reason) {
        if ((reason as Error).name !== "AbortError")
          setDiagnosisSourceWarning("Diagnosis search could not be completed. Check the connection and try again.");
      } finally {
        setDiagnosisSearching(false);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [diagnosisQuery, diagnosisCode]);
  const focusedReview = reviewFindingsForClinic(visit.clinic);
  const focusedExaminations = examinationGroupsForClinic(visit.clinic);
  const observation = (code: string) => {
    const item = visit.triage?.observations.find(
      (value) => value.code === code,
    );
    return (
      item?.valueText ||
      (item?.valueDecimal
        ? `${Number(item.valueDecimal)}${item.unit ? ` ${item.unit}` : ""}`
      : "—")
    );
  };
  const primaryPhone =
    visit.patient.contacts?.find((contact) => contact.primary)?.value ||
    visit.patient.contacts?.[0]?.value ||
    "Not recorded";
  const latestClaim = visit.invoice?.claims?.[0];
  const shaNumber = visit.patient.identifiers?.find(
    (identifier) => identifier.type === "SHA",
  )?.value;
  const coverage = latestClaim
    ? `${latestClaim.payer.replaceAll("_", " ")} · ${latestClaim.status}`
    : shaNumber
      ? `SHA · ${shaNumber}`
      : "Not recorded";
  const recentDiagnoses = [
    ...new Set(
      history.flatMap((previous) =>
        previous.encounters.flatMap((encounter) =>
          encounter.diagnoses.map((diagnosis) => diagnosis.description),
        ),
      ),
    ),
  ];
  function updateComplaint(
    index: number,
    patch: Partial<Omit<ComplaintDraft, "key">>,
  ) {
    setComplaints((current) =>
      current.map((complaint, itemIndex) =>
        itemIndex === index ? { ...complaint, ...patch } : complaint,
      ),
    );
  }
  async function run(action: string, data: unknown, message: string) {
    if (actionPending.current) return false;
    actionPending.current = true;
    setSavingAction(true);
    setError("");
    setNotice("");
    try {
      const result = await post(`/api/visits/${visit.id}/consultation`, {
        action,
        data,
        expectedRevision: revision.current,
      });
      if (!activeForm.current) return false;
      if (typeof result.draftRevision === "string") revision.current = result.draftRevision;
      if (action === "SUBMIT_INVESTIGATIONS") setInvestigationRevision(value => value + 1);
      setNotice(
        result.warnings?.length
          ? `${message} ${result.warnings.join(" ")}`
          : message,
      );
      return result;
    } catch (e) {
      if (!activeForm.current) return false;
      setError((e as Error).message);
      if (["SAVE_NOTES", "SAVE_DIAGNOSIS", "SIGN"].includes(action)) setShowRecovery(true);
      if (action === "SAVE_PRESCRIPTION") return { failed: true, status: (e as Error & { status?: number }).status || 0 };
      return false;
    } finally {
      actionPending.current = false;
      if (activeForm.current) setSavingAction(false);
    }
  }
  function notes(f: FormData) {
    const structuredComplaints = complaints.map((item) => ({
      complaint: item.complaint.trim(),
      ...(item.durationValue
        ? { durationValue: Number(item.durationValue) }
        : {}),
      ...(item.durationUnit ? { durationUnit: item.durationUnit } : {}),
    }));
    const firstComplaint = structuredComplaints[0];
    return {
      chiefComplaint: firstComplaint?.complaint || "",
      complaints: structuredComplaints,
      historyPresentingIllness: f.get("historyPresentingIllness"),
      symptomDuration:
        firstComplaint?.durationValue && firstComplaint.durationUnit
          ? `${firstComplaint.durationValue} ${firstComplaint.durationUnit.toLowerCase()}`
          : undefined,
      reviewOfSystems: serializeFindings(
        f,
        "ros",
        focusedReview,
        "reviewNotes",
      ),
      pastMedicalHistory: f.get("pastMedicalHistory") || undefined,
      currentMedicines: f.get("currentMedicines") || undefined,
      familySocialHistory: f.get("familySocialHistory") || undefined,
      generalExamination: serializeFindings(
        f,
        "general",
        generalFindings,
        "generalExamNotes",
      ),
      systemicExamination: serializeFindings(
        f,
        "exam",
        examinationSystems,
        "systemExamNotes",
      ),
      plan: f.get("plan"),
      confidentialNote: f.get("confidentialNote") || undefined,
      followUpDate: f.get("followUpDate") || undefined,
      disposition: f.get("disposition"),
      dispositionDetails: f.get("dispositionDetails") || undefined,
    };
  }
  async function act(
    event: React.MouseEvent<HTMLButtonElement>,
    action:
      | "SAVE_NOTES"
      | "SAVE_DIAGNOSIS"
      | "SUBMIT_INVESTIGATIONS"
      | "SAVE_PRESCRIPTION"
      | "SIGN",
  ) {
    const form = event.currentTarget.form!;
    const f = new FormData(form);
    const submitted = changes.snapshot();
    if (action === "SAVE_NOTES") {
      const incomplete = complaints.findIndex(item => Boolean(item.durationValue) !== Boolean(item.durationUnit));
      if (incomplete >= 0) {
        openSection("history");
        const field = complaints[incomplete].durationValue ? "unit" : "value";
        setError(field === "unit" ? "Select a unit for the complaint duration." : "Enter the complaint duration.");
        requestAnimationFrame(() => form.querySelector<HTMLElement>(`[data-duration-field="${field}-${incomplete}"]`)?.focus());
        return false;
      }
      const result = await run(action, notes(f), "Clinical notes saved as a draft.");
      if (result) changes.markSaved("notes", submitted);
      return result;
    }
    if (action === "SAVE_DIAGNOSIS") {
      const result = await run(
        action,
        {
          code: f.get("primaryIcd11"),
          title: f.get("primaryDiagnosis"),
          selectionToken: f.get("diagnosisSelectionToken"),
          foundationUri: f.get("foundationUri") || undefined,
          linearizationUri: f.get("linearizationUri") || undefined,
          codingVersion: f.get("codingVersion") || undefined,
          type: f.get("diagnosisType"),
          primary: f.get("diagnosisRole") === "PRIMARY",
        },
        "Primary ICD-11 diagnosis recorded.",
      );
      if (result && result.diagnosis) {
        setSavedDiagnoses((current) => [
          ...current.map((item) =>
            result.diagnosis.primary ? { ...item, primary: false } : item,
          ),
          result.diagnosis,
        ]);
        changes.markSaved("diagnosis", submitted);
        if (changes.snapshot().diagnosis === submitted.diagnosis) {
          changes.resetAfterRender("diagnosis");
          setDiagnosisQuery("");
          setDiagnosisCode("");
          setDiagnosisUri("");
          setDiagnosisLinearizationUri("");
          setDiagnosisCodingVersion("");
          setDiagnosisSelectionToken("");
        }
      }
      return result;
    }
    if (action === "SUBMIT_INVESTIGATIONS") {
      const result = await run(
        action,
        {
          labs: f.getAll("labs"),
          imaging: f.getAll("imaging"),
          priority: f.get("investigationPriority"),
          indication: f.get("investigationIndication"),
        },
        "Investigation requests submitted and billing updated.",
      );
      if (result) changes.markSaved("investigations", submitted);
      return result;
    }
    if (savingProblem || changes.changed().some(group => !["notes", "completion"].includes(group))) {
      setError("Save or clear the unfinished diagnosis, investigation, prescription or active problem before signing. Saving clinical notes does not submit these sections.");
      return false;
    }
    if (!await run("SAVE_NOTES", notes(f), "Clinical notes saved. Signing is not yet confirmed.")) return false;
    changes.markSaved("notes", submitted);
    if (changes.changed().some(group => group !== "completion") || changes.snapshot().completion !== submitted.completion) {
      setError("The form changed while notes were saving. Review the latest entries before signing again.");
      return false;
    }
    setSigning(true);
    const signed = await run(
        action,
        { disposition: f.get("disposition"), dispositionDetails: f.get("dispositionDetails") || undefined, cancelPendingOrders: f.get("cancelPendingOrders") === "on" },
        "Consultation signed.",
      );
    if (activeForm.current) setSigning(false);
    if (signed) onCompleted(visit.patient.fullName);
  }
  return (
    <div className="encounterLayout">
      <EncounterNavigation active={activeStep} onSelect={openSection}
        onBack={() => { if (confirmWorkspaceNavigation()) onBack(); }} onHome={onHome} onSignOut={onSignOut} />
      <div className="encounterContent">
        <div className="encounterIdentity">
          <span>{visit.clinic}</span>
          <strong>{visit.patient.fullName}</strong>
          <span>{visit.visitNumber}</span>
          <a href="#encounter-patient-overview">Patient overview</a>
        </div>
        <form
          ref={changes.form}
          onChange={event => {
            changes.refresh();
            if (notice && (event.target as HTMLElement).closest('[data-unsaved-group="prescription"]')) setNotice("");
          }}
          inert={signing}
          className="consultForm"
          onSubmit={(event) => event.preventDefault()}
        >
          <div className="encounterPaneHeading">
            <div><p className="encounterStepOf">Step {neighbourSections(activeStep).number} of {neighbourSections(activeStep).total}</p><h1 ref={paneTitle} tabIndex={-1}>{activeSection.label}</h1></div>
            {activeStep !== "examination" && (["history", "background", "disposition"].includes(activeStep) || changes.hasUnsavedNotes) &&
              <button type="button" className="primary" disabled={savingAction || signing} onClick={event => void act(event, "SAVE_NOTES")}>Save notes</button>}
          </div>
          <AllergyPanel key={visit.patient.id} patientId={visit.patient.id} canManage />
          {error && <div className="alert" role="alert">{error}</div>}
          {notice && <div className="alert success" role="status">{notice}</div>}
          {changes.description && <p className="encounterDraftNotice noPrint" role="status" aria-label="Unsaved consultation changes">Unsaved: {changes.description}.</p>}
          {savingAction && <p role="status">Saving consultation. Wait for confirmation before another action.</p>}
          {showRecovery && <ConsultationRecovery visitId={visit.id} onLoad={snapshot => {
            if (actionPending.current || savingProblem) { setError("Wait for the current request to finish before replacing this form."); return; }
            onRecover(snapshot);
          }} />}

          <ClinicalSection step="triage" active={activeStep} group="notes">
            <div className="encounterTriage span2">
              <dl className="encounterFacts">
                <div><dt>Triage category</dt><dd>{visit.triage?.triageCategory || "Not recorded"}</dd></div>
                <div><dt>Triage complaint</dt><dd>{visit.triage?.chiefComplaint || "Not recorded"}</dd></div>
                {visit.triage?.notes && <div><dt>Triage notes</dt><dd>{visit.triage.notes}</dd></div>}
              </dl>
              {activeStep === "triage" && <VisitVitalsPanel visitId={visit.id} />}
            </div>
          </ClinicalSection>
          <ClinicalSection step="history" active={activeStep} group="notes">
            <div className="span2 complaintList">
              <div className="complaintListHeader">
                <div>
                  <h3>Presenting complaints</h3>
                  <p>Record each problem separately with its duration.</p>
                </div>
                <button
                  type="button"
                  className="secondary"
                  disabled={complaints.length >= 8}
                  onClick={() =>
                    setComplaints((current) => [
                      ...current,
                      {
                        key: `added-${crypto.randomUUID()}`,
                        complaint: "",
                        durationValue: "",
                        durationUnit: "",
                      },
                    ])
                  }
                >
                  + Add complaint
                </button>
              </div>
              {complaints.map((item, index) => (
                <article className="complaintRow" key={item.key}>
                  <span className="complaintNumber" aria-hidden="true">
                    {index + 1}
                  </span>
                  <label className="complaintDescription">
                    Complaint {index + 1} *
                    <input
                      required
                      minLength={2}
                      maxLength={500}
                      value={item.complaint}
                      onChange={(event) =>
                        updateComplaint(index, {
                          complaint: event.target.value,
                        })
                      }
                      placeholder="Patient’s main symptom or concern"
                    />
                  </label>
                  <label>
                    Duration
                    <input
                      type="number"
                      min="0.1"
                      max="10000"
                      step="0.1"
                      data-duration-field={`value-${index}`}
                      value={item.durationValue}
                      onChange={(event) =>
                        updateComplaint(index, {
                          durationValue: event.target.value,
                        })
                      }
                      placeholder="Value"
                    />
                  </label>
                  <label>
                    Unit
                    <select
                      data-duration-field={`unit-${index}`}
                      value={item.durationUnit}
                      required={Boolean(item.durationValue)}
                      onChange={(event) =>
                        updateComplaint(index, {
                          durationUnit: event.target
                            .value as ComplaintDurationUnit,
                        })
                      }
                    >
                      <option value="">Select unit</option>
                      {complaintDurationOptions.map((option) => (
                        <option value={option.value} key={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="secondary removeComplaint"
                    disabled={complaints.length === 1}
                    onClick={() =>
                      setComplaints((current) =>
                        current.filter((_, itemIndex) => itemIndex !== index),
                      )
                    }
                    aria-label={`Remove complaint ${index + 1}`}
                  >
                    Remove
                  </button>
                </article>
              ))}
            </div>
            <label className="span2">
              History of presenting illness *
              <textarea
                name="historyPresentingIllness"
                required
                minLength={2}
                rows={5}
                defaultValue={savedSubjective.historyPresentingIllness || ""}
              />
            </label>
            <details className="span2 findingsBlock progressiveDetails">
              <summary>
                <span>
                  <strong>Focused review of systems</strong>
                  <small>
                    {focusedReview.length} prompts selected for {visit.clinic};
                    open when clinically relevant
                  </small>
                </span>
              </summary>
              <FindingsGrid
                prefix="ros"
                findings={focusedReview}
                values={parseFindings(savedSubjective.reviewOfSystems)}
              />
              <label>
                Relevant review notes
                <textarea
                  name="reviewNotes"
                  rows={3}
                  defaultValue={
                    parseFindings(savedSubjective.reviewOfSystems)[
                      "Additional findings"
                    ] || ""
                  }
                />
              </label>
            </details>
          </ClinicalSection>
          <ClinicalSection step="background" active={activeStep} group="notes">
            <label>
              Past medical and surgical history
              <textarea
                name="pastMedicalHistory"
                rows={3}
                defaultValue={savedSubjective.pastMedicalHistory || ""}
              />
            </label>
            <label>
              Current medicines
              <textarea
                name="currentMedicines"
                rows={3}
                defaultValue={savedSubjective.currentMedicines || ""}
              />
            </label>
            <label className="span2">
              Family and social history
              <textarea
                name="familySocialHistory"
                rows={3}
                defaultValue={savedSubjective.familySocialHistory || ""}
              />
            </label>
          </ClinicalSection>
          <ClinicalSection step="examination" active={activeStep} group="notes">
            <details className="span2 findingsBlock progressiveDetails" open>
              <summary>
                <span>
                  <strong>General examination</strong>
                  <small>Core examination findings</small>
                </span>
              </summary>
              <FindingsGrid
                prefix="general"
                findings={generalFindings}
                values={parseFindings(savedObjective.generalExamination)}
              />
              <label>
                General examination notes
                <textarea
                  name="generalExamNotes"
                  rows={3}
                  defaultValue={
                    parseFindings(savedObjective.generalExamination)[
                      "Additional findings"
                    ] || ""
                  }
                />
              </label>
            </details>
            <div className="span2 findingsBlock">
              <h3>System examination</h3>
              <p>
                Use the examination-specific vocabulary below and localize
                significant findings in the notes.
              </p>
              {focusedExaminations.map((group, index) => (
                <details
                  className="examGroup"
                  key={group.title}
                  open={index === 0}
                >
                  <summary>
                    {group.title}
                    <span>Open focused examination</span>
                  </summary>
                  <FindingsGrid
                    prefix="exam"
                    findings={group.findings}
                    values={parseFindings(savedObjective.systemicExamination)}
                  />
                </details>
              ))}
              <label>
                Abnormal findings / additional examination notes
                <textarea
                  name="systemExamNotes"
                  rows={4}
                  defaultValue={
                    parseFindings(savedObjective.systemicExamination)[
                      "Additional findings"
                    ] || ""
                  }
                />
              </label>
            </div>
          </ClinicalSection>
          <div className={`stepAction ${activeStep === "examination" ? "" : "stepHidden"}`}>
            <div>
              <strong>Clinical note draft</strong>
              <span>
                Save your history and examination without signing the encounter.
              </span>
            </div>
            <button
              type="button"
              className="secondary"
              disabled={savingAction}
              onClick={async (event) => {
                if (await act(event, "SAVE_NOTES")) openSection("investigations");
              }}
            >
              Save clinical notes
            </button>
          </div>
          <ClinicalSection step="investigations" active={activeStep} group="investigations">
            {activeStep === "investigations" && <InvestigationReviewPanel key={`${visit.id}-${investigationRevision}`} visitId={visit.id} />}
            <label>
              Priority *
              <select name="investigationPriority" defaultValue={visit.priority}>
                <option value="ROUTINE">Routine</option>
                <option value="PRIORITY">Priority</option>
                <option value="URGENT">Urgent</option>
                <option value="EMERGENCY">Emergency</option>
              </select>
            </label>
            <label>
              Clinical indication *
              <input
                name="investigationIndication"
                required
                defaultValue={
                  draft?.diagnoses?.find((item) => item.primary)?.description || ""
                }
                placeholder="Why the investigation is needed"
              />
            </label>
            <SearchableMultiPicker
              name="labs"
              label="Laboratory tests"
              options={catalogue
                .filter((item) => item.category === "LABORATORY_TEST")
                .map((item) => ({
                  value: item.code,
                  label: item.name,
                  detail: `KES ${Number(item.unitPrice).toLocaleString()}`,
                }))}
            />
            <SearchableMultiPicker
              name="imaging"
              label="Imaging requests"
              options={catalogue
                .filter((item) => item.category === "PROCEDURE" && !!item.modality && item.modality !== "PROCEDURE" && !item.code.startsWith("CONSULT-"))
                .map((item) => ({
                  value: item.code,
                  label: item.name,
                  detail: `KES ${Number(item.unitPrice).toLocaleString()}`,
                }))}
            />
            <div className="span2 submitBar">
              <span>
                Submission creates service requests and adds their charges to the
                invoice.
              </span>
              <button
                type="button"
                className="primary"
                onClick={(event) => act(event, "SUBMIT_INVESTIGATIONS")}
              >
                Submit investigation requests
              </button>
            </div>
          </ClinicalSection>
          <ClinicalSection step="prescription" active={activeStep} group="prescription">
            <PrescriptionComposer visitId={visit.id} patientId={visit.patient.id} catalogue={catalogue} orders={visit.orders || []} indication={savedDiagnoses.find(item => item.primary)?.description || ""} busy={savingAction || signing} onSave={data => run("SAVE_PRESCRIPTION", data, "Prescription list saved. Sent medicines are available to pharmacy; billing follows confirmed supply.")} onSaved={() => changes.resetAfterRender("prescription")} summary={{
              patientName: visit.patient.fullName, patientNumber: visit.patient.patientNumber,
              ageSex: patientClinicalGroup(visit.patient).label,
              cover: coverage,
              diagnosis: (() => { const primary = savedDiagnoses.find(item => item.primary); return primary ? `${primary.description}${primary.code ? ` (${primary.code})` : ""}` : undefined; })(),
              allergies: (visit.patient.allergies || []).map(item => item.substance),
            }} />
          </ClinicalSection>
          <ClinicalSection step="procedures" active={activeStep} group="procedures">
            <ClinicianConsultationCharge visitId={visit.id} clinicCode={visit.clinicCode} clinicName={visit.clinic} items={visit.invoice?.items} catalogue={catalogue} />
            <ProcedureDocumentation savedPlan={draft?.plan} catalogue={catalogue} onRecorded={async () => changes.resetAfterRender("procedures")} onSave={async data => { const result = await run("RECORD_PROCEDURE", data, "Procedure recorded."); return result && result.procedure ? { procedure: result.procedure } : false; }} />
          </ClinicalSection>
          <ClinicalSection step="diagnosis" active={activeStep} group="diagnosis">
            {savedDiagnoses.length > 0 && (
              <div className="span2 diagnosisList">
                <strong>Recorded diagnoses</strong>
                {savedDiagnoses.map((item, index) => (
                  <div key={item.id || `${item.code}-${index}`}>
                    <span>
                      {item.primary ? "PRIMARY" : item.type || "SECONDARY"}
                    </span>
                    <b>
                      {item.code} · {item.description}
                    </b>
                  </div>
                ))}
              </div>
            )}
            <div className="span2 diagnosisSearch">
              <label>
                Search diagnosis or ICD-11 code *
                <input
                  name="primaryDiagnosis"
                  value={diagnosisQuery}
                  onChange={(e) => {
                    setDiagnosisQuery(e.target.value);
                    setDiagnosisCode("");
                    setDiagnosisUri("");
                    setDiagnosisLinearizationUri("");
                    setDiagnosisCodingVersion("");
                    setDiagnosisSelectionToken("");
                  }}
                  required
                  minLength={2}
                  autoComplete="off"
                  placeholder="Type a condition, symptom or ICD-11 code"
                />
              </label>
              <small>Live searches send the diagnosis term to WHO. Use condition names or codes; leave out patient details.</small>
              {diagnosisSearching && <small>Searching diagnoses…</small>}
              {diagnosisResults.length > 0 && (
                <div className="diagnosisResults" role="listbox">
                  {diagnosisResults.map((result) => (
                    <button
                      type="button"
                      key={`${result.code}-${result.title}`}
                      onClick={() => {
                        setDiagnosisQuery(result.title);
                        setDiagnosisCode(result.code);
                        setDiagnosisUri(result.foundationUri || "");
                        setDiagnosisLinearizationUri(result.linearizationUri || "");
                        setDiagnosisCodingVersion(result.codingVersion || "");
                        setDiagnosisSelectionToken(result.selectionToken);
                        setDiagnosisResults([]);
                      }}
                    >
                      <strong>{result.title}</strong>
                      <span>
                        {result.code} · {result.source}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {!diagnosisSearching && diagnosisQuery.trim().length >= 2 && !diagnosisCode && diagnosisResults.length === 0 && (
                <small className="dangerText">No validated match is available. Try another term or ask the terminology administrator; free-text codes cannot be saved.</small>
              )}
            </div>
            <label>
              ICD-11 MMS code *
              <input
                name="primaryIcd11"
                required
                value={diagnosisCode}
                placeholder="Selected automatically"
                autoCapitalize="characters"
                readOnly
              />
            </label>
            <input type="hidden" name="foundationUri" value={diagnosisUri} />
            <input type="hidden" name="linearizationUri" value={diagnosisLinearizationUri} />
            <input type="hidden" name="codingVersion" value={diagnosisCodingVersion} />
            <input type="hidden" name="diagnosisSelectionToken" value={diagnosisSelectionToken} />
            <label>
              Diagnostic certainty
              <select name="diagnosisType">
                <option value="PROVISIONAL">Provisional</option>
                <option value="DIFFERENTIAL">Differential</option>
                <option value="FINAL">Confirmed / final</option>
              </select>
            </label>
            <label>
              Diagnosis role
              <select name="diagnosisRole">
                <option value="PRIMARY">Primary diagnosis</option>
                <option value="SECONDARY">Secondary / comorbidity</option>
              </select>
            </label>
            <div className="span2 privacyNotice">
              <strong>ICD-11 coding</strong>
              <span>
                Search by familiar clinical wording, then select the matching
                ICD-11 MMS diagnosis. Confirm the displayed title and code before
                saving{diagnosisCodingVersion ? ` (${diagnosisCodingVersion} release)` : ""}.
              </span>
              {diagnosisSourceWarning && (
                <span className="dangerText">{diagnosisSourceWarning}</span>
              )}
              <a
                href="https://icd.who.int/browse/2026-01/mms/en"
                target="_blank"
                rel="noreferrer"
              >
                Open the official WHO ICD-11 browser ↗
              </a>
            </div>
            <button
              type="button"
              className="secondary span2"
              disabled={!diagnosisSelectionToken}
              onClick={async (event) => {
                if (await act(event, "SAVE_DIAGNOSIS")) openSection("disposition");
              }}
            >
              Add ICD-11 diagnosis
            </button>
          </ClinicalSection>
          <ClinicalSection step="disposition" active={activeStep} group="notes">
            <label className="span2">
              Management plan *
              <textarea
                name="plan"
                minLength={2}
                rows={4}
                defaultValue={savedPlan.plan || ""}
              />
            </label>
            <label>
              Disposition *
              <select
                name="disposition"
                defaultValue={savedPlan.disposition || "OUTPATIENT"}
              >
                <option value="OUTPATIENT">Discharge home / outpatient follow-up</option>
                <option value="RECOVERED">Recovered — complete remaining services, then discharge</option>
                <option value="ADMIT">Admit</option>
                <option value="REFER">Refer</option>
                <option value="DECEASED">Deceased</option>
                <option value="AGAINST_MEDICAL_ADVICE">Discharged against medical advice</option>
                <option value="OTHER">Other documented outcome</option>
              </select>
            </label>
            <label>
              Follow-up date
              <input
                name="followUpDate"
                type="date"
                defaultValue={savedPlan.followUpDate || ""}
              />
            </label>
            <label className="span2">
              Disposition details
              <textarea name="dispositionDetails" rows={3} defaultValue={savedPlan.dispositionDetails || ""} placeholder="Required for deceased, against-medical-advice and other outcomes; record counselling, handover and next steps" />
            </label>
            <label className="span2"><span><input type="checkbox" name="cancelPendingOrders" /> For exceptional closure, cancel unstarted orders and document their disposition above. In-progress services must first be resolved; charges remain for billing review.</span></label>
            <label className="span2 confidential">
              Confidential clinician note
              <textarea
                name="confidentialNote"
                rows={3}
                defaultValue={savedPlan.confidentialNote || ""}
              />
              <small>
                Restricted clinical content; never shown in reception or public
                queues.
              </small>
            </label>
            {onOpenServicePoints && <div className="span2 clinicalBoundary"><strong>Referral or specialty record</strong><span>Save the clinical notes first, then open the connected service-point record. A referral must be sent before a REFER disposition can be signed.</span><button className="secondary" type="button" onClick={() => onOpenServicePoints(visit.id)}>Open service points</button></div>}
          </ClinicalSection>
          <div className={`signBar ${activeStep === "disposition" ? "" : "stepHidden"}`}>
            <div>
              <strong>Ready to sign?</strong>
              <span>
                Review the diagnosis, orders, prescription and disposition. A
                signed encounter cannot be silently overwritten.
              </span>
            </div>
            <button
              type="button"
              className="primary"
              onClick={(event) => act(event, "SIGN")}
            >
              Sign &amp; send to next service
            </button>
          </div>
          {(() => {
            const { previous, next } = neighbourSections(activeStep);
            return <nav className="encounterStepFooter noPrint" aria-label="Move between sections">
              {previous ? <button type="button" className="secondary" onClick={() => openSection(previous.id)}>← Previous section</button> : <span />}
              {next && <span className="encounterUpNext">Up next: <strong>{next.label}</strong></span>}
              {next && <button type="button" className="primary" onClick={() => openSection(next.id)}>Next section →</button>}
            </nav>;
          })()}
        </form>
      </div>
      <aside className="encounterOverview" aria-label="Patient overview" id="encounter-patient-overview" tabIndex={-1}>
        <h2>Patient overview</h2>
        <div className="encounterPatientCard"><strong>{visit.patient.fullName}</strong>
          <span>{patientClinicalGroup(visit.patient).label}</span><span>{visit.patient.patientNumber}</span>
        </div>
        <dl className="encounterFacts">
          <div><dt>Visit</dt><dd>{visit.visitNumber}</dd></div>
          <div><dt>Clinic</dt><dd>{visit.clinic}</dd></div>
          <div><dt>Triage category</dt><dd>{visit.triage?.triageCategory || "Not recorded"}</dd></div>
        </dl>
        <h3>Triage observations</h3>
        <dl className="encounterObservationGrid">
          {[["BP_SYS","Systolic BP"],["BP_DIA","Diastolic BP"],["PULSE","Pulse"],["SPO2","SpO₂"],["TEMP","Temperature"],["RESP","Respiratory rate"]].map(([code,label]) =>
            <div key={code}><dt>{label}</dt><dd>{observation(code)}</dd></div>)}
        </dl>
      {visit.triage?.estimatedDeliveryDate && <section className="clinicalBoundary">
        <strong>Pregnancy dating</strong>
        <span>LNMP {visit.triage.lastMenstrualPeriod?.slice(0, 10) || "not recorded"} · EDD {visit.triage.estimatedDeliveryDate.slice(0, 10)} · gestational age {visit.triage.gestationalAgeWeeks ?? 0} weeks {visit.triage.gestationalAgeDays ?? 0} days · source {visit.triage.pregnancyDatingMethod || "LNMP"}. Confirm with ultrasound when clinically indicated.</span>
      </section>}
        <details className="encounterMore"><summary>Patient details</summary>
          <dl className="encounterFacts">
            <div><dt>Phone</dt><dd>{primaryPhone}</dd></div><div><dt>Coverage</dt><dd>{coverage}</dd></div>
            <div><dt>Previous visit</dt><dd>{history[0] ? new Date(history[0].arrivedAt).toLocaleDateString("en-GB", { timeZone: "Africa/Nairobi" }) : "None found"}</dd></div>
            <div><dt>Recent diagnoses</dt><dd>{recentDiagnoses.slice(0, 2).join(" · ") || "None recorded"}</dd></div>
          </dl>
        </details>
      <PatientTrends visits={[visit, ...history]} />
      <details className="card historyPanel"><summary><strong>Problem list</strong><span>{problems.filter(p => p.clinicalStatus === "ACTIVE").length} active</span></summary>
        {problems.filter((problem) => problem.clinicalStatus === "ACTIVE").map((problem) => <article key={problem.id}>
          <h3>{problem.code ? `${problem.code} · ` : ""}{problem.description}</h3>
          <p>{problem.codeSystem} · recorded by {problem.recordedBy.displayName}</p>
          <button type="button" className="secondary" onClick={() => resolveProblem(problem)}>Mark resolved</button>
        </article>)}
        {!problems.some((problem) => problem.clinicalStatus === "ACTIVE") && <p>No active problems recorded.</p>}
        <form className="inlineForm" onSubmit={addProblem}>
          <label>New active problem<input disabled={signing} value={problemDescription} onChange={(event) => setProblemDescription(event.target.value)} minLength={2} maxLength={500} required placeholder="Condition or persistent clinical concern" /></label>
          <button className="secondary" disabled={savingProblem || signing}>Add problem</button>
        </form>
      </details>
      <RefillHistory key={visit.patient.id} patientId={visit.patient.id} variant="record" />
      <details className="card historyPanel">
        <summary><strong>Patient clinical timeline</strong><span>{timeline.length} longitudinal event(s)</span></summary>
        <div className="timelineList">{timeline.map(item => <article key={item.id}><time>{new Date(item.occurredAt).toLocaleString()}</time><h3>{item.title}</h3><p><strong>{item.type.replaceAll("_", " ")}</strong> · {item.detail}</p></article>)}{!timeline.length && <p>No earlier longitudinal events found.</p>}</div>
      </details>
      <details className="card historyPanel">
        <summary>
          <strong>Recent clinical history</strong>
          <span>
            {history.length
              ? `${history.length} previous visit${history.length === 1 ? "" : "s"}`
              : "No previous visits found"}
          </span>
        </summary>
        {history.map((previous) => (
          <article key={previous.id}>
            <h3>
              {new Date(previous.arrivedAt).toLocaleDateString()} ·{" "}
              {previous.clinic}
            </h3>
            <p>
              <strong>Diagnosis:</strong>{" "}
              {previous.encounters[0]?.diagnoses
                .map((item) => `${item.code || ""} ${item.description}`.trim())
                .join(" · ") || "No signed diagnosis"}
            </p>
            <p>
              <strong>Medicines:</strong>{" "}
              {previous.orders
                .filter((item) => item.prescription)
                .map(
                  (item) =>
                    `${item.prescription!.genericName || item.displayName}${item.prescription!.strength ? ` ${item.prescription!.strength}` : ""} — ${item.prescription!.dose}, ${item.prescription!.frequency}`,
                )
                .join(" · ") || "None recorded"}
            </p>
            <p>
              <strong>Results:</strong>{" "}
              {previous.orders.flatMap(item => [
                ...(isVerifiedResult(item.laboratory?.result) ? item.laboratory.result.items.map(value => `${value.analyte} ${value.value}${value.unit ? ` ${value.unit}` : ""}${value.flag ? ` (${value.flag})` : ""}`) : []),
                ...(isVerifiedResult(item.imaging?.result) ? [item.imaging.result.conclusion] : []),
              ]).join(" · ") || "No verified results"}
            </p>
          </article>
        ))}
      </details>
      </aside>
    </div>
  );
}

function FindingsGrid({
  prefix,
  findings,
  values = {},
}: {
  prefix: string;
  findings: readonly FindingDefinition[];
  values?: Record<string, string>;
}) {
  return (
    <div className="findingsGrid">
      {findings.map(({ key, label, options }) => (
        <label key={key}>
          {label}
          <select
            name={`${prefix}_${key}`}
            defaultValue={
              values[label] && options.includes(values[label])
                ? values[label]
                : options[0]
            }
          >
            {options.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

function ClinicalSection({ step, active, group, children }: {
  step: EncounterStep; active: EncounterStep; group: string; children: React.ReactNode;
}) {
  return <section id={`encounter-${step}`} data-unsaved-group={group} hidden={active !== step} className="clinicalSection">
    <div className="sectionGrid">{children}</div>
  </section>;
}
