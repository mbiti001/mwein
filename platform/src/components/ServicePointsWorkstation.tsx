"use client";
import { RecordFields, recordValue } from "./RecordFields";
import { AssessmentSnapshotFields } from "./AssessmentSnapshotFields";
import { AssessmentHistory } from "./AssessmentHistory";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  careServiceForClinic,
  careServiceProfile,
  careServiceProfiles,
  referralNextStatuses,
  type CareField,
  type CareServiceProfile,
} from "@/lib/care-service-points";
import { validateCareAssessment } from "@/lib/care-assessment-validation";
import { ApiRequestError, jsonRequest } from "@/lib/client-http";
import { AncEpisodeBanner } from "@/components/AncEpisodeBanner";
import { PncBanner } from "@/components/PncBanner";
import { ChildWelfarePanel } from "@/components/ChildWelfarePanel";
import type { PncContext } from "@/lib/pnc";
import type { AncEpisodeSummary } from "@/lib/anc-episodes";
import { applyLnmpDating, dateInTimeZone, gestationalAgeLabel, pregnancyDatingFromLnmp } from "@/lib/pregnancy-dating";
import { FacilityLetterhead } from "@/components/FacilityBrand";

type Patient = {
  id: string;
  patientNumber: string;
  fullName: string;
  sexAtBirth: string;
  dateOfBirth?: string | null;
  estimatedAgeYears?: number | null;
  allergies?: { substance: string; reaction?: string | null }[];
};

type Visit = {
  id: string;
  visitNumber: string;
  clinic: string;
  visitType?: string;
  priority: string;
  status: string;
  arrivedAt: string;
  patient: Patient;
  ancAdmissionEvidence?: {
    result: string;
    method: string;
    testedAt: string;
    evidenceReference: string;
    consentConfirmed: boolean;
    safeguardingReviewRequired: boolean;
    recordedAt: string;
  } | null;
  encounters?: { diagnoses: { description: string; code?: string | null; primary: boolean }[] }[];
  orders?: {
    id: string;
    type: string;
    status: string;
    displayName: string;
    laboratory?: {
      testCode: string;
      accessionNumber?: string | null;
      result?: { id: string; status: string; verifiedAt?: string | null } | null;
    } | null;
    imaging?: {
      modality: string;
      examinationCode: string;
      result?: { id: string; status: string; verifiedAt?: string | null } | null;
    } | null;
  }[];
};

type ReferralAttachmentOption = {
  order: NonNullable<Visit["orders"]>[number];
  sourceType: "LABORATORY_RESULT" | "IMAGING_RESULT";
  resultId: string;
};

type Metric = {
  waiting: number;
  beingSeen: number;
  completed: number;
  pendingInvestigations: number;
  followUps: number;
  referrals: number;
};

type ServiceRecord = {
  id: string;
  servicePoint: string;
  templateVersion: string;
  data: Record<string, string | boolean>;
  riskLevel?: string | null;
  followUpAt?: string | null;
  updatedAt: string;
  updatedBy?: { displayName: string } | null;
};

type NarrativeHistory = {
  items: { id: string; encounterId: string; text: string; reason: string; createdAt: string; author?: { displayName: string } | null }[];
  hasMore: boolean;
  limit: number;
};

type Relationship = {
  id: string;
  relationship: string;
  patient: { id: string; patientNumber: string; fullName: string };
  relatedPatient: { id: string; patientNumber: string; fullName: string };
};

export type Referral = {
  id: string;
  referralNumber: string;
  type: string;
  referrerName: string;
  referringFacility: string;
  referringDepartment?: string | null;
  reason: string;
  clinicalSummary: string;
  diagnosisSummary: string;
  urgency: string;
  attachments: {
    id: string;
    sourceType: "LABORATORY_RESULT" | "IMAGING_RESULT";
    resultId: string;
    href: string;
    metadataVersion: number;
    metadata: {
      displayName: string;
      orderId: string;
      resultStatus: string;
      verifiedAt?: string | null;
      testCode?: string;
      accessionNumber?: string | null;
      examinationCode?: string;
      modality?: string;
    };
    attachedAt: string;
    attachedBy: { displayName: string };
  }[];
  acknowledgements: {
    id: string;
    eventType: "ACCEPTED" | "ATTENDED" | "RETURNED";
    referralStatus: string;
    providerName: string;
    providerRole?: string | null;
    registrationNumber?: string | null;
    note?: string | null;
    acknowledgedAt: string;
    recordedAt: string;
    recordedBy: { displayName: string };
  }[];
  receivingFacility: string;
  receivingDepartment?: string | null;
  appointmentAt?: string | null;
  status: string;
  feedback?: string | null;
  createdAt: string;
  patient: Patient;
  visit: { id: string; visitNumber: string; clinic: string; arrivedAt: string };
  createdBy: { displayName: string };
  updatedBy: { displayName: string };
};

async function api<T>(url: string, options?: RequestInit) {
  return jsonRequest<T>(url, options);
}

function emptyMetric(): Metric {
  return { waiting: 0, beingSeen: 0, completed: 0, pendingInvestigations: 0, followUps: 0, referrals: 0 };
}

export default function ServicePointsWorkstation({
  visits,
  facilityTimeZone,
  initialVisitId,
  initialReferralNumber,
  onInitialVisitOpened,
  onOpenClinical,
  onUpdated,
}: {
  visits: Visit[];
  facilityTimeZone: string;
  initialVisitId?: string | null;
  initialReferralNumber?: string | null;
  onInitialVisitOpened?: () => void;
  onOpenClinical: (visitId: string) => void;
  onUpdated: () => Promise<void>;
}) {
  const initialVisit = visits.find((visit) => visit.id === initialVisitId);
  const initialProfile = initialVisit ? careServiceForClinic(initialVisit.clinic) : undefined;
  const [selectedCode, setSelectedCode] = useState(initialReferralNumber ? "REFERRAL" : initialVisit ? initialProfile?.code || "REFERRAL" : "ANC");
  const [activeVisit, setActiveVisit] = useState<Visit | null>(initialProfile ? initialVisit || null : null);
  const [referralVisitId, setReferralVisitId] = useState<string | null>(initialVisit && !initialProfile ? initialVisit.id : null);
  const [metrics, setMetrics] = useState<Record<string, Metric>>({});
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  async function loadMetrics() {
    const result = await api<{ metrics: Record<string, Metric> }>("/api/service-points");
    setMetrics(result.metrics);
  }

  useEffect(() => {
    void loadMetrics().catch((reason) => setError((reason as Error).message));
    const refresh = () => {
      if (document.visibilityState === "visible")
        void loadMetrics().catch((reason) => setError((reason as Error).message));
    };
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    if (!initialVisitId) return;
    const visit = visits.find((item) => item.id === initialVisitId);
    const profile = visit ? careServiceForClinic(visit.clinic) : undefined;
    if (visit) {
      if (profile) {
        setSelectedCode(profile.code);
        setActiveVisit(visit);
        setReferralVisitId(null);
      } else {
        setSelectedCode("REFERRAL");
        setActiveVisit(null);
        setReferralVisitId(visit.id);
      }
      onInitialVisitOpened?.();
    }
  }, [initialVisitId, onInitialVisitOpened, visits]);

  const selectedProfile = careServiceProfile(selectedCode)!;
  const clinicVisits = useMemo(() => visits.filter((visit) => careServiceForClinic(visit.clinic)?.code === selectedCode), [selectedCode, visits]);
  const matchingVisits = useMemo(() => {
    const term = query.trim().toLowerCase();
    return clinicVisits
      .filter((visit) => !term || `${visit.patient.fullName} ${visit.patient.patientNumber} ${visit.visitNumber}`.toLowerCase().includes(term))
      .slice(0, 8);
  }, [query, clinicVisits]);
  const selectedMetric = metrics[selectedCode] || emptyMetric();

  return (
    <>
      <header>
        <div>
          <p className="eyebrow">Clinic work queues</p>
          <h1>Specialty clinics</h1>
          <p>Choose a clinic to see its patients with an open visit.</p>
        </div>
      </header>
      {error && <div className="alert">{error}</div>}
      <section className="clinicTabs" aria-label="Clinical service points">
        {careServiceProfiles.map((profile) => {
          const count = profile.code === "REFERRAL" ? (metrics[profile.code] || emptyMetric()).waiting : visits.filter((visit) => careServiceForClinic(visit.clinic)?.code === profile.code).length;
          const active = selectedCode === profile.code;
          return (
            <button
              type="button"
              className={active ? "active" : ""}
              aria-pressed={active}
              onClick={() => { setSelectedCode(profile.code); setActiveVisit(null); setReferralVisitId(null); setQuery(""); setError(""); }}
              key={profile.code}
            >
              {profile.label}<span className="clinicTabCount" aria-hidden="true">{count}</span><span className="visuallyHidden">, {count} {profile.code === "REFERRAL" ? "waiting" : `open visit${count === 1 ? "" : "s"}`}</span>
            </button>
          );
        })}
      </section>

      {selectedProfile.code === "REFERRAL" ? (
        <ReferralWorkspace
          initialQuery={initialReferralNumber || ""}
          visits={visits}
          initialVisitId={referralVisitId}
          onInitialVisitOpened={() => setReferralVisitId(null)}
          onMetricsChanged={loadMetrics}
        />
      ) : activeVisit ? (
        <AssessmentWorkspace
          key={`${activeVisit.id}:${selectedProfile.code}`}
          visit={activeVisit}
          profile={selectedProfile}
          facilityTimeZone={facilityTimeZone}
          onBack={() => setActiveVisit(null)}
          onOpenClinical={() => onOpenClinical(activeVisit.id)}
          onSaved={async () => { await Promise.all([loadMetrics(), onUpdated()]); }}
        />
      ) : (
        <section className="card careQueue" aria-label={`${selectedProfile.label} open visits`}>
          <div className="careQueueHead">
            <h2>{selectedProfile.label} — {clinicVisits.length} open visit{clinicVisits.length === 1 ? "" : "s"}</h2>
            <label className="listSearch">Find patient in this queue<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, patient number or visit" /></label>
          </div>
          {matchingVisits.length ? <table className="careQueueTable">
            <thead><tr><th scope="col">Patient</th><th scope="col">Visit</th><th scope="col">Arrived</th><th scope="col">Priority</th><th scope="col"><span className="visuallyHidden">Action</span></th></tr></thead>
            <tbody>{matchingVisits.map((visit) => (
              <tr key={visit.id} className={visit.priority.toLowerCase()}>
                <td data-label="Patient"><strong>{visit.patient.fullName}</strong><small>{visit.patient.patientNumber}</small></td>
                <td data-label="Visit">{visit.visitNumber}<small>{visit.status.replaceAll("_", " ").toLowerCase()}</small></td>
                <td data-label="Arrived"><time dateTime={visit.arrivedAt}>{new Date(visit.arrivedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></td>
                <td data-label="Priority"><span className={`priorityPill ${visit.priority.toLowerCase()}`}>{visit.priority.charAt(0) + visit.priority.slice(1).toLowerCase()}</span></td>
                <td><button type="button" className="primary" aria-label={`Open ${visit.patient.fullName} (${visit.visitNumber})`} onClick={() => setActiveVisit(visit)}>Open</button></td>
              </tr>
            ))}</tbody>
          </table> : <div className="empty"><strong>No {query.trim() ? "matching " : ""}open {selectedProfile.label} visits</strong><p>Check the patient into {selectedProfile.clinic} at reception; they will appear here automatically.</p></div>}
          <p className="careQueueToday">Today: {selectedMetric.beingSeen} being seen · {selectedMetric.pendingInvestigations} test{selectedMetric.pendingInvestigations === 1 ? "" : "s"} pending · {selectedMetric.followUps} follow-up{selectedMetric.followUps === 1 ? "" : "s"}{matchingVisits.length < clinicVisits.length && !query.trim() ? " · Only the first eight are listed; search to find others." : ""}</p>
        </section>
      )}
    </>
  );
}

function AssessmentWorkspace({
  visit,
  profile,
  facilityTimeZone,
  onBack,
  onOpenClinical,
  onSaved,
}: {
  visit: Visit;
  profile: CareServiceProfile;
  facilityTimeZone: string;
  onBack: () => void;
  onOpenClinical: () => void;
  onSaved: () => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [riskLevel, setRiskLevel] = useState("ROUTINE");
  const [followUpAt, setFollowUpAt] = useState("");
  const [record, setRecord] = useState<ServiceRecord | null>(null);
  const [addenda, setAddenda] = useState<NarrativeHistory | null>(null);
  const [relationships, setRelationships] = useState<Relationship[]>([]);
  const [ancEpisode, setAncEpisode] = useState<AncEpisodeSummary | null>(null);
  const [pncContext, setPncContext] = useState<PncContext | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [readOnly, setReadOnly] = useState(true);
  const [encounterStatus, setEncounterStatus] = useState<string | null>(null);
  const [visitStatus, setVisitStatus] = useState(visit.status);
  const loadController = useRef<AbortController | null>(null);
  const draftLoaded = useRef(false);
  const revision = useRef<string | null | undefined>(undefined);
  const [latestRevision, setLatestRevision] = useState<string | null | undefined>(undefined);
  const [reviewRequired, setReviewRequired] = useState(false);
  const [reviewLoaded, setReviewLoaded] = useState(false);
  const facilityToday = dateInTimeZone(new Date(), facilityTimeZone);
  const ancDating = profile.code === "ANC" && typeof values.lmp === "string"
    ? pregnancyDatingFromLnmp(values.lmp, facilityToday)
    : null;
  const assessmentValidation = useMemo(() => validateCareAssessment(profile, values), [profile, values]);

  async function load(preserveDraft = false, reviewing = false) {
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setBusy(true);
    setLoaded(false);
    setAddenda(null);
    setError("");
    try {
      const response = await api<{ record: ServiceRecord | null; addenda?: NarrativeHistory; assessmentRevision: string | null; relationships: Relationship[]; encounterStatus: string | null; readOnly: boolean; visitStatus: string; ancEpisode?: AncEpisodeSummary | null; pncContext?: PncContext | null }>(`/api/service-points?visitId=${visit.id}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.assessmentRevision !== null && !/^[a-f0-9]{64}$/.test(response.assessmentRevision || "")) throw new Error("The assessment revision is unavailable. Reload before editing.");
      setLatestRevision(response.assessmentRevision);
      setRecord(response.record);
      if (response.ancEpisode !== undefined) setAncEpisode(response.ancEpisode);
      setAddenda(response.addenda || null);
      setEncounterStatus(response.encounterStatus);
      setReadOnly(response.readOnly !== false || ["SIGNED", "CORRECTED"].includes(response.encounterStatus || ""));
      setVisitStatus(response.visitStatus);
      // A new postnatal assessment starts with the recorded delivery date; the clinician can change it.
      const loadedValues = response.record?.data
        || (profile.code === "MCH_PNC" && response.pncContext ? { deliveryDate: response.pncContext.deliveryDate } : {});
      if (!preserveDraft || !draftLoaded.current) {
        revision.current = response.assessmentRevision;
        setValues(profile.code === "ANC" ? applyLnmpDating(loadedValues, facilityToday).data : loadedValues);
        setRiskLevel(response.record?.riskLevel || "ROUTINE");
        setFollowUpAt(response.record?.followUpAt?.slice(0, 10) || "");
        setSaved(Boolean(response.record));
      }
      if (preserveDraft && draftLoaded.current && revision.current !== response.assessmentRevision) { setReviewRequired(true); setSaved(false); }
      if (reviewing) setReviewLoaded(true);
      draftLoaded.current = true;
      setRelationships(response.relationships);
      setAncEpisode(response.ancEpisode ?? null);
      setPncContext(response.pncContext ?? null);
      setLoaded(true);
    } catch (reason) { if (!controller.signal.aborted) setError((reason as Error).message); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }

  useEffect(() => { void load(); return () => loadController.current?.abort(); }, []);

  function change(key: string, value: string | boolean) {
    setValues((current) => {
      const next = { ...current, [key]: value };
      if (profile.code !== "ANC" || key !== "lmp") return next;
      const calculated = applyLnmpDating(next, facilityToday);
      return calculated.dating ? calculated.data : {
        ...next,
        edd: "",
        gestationWeeks: "",
        gestationDays: "",
        datingMethod: "",
      };
    });
    setSaved(false);
    setNotice("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !loaded || readOnly || reviewRequired || revision.current === undefined) return;
    if (assessmentValidation.errors.length) {
      setError("Resolve the highlighted clinical data errors before saving.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await api<{ record: ServiceRecord; assessmentRevision: string; warnings?: string[]; ancEpisode?: AncEpisodeSummary | null; pncContext?: PncContext | null }>("/api/service-points", {
        method: "POST",
        body: JSON.stringify({
          action: "SAVE_ASSESSMENT",
          visitId: visit.id,
          servicePoint: profile.code,
          templateVersion: profile.templateVersion,
          expectedRevision: revision.current,
          data: values,
          riskLevel,
          followUpAt: followUpAt || undefined,
        }),
      });
      revision.current = response.assessmentRevision;
      setLatestRevision(response.assessmentRevision);
      setEncounterStatus("DRAFT");
      setRecord(response.record);
      if (response.ancEpisode !== undefined) setAncEpisode(response.ancEpisode);
      if (response.pncContext !== undefined) setPncContext(response.pncContext);
      setSaved(true);
      setNotice(`${profile.label} assessment saved in this patient's encounter.${response.warnings?.length ? " Clinical-range alerts remain visible for review." : ""}`);
      try { await onSaved(); }
      catch (reason) { setError(`The assessment was saved, but the worklist could not refresh. ${(reason as Error).message}`); }
    } catch (reason) {
      setError((reason as Error).message);
      if (reason instanceof ApiRequestError && [0, 409, 428, 500, 502, 503, 504].includes(reason.status)) {
        setReviewRequired(true); setReviewLoaded(false);
      }
    }
    finally { setBusy(false); }
  }

  return (
    <section className="assessmentWorkspace">
      <header className="servicePatientHeader">
        <div><p className="eyebrow">{profile.label} assessment</p><h1>{visit.patient.fullName}</h1><p>{visit.patient.patientNumber} · {visit.visitNumber} · {visit.clinic}</p></div>
        <div className="actions"><button className="secondary" type="button" onClick={onBack}>← Queue</button><button className="primary" type="button" onClick={onOpenClinical}>Diagnosis, orders &amp; sign →</button></div>
      </header>
      <section className="clinicalSummary serviceSafetyStrip">
        <div><small>Priority</small><strong>{visit.priority}</strong></div>
        <div><small>Visit state</small><strong>{visitStatus.replaceAll("_", " ")}</strong></div>
        <div><small>Allergies</small><strong className={visit.patient.allergies?.length ? "dangerText" : ""}>{visit.patient.allergies?.length ? visit.patient.allergies.map((item) => item.substance).join(", ") : "None recorded—verify"}</strong></div>
        <div><small>Template</small><strong>{profile.templateVersion}</strong></div>
      </section>
      {profile.code === "ANC" && visit.ancAdmissionEvidence && <section className={`clinicalBoundary ${visit.ancAdmissionEvidence.safeguardingReviewRequired ? "emergencyPanel" : ""}`}>
        <strong>Pregnancy confirmed</strong>
        <span>{visit.ancAdmissionEvidence.method.replaceAll("_", " ").toLowerCase()} · tested {new Date(visit.ancAdmissionEvidence.testedAt).toLocaleDateString()} · reference {visit.ancAdmissionEvidence.evidenceReference}.{visit.ancAdmissionEvidence.safeguardingReviewRequired ? " Provide a private, non-judgemental safeguarding assessment now; do not delay ANC." : " Continue WHO-aligned ANC assessment."}</span>
      </section>}
      {profile.code === "ANC" && loaded && <AncEpisodeBanner episode={ancEpisode} />}
      {profile.code === "MCH_PNC" && loaded && <PncBanner context={pncContext} record={readOnly ? undefined : {
        visitId: visit.id, today: facilityToday,
        onRecorded: (context) => {
          setPncContext(context);
          setValues(current => current.deliveryDate ? current : { ...current, deliveryDate: context.deliveryDate });
          setNotice(`Delivery recorded for ${visit.patient.fullName}. Her postnatal reviews will link to it.`);
        },
      }} />}
      {profile.code === "CWC" && loaded && <ChildWelfarePanel visitId={visit.id} patientId={visit.patient.id} readOnly={readOnly} />}
      {profile.code === "MCH_PNC" && loaded && !readOnly && <PatientLinkPanel visit={visit} relationships={relationships} onLinked={() => load(true)} />}
      <form className="serviceAssessment" onSubmit={submit}>
        {error && <div className="alert">{error}</div>}
        {!busy && !loaded && <div role="status">Assessment unavailable. Editing is disabled until the saved record loads. <button type="button" className="secondary" onClick={() => void load(true)}>Retry assessment load</button></div>}
        {loaded && readOnly && <p role="status">Read-only assessment: this visit is closed or its encounter is signed/corrected. Retained saved data is shown below.</p>}
        {notice && <div className="inlineSaveConfirmation" role="status">✓ {notice}</div>}
        {reviewRequired && <div className="clinicalBoundary assessmentRevisionReview" role="status">
          <strong>Review required before saving</strong><span>Your entries are retained. Load the latest saved snapshot below before replacing your entries and editing again.</span>
          <button className="secondary" type="button" disabled={busy} onClick={() => void load(true, true)}>Review latest saved assessment</button>
          {reviewLoaded && loaded && !readOnly && <button className="secondary" type="button" onClick={() => {
            if (!window.confirm("Replace your unsaved entries with the latest saved assessment?")) return;
            const current = record?.data || {};
            setValues(profile.code === "ANC" ? applyLnmpDating(current, facilityToday).data : current);
            setRiskLevel(record?.riskLevel || "ROUTINE"); setFollowUpAt(record?.followUpAt?.slice(0, 10) || "");
            revision.current = latestRevision; setSaved(Boolean(record)); setReviewRequired(false); setReviewLoaded(false); setError("");
          }}>Replace my entries with saved assessment</button>}
        </div>}
        <fieldset className="assessmentInputs" disabled={busy || !loaded || readOnly}>
        <legend>{profile.label} assessment entries</legend>
        {assessmentValidation.errors.length > 0 && <div className="alert clinicalEntryAlert" role="alert" aria-live="assertive">
          <strong>Cannot save these entries</strong>
          <ul>{assessmentValidation.errors.map((issue) => <li key={`${issue.field || "form"}:${issue.message}`}>{issue.message}</li>)}</ul>
        </div>}
        {assessmentValidation.warnings.length > 0 && <div className="privacyNotice warning clinicalEntryAlert" role="status" aria-live="polite">
          <strong>Clinical review alert — verify these unusual values</strong>
          <ul>{assessmentValidation.warnings.map((issue) => <li key={`${issue.field || "form"}:${issue.message}`}>{issue.message}</li>)}</ul>
          <span>Abnormal values can be genuine. Confirm the entry, assess the patient and document the relevant history or action.</span>
        </div>}
        <div className="clinicalBoundary">
          <strong>One connected record</strong>
          <span>Use this form for specialty observations. Diagnoses, laboratory/imaging orders and results, prescriptions, billing, referrals and visit completion stay in their shared workspaces.</span>
        </div>
        {ancDating && <div className="listHint">LNMP dating: EDD {ancDating.estimatedDeliveryDate} · gestational age {gestationalAgeLabel(ancDating)}. Values recalculate from the facility date and are verified again by the server.</div>}
        {busy && !record ? <div className="empty"><strong>Opening assessment…</strong></div> : profile.sections.map((section, index) => (
          <details className="card serviceSection" open={index === 0 ? true : undefined} key={section.title}>
            <summary><span><strong>{section.title}</strong>{section.description && <small>{section.description}</small>}</span><b>Open</b></summary>
            <div className="dataForm serviceFields">
              {section.fields.map((field) => <AssessmentField key={field.key} field={field} value={values[field.key]} readOnly={Boolean(field.readOnly || (profile.code === "ANC" && values.lmp && ["edd", "gestationWeeks", "gestationDays"].includes(field.key)))} onChange={(value) => change(field.key, value)} />)}
            </div>
          </details>
        ))}
        <section className="card servicePlanBar">
          <label>Clinical risk *<select value={riskLevel} onChange={(event) => { setRiskLevel(event.target.value); setSaved(false); }}><option value="ROUTINE">Routine</option><option value="INCREASED">Increased</option><option value="HIGH">High risk</option><option value="EMERGENCY">Emergency action</option></select></label>
          <label>Next follow-up<input type="date" value={followUpAt} onChange={(event) => { setFollowUpAt(event.target.value); setSaved(false); }} /></label>
          <div className="serviceSave">{saved ? <span className="inlineSaveConfirmation">✓ Saved {record?.updatedAt ? new Date(record.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</span> : <button className="primary" disabled={busy || reviewRequired || assessmentValidation.errors.length > 0}>{busy ? "Saving…" : assessmentValidation.errors.length ? "Resolve entry errors" : `Save ${profile.label} assessment`}</button>}</div>
        </section>
        </fieldset>
      </form>
      {record && <section className="card savedAssessment"><h2>Saved {profile.label} assessment</h2>
        <div className="assessmentIdentity"><strong>{visit.patient.fullName}</strong><span>{visit.patient.patientNumber} · {visit.visitNumber} · {visit.clinic}</span></div>
        <p>Template {record.templateVersion} · Last saved by {record.updatedBy?.displayName || "Recorder not available"} · {new Date(record.updatedAt).toLocaleString(undefined, { timeZone: facilityTimeZone })} ({facilityTimeZone}) · Encounter: {encounterStatus || "Not available"}</p>
        <p className="noPrint">The saved snapshot and loaded narrative addenda are printed; unsaved entries are excluded.</p>
        <AssessmentSnapshotFields snapshot={record} />
      </section>}
      {loaded && record && <AssessmentHistory key={`${record.id}:${record.updatedAt}:${latestRevision}`} visitId={visit.id} recordId={record.id} facilityTimeZone={facilityTimeZone} identity={{ ...visit.patient, visitNumber: visit.visitNumber, clinic: visit.clinic }} />}
      <section className="card assessmentAddenda" aria-label="Saved narrative addenda">
        <h2>Saved narrative addenda</h2>
        <div className="assessmentIdentity"><strong>{visit.patient.fullName}</strong><span>{visit.patient.patientNumber} · {visit.visitNumber} · {visit.clinic}</span></div>
        <p>These notes belong to this visit&apos;s encounters. They do not replace the structured assessment, risk or follow-up fields. Retained structured versions can be reviewed separately in Structured assessment history.</p>
        {!addenda ? <p role="status">Narrative addenda unavailable. Reload the assessment to review them.</p> : <>
          <p>{addenda.hasMore ? `Showing the latest ${addenda.limit} narrative addenda. Older addenda are omitted from this view and printout.` : `${addenda.items.length} saved narrative addenda.`} Most recent first.</p>
          {addenda.items.length === 0 && <p>No narrative addenda recorded for this visit.</p>}
          {addenda.items.map(item => <article key={item.id} className="assessmentAddendum">
            <RecordFields fields={[
              { label: "Recorded by", value: item.author?.displayName || "Recorder not available" },
              { label: "Recorded at", value: item.createdAt ? `${new Date(item.createdAt).toLocaleString(undefined, { timeZone: facilityTimeZone })} (${facilityTimeZone})` : "Not recorded" },
              { label: "Encounter reference", value: item.encounterId || "Not recorded" },
              { label: "Addendum reference", value: item.id },
              { label: "Reason", value: item.reason || "Not recorded", wide: true },
              { label: "Narrative addendum", value: item.text || "Not recorded", wide: true },
            ]} />
          </article>)}
        </>}
      </section>
      {!record && <p className="assessmentPrintEmpty">No saved assessment is available for this visit.</p>}
    </section>
  );
}

function AssessmentField({ field, value, readOnly, onChange }: { field: CareField; value?: string | boolean; readOnly?: boolean; onChange: (value: string | boolean) => void }) {
  const label = <>{field.label}{field.required ? " *" : ""}{field.unit && <small>{field.unit}</small>}</>;
  if (field.type === "textarea") return <label className="wide">{label}<textarea rows={3} required={field.required} value={String(value || "")} onChange={(event) => onChange(event.target.value)} placeholder={field.placeholder} /></label>;
  if (field.type === "select") return <label>{label}<select required={field.required} value={String(value || "")} onChange={(event) => onChange(event.target.value)}><option value="">Select</option>{field.options?.map((option) => <option key={option}>{option}</option>)}</select></label>;
  if (field.type === "checkbox") return <label className="checkField"><input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />{label}</label>;
  const range = field.type === "number" && (field.min !== undefined || field.max !== undefined)
    ? `Accepted range: ${field.min ?? "any"} to ${field.max ?? "any"}${field.unit ? ` ${field.unit}` : ""}${field.integer ? ", whole numbers only" : ""}.`
    : undefined;
  return <label>{label}<input type={field.type} required={field.required} readOnly={readOnly} aria-readonly={readOnly || undefined} min={field.type === "number" ? field.min : undefined} max={field.type === "number" ? field.max : undefined} step={field.type === "number" ? field.step ?? "any" : undefined} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} placeholder={field.placeholder} title={range} />{range && <small className="fieldRangeHint">{range}</small>}</label>;
}

function PatientLinkPanel({ visit, relationships, onLinked }: { visit: Visit; relationships: Relationship[]; onLinked: () => Promise<void> }) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Patient[]>([]);
  const [selected, setSelected] = useState<Patient | null>(null);
  const [relationship, setRelationship] = useState("MOTHER_OF");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const linked = relationships.map((item) => item.patient.id === visit.patient.id ? { patient: item.relatedPatient, relationship: item.relationship } : { patient: item.patient, relationship: `LINKED AS ${item.relationship}` });

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (query.trim().length < 2) return setMatches([]);
      api<{ patients: Patient[] }>(`/api/patients?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((result) => setMatches(result.patients.filter((patient) => patient.id !== visit.patient.id).slice(0, 6)))
        .catch((reason) => { if ((reason as Error).name !== "AbortError") setError((reason as Error).message); });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, visit.patient.id]);

  return <details className="card patientLinkPanel"><summary><span><strong>Mother and child record link</strong><small>{linked.length ? `${linked.length} linked record${linked.length === 1 ? "" : "s"}` : "Link records once; do not create duplicate patients"}</small></span><b>Open</b></summary><div className="managementBody">
    {error && <div className="alert">{error}</div>}
    {linked.map((item) => <div className="summaryLine" key={`${item.patient.id}:${item.relationship}`}><strong>{item.patient.fullName}</strong><span>{item.patient.patientNumber} · {item.relationship.replaceAll("_", " ")}</span></div>)}
    <div className="dataForm linkPatientForm"><label className="wide">Find the existing mother or child<input type="search" value={selected ? selected.fullName : query} onChange={(event) => { setSelected(null); setQuery(event.target.value); }} placeholder="Name, patient number or phone" />{!selected && matches.map((patient) => <button className="patientResult" type="button" key={patient.id} onClick={() => { setSelected(patient); setMatches([]); }}><strong>{patient.fullName}</strong><span>{patient.patientNumber}</span></button>)}</label><label>Relationship from {visit.patient.fullName}<select value={relationship} onChange={(event) => setRelationship(event.target.value)}><option value="MOTHER_OF">Mother of</option><option value="CHILD_OF">Child of</option><option value="GUARDIAN_OF">Guardian of</option><option value="DEPENDANT_OF">Dependant of</option></select></label><div className="serviceSave">{selected && <button className="secondary" type="button" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await api("/api/service-points", { method: "POST", body: JSON.stringify({ action: "LINK_PATIENT", visitId: visit.id, relatedPatientId: selected.id, relationship }) }); setSelected(null); setQuery(""); await onLinked(); } catch (reason) { setError((reason as Error).message); } finally { setBusy(false); } }}>{busy ? "Linking…" : "Link patient records"}</button>}</div></div>
  </div></details>;
}

function ReferralWorkspace({
  visits,
  initialQuery = "",
  initialVisitId,
  onInitialVisitOpened,
  onMetricsChanged,
}: {
  visits: Visit[];
  initialQuery?: string;
  initialVisitId?: string | null;
  onInitialVisitOpened?: () => void;
  onMetricsChanged: () => Promise<void>;
}) {
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [query, setQuery] = useState(initialQuery);
  const [visitQuery, setVisitQuery] = useState("");
  const [visit, setVisit] = useState<Visit | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Referral | null>(null);
  const [printReferral, setPrintReferral] = useState<Referral | null>(null);
  const [error, setError] = useState("");
  const filteredVisits = visits.filter((item) => {
    const term = visitQuery.trim().toLowerCase();
    return term.length >= 2 && `${item.patient.fullName} ${item.patient.patientNumber} ${item.visitNumber}`.toLowerCase().includes(term);
  }).slice(0, 6);
  const verifiedAttachments = (visit?.orders || []).map((order): ReferralAttachmentOption | null => {
    if (order.type === "LABORATORY" && order.laboratory?.result?.status === "VERIFIED")
      return { order, sourceType: "LABORATORY_RESULT", resultId: order.laboratory.result.id };
    if (order.type === "IMAGING" && order.imaging?.result?.status === "VERIFIED")
      return { order, sourceType: "IMAGING_RESULT", resultId: order.imaging.result.id };
    return null;
  }).filter((item): item is ReferralAttachmentOption => item !== null);

  async function load() {
    const result = await api<{ referrals: Referral[] }>(`/api/referrals?q=${encodeURIComponent(query)}`);
    setReferrals(result.referrals);
  }
  useEffect(() => { const timer = window.setTimeout(() => void load().catch((reason) => setError((reason as Error).message)), 250); return () => window.clearTimeout(timer); }, [query]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible")
        void load().catch((reason) => setError((reason as Error).message));
    };
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [query]);
  useEffect(() => {
    if (!initialVisitId) return;
    const selectedVisit = visits.find((item) => item.id === initialVisitId);
    if (selectedVisit) {
      setVisit(selectedVisit);
      setVisitQuery("");
      setCreated(null);
      onInitialVisitOpened?.();
    }
  }, [initialVisitId, onInitialVisitOpened, visits]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!visit) return setError("Select the patient visit first");
    setBusy(true); setError(""); setCreated(null);
    const form = new FormData(event.currentTarget);
    try {
      const appointment = String(form.get("appointmentAt") || "");
      const result = await api<{ referral: Referral }>("/api/referrals", { method: "POST", body: JSON.stringify({
        visitId: visit.id,
        idempotencyKey: key,
        type: form.get("type"),
        referringDepartment: form.get("referringDepartment") || undefined,
        reason: form.get("reason"),
        clinicalSummary: form.get("clinicalSummary"),
        diagnosisSummary: form.get("diagnosisSummary"),
        urgency: form.get("urgency"),
        attachments: form.getAll("attachments").map((value) => {
          const [sourceType, resultId] = String(value).split(":");
          return { sourceType, resultId };
        }),
        receivingFacility: form.get("receivingFacility"),
        receivingDepartment: form.get("receivingDepartment") || undefined,
        appointmentAt: appointment ? new Date(appointment).toISOString() : undefined,
      }) });
      setCreated(result.referral); setPrintReferral(result.referral); setKey(crypto.randomUUID()); setVisit(null); setVisitQuery(""); event.currentTarget.reset();
      await Promise.all([load(), onMetricsChanged()]);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  function print(item: Referral) {
    setPrintReferral(item);
    window.setTimeout(() => {
      document.body.classList.add("printingReferral");
      window.print();
      document.body.classList.remove("printingReferral");
    });
  }

  return <>
    <details className="card managementPanel referralCreate" open>
      <summary><span><strong>Create referral</strong><small>Choose an active patient visit; clinical content remains linked to that encounter.</small></span><b>Open</b></summary>
      <form className="dataForm managementBody" onSubmit={create}>
        {error && <div className="alert wide">{error}</div>}
        {created && <div className="inlineSaveConfirmation wide">✓ {created.referralNumber} saved as draft. Review, print or send it below.</div>}
        {visit ? <div className="patientBanner wide"><div><strong>{visit.patient.fullName}</strong><span>{visit.patient.patientNumber} · {visit.visitNumber} · {visit.clinic}</span></div><button type="button" onClick={() => { setVisit(null); setCreated(null); }}>Change patient</button></div> : <label className="wide">Find active patient visit *<input type="search" value={visitQuery} onChange={(event) => setVisitQuery(event.target.value)} placeholder="Patient name, number or visit" />{filteredVisits.map((item) => <button className="patientResult" type="button" key={item.id} onClick={() => { setVisit(item); setCreated(null); setVisitQuery(""); }}><strong>{item.patient.fullName}</strong><span>{item.patient.patientNumber} · {item.visitNumber}</span></button>)}</label>}
        <label>Referral type *<select name="type" defaultValue="EXTERNAL"><option value="INTERNAL">Internal</option><option value="EXTERNAL">External</option></select></label>
        <label>Referring department<input name="referringDepartment" maxLength={120} placeholder="Clinic or service" /></label>
        <label>Urgency *<select name="urgency" defaultValue="ROUTINE"><option value="ROUTINE">Routine</option><option value="PRIORITY">Priority</option><option value="URGENT">Urgent</option><option value="EMERGENCY">Emergency</option></select></label>
        <label>Appointment date and time<input name="appointmentAt" type="datetime-local" /></label>
        <label>Receiving facility *<input name="receivingFacility" required minLength={2} maxLength={240} /></label>
        <label>Receiving department<input name="receivingDepartment" maxLength={160} /></label>
        <label className="wide">Reason for referral *<textarea name="reason" required minLength={3} rows={2} /></label>
        <label className="wide">Diagnosis / clinical indication *<textarea key={visit?.id || "none"} name="diagnosisSummary" required minLength={2} rows={2} defaultValue={visit?.encounters?.[0]?.diagnoses.map((item) => `${item.code || ""} ${item.description}`.trim()).join("; ") || ""} /></label>
        <label className="wide">Clinical summary and treatment given *<textarea name="clinicalSummary" required minLength={10} rows={4} /></label>
        {visit && <fieldset className="wide referralAttachments"><legend>Attach verified findings</legend>{verifiedAttachments.length ? verifiedAttachments.slice(0, 20).map(({ order, sourceType, resultId }) => <label key={resultId}><input type="checkbox" name="attachments" value={`${sourceType}:${resultId}`} /><span>{order.displayName}<small>{sourceType === "LABORATORY_RESULT" ? `Laboratory · ${order.laboratory?.accessionNumber || order.laboratory?.testCode || "verified"}` : `Imaging · ${order.imaging?.modality || "verified"}`} · immutable source link</small></span></label>) : <p className="attachmentEmpty">No verified laboratory or imaging results are available for this visit.</p>}</fieldset>}
        <div className="wide submitBar"><span>The referral starts as a draft so it can be checked before sending.</span>{created ? <span className="inlineSaveConfirmation">✓ Draft created</span> : <button className="primary" disabled={busy || !visit}>{busy ? "Creating…" : "Create referral draft"}</button>}</div>
      </form>
    </details>
    <section className="card compact referralTracker">
      <div className="cardHead"><div><h2>Referral tracking</h2><p>Searchable status board with receiving-provider feedback.</p></div></div>
      <label className="listSearch">Find referral<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Patient, referral number, facility or department" /></label>
      <p className="listCount">Showing {Math.min(referrals.length, 12)} of {referrals.length} matching referrals.</p>
      {referrals.length ? <div className="referralList">{referrals.slice(0, 12).map((item) => <ReferralRow key={item.id} referral={item} onUpdated={async () => { await Promise.all([load(), onMetricsChanged()]); }} onPrint={() => print(item)} />)}</div> : <div className="empty"><strong>No matching referrals</strong><p>Create the referral from an active patient visit.</p></div>}
    </section>
    {printReferral && <ReferralLetter referral={printReferral} />}
  </>;
}

export function ReferralRow({ referral, onUpdated, onPrint }: { referral: Referral; onUpdated: () => Promise<void>; onPrint: () => void }) {
  const [feedback, setFeedback] = useState(referral.feedback || "");
  const [providerName, setProviderName] = useState("");
  const [providerRole, setProviderRole] = useState("");
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [acknowledgementNote, setAcknowledgementNote] = useState("");
  const [acknowledgedAt, setAcknowledgedAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const next = referralNextStatuses(referral.status);
  const receivingStatuses = ["ACCEPTED", "ATTENDED", "RETURNED"];
  const needsAcknowledgement = next.some((status) => receivingStatuses.includes(status));
  async function move(status: string) {
    if (receivingStatuses.includes(status) && providerName.trim().length < 2) {
      setError("Enter the receiving provider's name before recording this event");
      return;
    }
    setBusy(true); setError("");
    try {
      await api(`/api/referrals/${referral.id}`, { method: "PATCH", body: JSON.stringify({
        status,
        feedback: feedback || undefined,
        acknowledgement: receivingStatuses.includes(status) ? {
          providerName,
          providerRole: providerRole || undefined,
          registrationNumber: registrationNumber || undefined,
          note: acknowledgementNote || undefined,
          acknowledgedAt: acknowledgedAt ? new Date(acknowledgedAt).toISOString() : undefined,
        } : undefined,
      }) });
      setProviderName(""); setProviderRole(""); setRegistrationNumber(""); setAcknowledgementNote(""); setAcknowledgedAt("");
      await onUpdated();
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  return <details className={`referralRow ${referral.urgency.toLowerCase()}`}><summary><span className="dot" /><span><strong>{referral.patient.fullName}</strong><small>{referral.patient.patientNumber} · {referral.referralNumber} · To {referral.receivingFacility}</small></span><b>{referral.status}</b><time>{new Date(referral.createdAt).toLocaleDateString()}</time></summary><div className="referralDetails">
    {error && <div className="alert">{error}</div>}
    <div className="summaryLine"><strong>Reason</strong><span>{referral.reason}</span></div><div className="summaryLine"><strong>Diagnosis</strong><span>{referral.diagnosisSummary}</span></div><div className="summaryLine"><strong>Clinical summary</strong><span>{referral.clinicalSummary}</span></div>
    {referral.attachments.length ? <section className="referralLinkedRecords" aria-label="Attached clinical records"><h3>Attached findings</h3>{referral.attachments.map((attachment) => <a href={attachment.href} target="_blank" rel="noreferrer" key={attachment.id}><span><strong>{attachment.metadata.displayName}</strong><small>{attachment.sourceType === "LABORATORY_RESULT" ? "Laboratory result" : "Imaging report"} · metadata v{attachment.metadataVersion} · verified {attachment.metadata.verifiedAt ? new Date(attachment.metadata.verifiedAt).toLocaleString() : "before attachment"}</small></span><b>Open source record ↗</b></a>)}</section> : null}
    {referral.acknowledgements.length ? <section className="referralAcknowledgements" aria-label="Receiving-provider acknowledgement trail"><h3>Receiving-provider acknowledgement trail</h3><ol>{referral.acknowledgements.map((acknowledgement) => <li key={acknowledgement.id}><span className="ackEvent">{acknowledgement.eventType.replaceAll("_", " ")}</span><div><strong>{acknowledgement.providerName}</strong>{acknowledgement.providerRole && <span>{acknowledgement.providerRole}</span>}{acknowledgement.registrationNumber && <small>Registration {acknowledgement.registrationNumber}</small>}{acknowledgement.note && <p>{acknowledgement.note}</p>}<small>{new Date(acknowledgement.acknowledgedAt).toLocaleString()} · recorded by {acknowledgement.recordedBy.displayName}</small></div></li>)}</ol></section> : null}
    {needsAcknowledgement && <fieldset className="receiverAcknowledgement"><legend>Receiving-provider acknowledgement *</legend><div className="dataForm"><label>Provider name *<input value={providerName} onChange={(event) => setProviderName(event.target.value)} minLength={2} maxLength={160} placeholder="Clinician receiving the referral" /></label><label>Role<input value={providerRole} onChange={(event) => setProviderRole(event.target.value)} maxLength={120} placeholder="Consultant, medical officer…" /></label><label>Registration number<input value={registrationNumber} onChange={(event) => setRegistrationNumber(event.target.value)} maxLength={120} /></label><label>Acknowledged at<input type="datetime-local" value={acknowledgedAt} onChange={(event) => setAcknowledgedAt(event.target.value)} /></label><label className="wide">Acknowledgement note<textarea rows={2} value={acknowledgementNote} onChange={(event) => setAcknowledgementNote(event.target.value)} maxLength={1000} /></label></div></fieldset>}
    {(next.includes("RETURNED") || referral.feedback) && <label>Receiving-provider feedback{next.includes("RETURNED") ? " *" : ""}<textarea rows={2} value={feedback} onChange={(event) => setFeedback(event.target.value)} readOnly={!next.includes("RETURNED")} /></label>}
    <div className="actions"><button className="secondary" type="button" onClick={onPrint}>Print letter</button>{next.map((status) => <button className={status === "SENT" || status === "CLOSED" ? "primary" : "secondary"} type="button" disabled={busy} key={status} onClick={() => void move(status)}>{busy ? "Updating…" : status === "RETURNED" ? "Record feedback & return" : status.replaceAll("_", " ")}</button>)}</div>
  </div></details>;
}

function ReferralLetter({ referral }: { referral: Referral }) {
  return <article className="referralLetter" aria-label="Printable referral letter">
    <FacilityLetterhead facilityName={referral.referringFacility} title="Clinical referral" reference={referral.referralNumber} badge={<strong>{referral.urgency}</strong>} />
    <section className="summaryIdentity"><div><small>Patient</small><strong>{referral.patient.fullName}</strong><span>{referral.patient.patientNumber}</span></div><div><small>Visit</small><strong>{referral.visit.visitNumber}</strong><span>{referral.visit.clinic}</span></div><div><small>Referral type</small><strong>{referral.type}</strong><span>{new Date(referral.createdAt).toLocaleString()}</span></div>{referral.appointmentAt && <div><small>Appointment</small><strong>{new Date(referral.appointmentAt).toLocaleString()}</strong></div>}</section>
    <RecordFields fields={[
      { label: "Receiving facility", value: referral.receivingFacility }, { label: "Receiving department", value: referral.receivingDepartment },
      { label: "Reason for referral", value: referral.reason, wide: true },
      { label: "Diagnosis / indication", value: referral.diagnosisSummary, wide: true },
      { label: "Clinical summary and treatment", value: referral.clinicalSummary, wide: true },
    ]} />
    {referral.attachments.length ? <section><h2>Attached findings</h2><ul>{referral.attachments.map((attachment) => <li key={attachment.id}>{attachment.metadata.displayName} — {attachment.sourceType === "LABORATORY_RESULT" ? "laboratory result" : "imaging report"} ({attachment.resultId}; metadata v{attachment.metadataVersion})</li>)}</ul></section> : null}
    {referral.acknowledgements.length ? <section><h2>Receiving-provider acknowledgements</h2><ul>{referral.acknowledgements.map((item) => <li key={item.id}>{item.eventType}: {item.providerName}{item.providerRole ? `, ${item.providerRole}` : ""} — {new Date(item.acknowledgedAt).toLocaleString()}</li>)}</ul></section> : null}
    <footer><div><small>Referrer</small><strong>{referral.referrerName}</strong><span>{referral.referringDepartment || "Clinical service"}</span></div>{recordValue(referral.feedback) && <div><small>Receiving-provider feedback</small><span>{referral.feedback}</span></div>}</footer>
  </article>;
}
