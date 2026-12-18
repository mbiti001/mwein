"use client";

import TodayQueues from "@/components/TodayQueues";
import { discountTotal } from "@/lib/invoice-discounts";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { rolesSummary } from "@/lib/role-labels";
import { departmentForScreen, departmentQueueCounts, FORMS_PERMISSION, homeWorkTiles, visibleDepartments } from "@/lib/department-modules";
import dynamic from "next/dynamic";
import { flushSync } from "react-dom";
import { confirmWorkspaceNavigation } from "@/components/useUnsavedConsultation";
import { patientClinicalGroup } from "@/lib/domain";
import { registrationFormPayload } from "@/lib/registration-input";
import type { StockFocus } from "@/components/InventoryWorkstation";
import { Button } from "@/components/ui/Button";
import { PatientJourney } from "./PatientJourney";
import type { ConsultationVisit } from "./ConsultationWorkstation";
import { activeServiceTasks, servicePoints, isWaitingOverdue, type ServicePointCode } from "@/lib/service-points";
import { appointmentClinics } from "@/lib/appointments";
import { careServiceForClinic } from "@/lib/care-service-points";
import { ApiRequestError, jsonRequest } from "@/lib/client-http";
import { documentDefinitions, documentKinds } from "@/lib/clinic-documents";
import { BrandWordmark } from "@/components/FacilityBrand";
import ReadinessSnapshot from "@/components/ReadinessSnapshot";
import MfaWorkstation from "@/components/MfaWorkstation";
import VisitClosurePanel from "@/components/VisitClosurePanel";
import PatientIdentityPanel from "@/components/PatientIdentityPanel";
import { shaCancellationOutcomes, visitCancellationReasons } from "@/lib/visit-cancellation";
import { useWorklist } from "@/lib/use-worklist";
import type { FollowUpPatient } from "@/lib/follow-ups";
import { isOpenClinicalVisit } from "@/lib/visit-check-in";
import PayerCoverageFields, { coverageFromForm } from "@/components/PayerCoverageFields";

const ClinicForms = dynamic(() => import("@/components/ClinicForms"));

const workspaceLoading = () => <section className="card"><p>Opening workspace…</p></section>;
const ConsultationWorkstation = dynamic(() => import("@/components/ConsultationWorkstation"), { loading: workspaceLoading });
const LaboratoryWorkstation = dynamic(() => import("@/components/LaboratoryWorkstation"), { loading: workspaceLoading });
const PharmacyCenter = dynamic(() => import("@/components/PharmacyCenter"), { loading: workspaceLoading });
const BillingWorkstation = dynamic(() => import("@/components/BillingWorkstation"), { loading: workspaceLoading });
const VisitSummaryWorkstation = dynamic(() => import("@/components/VisitSummaryWorkstation"), { loading: workspaceLoading });
const ImagingWorkstation = dynamic(() => import("@/components/ImagingWorkstation"), { loading: workspaceLoading });
const SurveillanceWorkstation = dynamic(() => import("@/components/SurveillanceWorkstation"), { loading: workspaceLoading });
const VitalsTriageWorkstation = dynamic(() => import("@/components/VitalsTriageWorkstation"), { loading: workspaceLoading });
const ReportingWorkstation = dynamic(() => import("@/components/ReportingWorkstation"), { loading: workspaceLoading });
const AppointmentWorkstation = dynamic(() => import("@/components/AppointmentWorkstation"), { loading: workspaceLoading });
const AdminCenter = dynamic(() => import("@/components/AdminCenter"), { loading: workspaceLoading });
const ServicePointsWorkstation = dynamic(() => import("@/components/ServicePointsWorkstation"), { loading: workspaceLoading });
const QueueOperationsPanel = dynamic(() => import("@/components/QueueOperationsPanel"), { loading: workspaceLoading });
const PncRegister = dynamic(() => import("@/components/PncRegister"), { loading: workspaceLoading });
const AncRegister = dynamic(() => import("@/components/AncRegister"), { loading: workspaceLoading });
const CwcRegister = dynamic(() => import("@/components/CwcRegister"), { loading: workspaceLoading });
const FollowUpWorkstation = dynamic(() => import("@/components/FollowUpWorkstation"), { loading: workspaceLoading });
const DiagnosticReviewWorkstation = dynamic(() => import("@/components/DiagnosticReviewWorkstation"), { loading: workspaceLoading });

type User = {
  displayName: string;
  email: string;
  facility: { name: string; timezone: string };
  permissions: string[];
  roles?: string[];
  mustChangePassword: boolean;
  mfaRequired: boolean;
  mfaEnrolled: boolean;
};
type Patient = {
  id: string;
  patientNumber: string;
  fullName: string;
  sexAtBirth: "FEMALE" | "MALE" | "INTERSEX" | "UNKNOWN";
  dateOfBirth?: string | null;
  estimatedAgeYears?: number | null;
  contacts?: { value: string }[];
  identifiers?: { type: string; value: string }[];
  allergies?: {
    substance: string;
    reaction?: string | null;
    severity?: string | null;
  }[];
};
export type Visit = {
  id: string;
  visitNumber: string;
  clinic: string;
  visitType?: string;
  priority: string;
  status: string;
  clinicallyClosedAt?: string | null;
  triage?: ConsultationVisit["triage"];
  reason?: string;
  arrivedAt: string;
  patient: Patient;
  encounters?: {
    status?: string;
    diagnoses: { description: string; code?: string | null; primary: boolean }[];
  }[];
  facility?: { name: string; code: string };
  ancAdmissionEvidence?: {
    result: string;
    method: string;
    testedAt: string;
    evidenceReference: string;
    consentConfirmed: boolean;
    safeguardingReviewRequired: boolean;
    recordedAt: string;
  } | null;
  queues?: { servicePoint: string; status: string; enteredAt?: string }[];
  orders?: {
    id: string;
    type: string;
    status: string;
    priority?: string;
    requestedAt?: string;
    orderedBy?: { displayName: string };
    displayName: string;
    clinicalIndication?: string | null;
    laboratory?: {
      testCode: string;
      specimenType: string;
      result?: {
        id: string;
        status: string;
        verifiedAt?: string | null;
        reportText?: string | null;
        items: {
          analyte: string;
          value: string;
          unit?: string | null;
          referenceRange?: string | null;
          flag?: string | null;
        }[];
      } | null;
    } | null;
    imaging?: {
      examinationCode: string;
      modality: string;
      result?: {
        id: string;
        status: string;
        verifiedAt?: string | null;
      } | null;
    } | null;
    prescription?: {
      medicineCode: string; dose: string; route: string; frequency: string;
      duration?: string | null; quantity: string; instructions: string;
      dispensedQuantity?: string | null; dispenseStatus: string;
      dispenseNotes?: string | null; dispensedAt?: string | null;
      dispensedBy?: { displayName: string } | null;
    } | null;
  }[];
  invoice?: {
    id: string; invoiceNumber: string; status: string; currency: string;
    items: { id: string; serviceCode: string; description: string; quantity: string; unitPrice: string }[];
    payments: { id: string; method: string; status: string; amount: string; externalReference?: string | null; receivedAt: string; reversalReason?: string | null; receipt?: { receiptNumber: string; issuedAt: string } | null }[];
    discounts?: import("@/components/InvoiceDiscountPanel").InvoiceDiscountRow[];
    claims: { id: string; payer: string; memberNumber: string; claimNumber: string; amount: string; status: string; notes?: string | null; createdAt: string; lines?: { invoiceItemId: string; amount: string }[] }[];
  } | null;
};
type Screen =
  | "dashboard"
  | "today"
  | "registration"
  | "appointments"
  | "visit"
  | "triage"
  | "servicePoints"
  | "ancRegister"
  | "pncRegister"
  | "cwcRegister"
  | "consultation"
  | "diagnostics"
  | "diagnosticReviews"
  | "imaging"
  | "pharmacy"
  | "billing"
  | "forms"
  | "summaries"
  | "followUps"
  | "surveillance"
  | "reports"
  | "admin"
  | "security";

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  return jsonRequest<T>(url, options);
}

export default function ClinicalApp() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [screen, setScreenState] = useState<Screen>("dashboard");
  const [encounterWorkspaceOpen, setEncounterWorkspaceOpen] = useState(false);
  const encounterFocused = screen === "consultation" && encounterWorkspaceOpen;
  const navigationVersion = useRef(0);
  const setScreen = useCallback((next: Screen) => {
    navigationVersion.current++;
    setScreenState(next);
  }, []);
  // A completed request may refresh data, but must not undo later navigation.
  const renderedNavigationVersion = navigationVersion.current;
  const stillOnThisScreen = () => navigationVersion.current === renderedNavigationVersion;
  const [visits, setVisits] = useState<Visit[]>([]);
  const [selected, setSelected] = useState<Patient | null>(null);
  const [appointment, setAppointment] = useState<{ id: string; clinic: string } | null>(null);
  const [appointmentFocus, setAppointmentFocus] = useState<{ patient: FollowUpPatient; appointmentId: string } | null>(null);
  const [referralFocus, setReferralFocus] = useState<string | null>(null);
  const [recordFocus, setRecordFocus] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [navigationError, setNavigationError] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [focusedVisitId, setFocusedVisitId] = useState<string | null>(null);
  const [contextVisitId, setContextVisitId] = useState<string | null>(null);
  const [returnToConsultation, setReturnToConsultation] = useState(false);
  const [stockFocus, setStockFocus] = useState<StockFocus | null>(null);
  const [visitsLastUpdatedAt, setVisitsLastUpdatedAt] = useState<Date | null>(null);
  const [visitsRefreshFailed, setVisitsRefreshFailed] = useState(false);
  const visitsRequest = useRef<Promise<void> | null>(null);
  const loadVisits = useCallback(() => {
    if (visitsRequest.current) return visitsRequest.current;
    let request: Promise<void>;
    request = api<{ visits: Visit[] }>("/api/visits")
      .then((result) => {
        setVisits(result.visits);
        setVisitsLastUpdatedAt(new Date());
        setVisitsRefreshFailed(false);
      })
      .catch((error) => {
        setVisitsRefreshFailed(true);
        throw error;
      })
      .finally(() => {
        if (visitsRequest.current === request) visitsRequest.current = null;
      });
    visitsRequest.current = request;
    return request;
  }, []);

  useEffect(() => {
    if (screen === "pharmacy" && user?.permissions.includes("visit.read")) {
      void loadVisits().catch(() => undefined);
    }
  }, [screen, user, loadVisits]);

  useEffect(() => {
    api<{ user: User }>("/api/auth/me")
      .then((result) => {
        setUser(result.user);
        if (!result.user.mustChangePassword && result.user.permissions.includes("visit.read"))
          void loadVisits().catch(() => undefined);
      })
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, [loadVisits]);
  useEffect(() => {
    if (!user || user.mustChangePassword || !user.permissions.includes("visit.read")) return;
    let stopped = false;
    const refresh = () => {
      if (!stopped && document.visibilityState === "visible")
        void loadVisits().catch(() => undefined);
    };
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadVisits, user]);
  useEffect(() => {
    const titles: Record<Screen, string> = {
      dashboard: "Home",
      forms: "Clinic forms",
      registration: "Patient registration",
      appointments: "Appointments",
      visit: "Clinic check-in",
      triage: "Triage",
      servicePoints: "Specialty clinics",
      ancRegister: "ANC register",
      pncRegister: "Postnatal register",
      cwcRegister: "Child welfare register",
      consultation: "Consultation",
      diagnostics: "Laboratory",
      diagnosticReviews: "Diagnostic review work",
      imaging: "Imaging",
      pharmacy: "Pharmacy & stock",
      billing: "Billing",
      summaries: "Patient records",
      followUps: "Follow-up work",
      today: "Today & Queues",
      reports: "Reports",
      surveillance: "Local IDSR",
      admin: "Administration",
      security: "Account security",
    };
    document.title = `${titles[screen]} · Mwein HMIS`;
  }, [screen]);
  if (loading)
    return (
      <main className="login">
        <div className="formCard">
          <h1>Mwein HMIS</h1>
          <p>Opening your clinical workspace…</p>
        </div>
      </main>
    );
  if (!user)
    return (
      <Login
        onLogin={async (value) => {
          setUser(value);
          if (!value.mustChangePassword && value.permissions.includes("visit.read")) await loadVisits();
        }}
      />
    );
  if (user.mfaRequired && (user.mfaEnrolled || !user.mustChangePassword))
    return <MfaWorkstation enrolled={user.mfaEnrolled} required onCompleted={async () => {
      const result = await api<{ user: User }>("/api/auth/me");
      setUser(result.user);
      if (!result.user.mustChangePassword && !result.user.mfaRequired && result.user.permissions.includes("visit.read")) await loadVisits();
    }} />;
  if (user.mustChangePassword)
    return <PasswordChange onChanged={async () => {
      const result = await api<{ user: User }>("/api/auth/me");
      setUser(result.user);
      if (result.user.permissions.includes("visit.read")) await loadVisits();
    }} />;

  const openVisit = (patient?: Patient) => {
    setAppointment(null);
    setContextVisitId(null);
    setSelected(patient || null);
    setScreen("visit");
    setNotice("");
  };
  async function signOut() {
    if (!confirmWorkspaceNavigation()) return;
    setNavigationError("");
    try {
      await api("/api/auth/logout", { method: "POST" });
      flushSync(() => setUser(null));
      location.reload();
    } catch {
      setNavigationError("Sign out could not be confirmed. Your open form is still here. Check the connection and try again.");
    }
  }

  // Modules are grouped by department, following the MWEIN_HMIS navigation (§14).
  // Triage, consultation and service points open from patient queues, not the menu.
  const departments = visibleDepartments(user.permissions, documentKinds.some(kind => user.permissions.includes(documentDefinitions[kind].permission)) ? [FORMS_PERMISSION] : []);
  const queueCounts = departmentQueueCounts(visits, user.permissions);
  const currentDepartment = departmentForScreen(screen);
  return (
    <main className={`shell ${encounterFocused ? "encounterFocused" : ""}`}>
      {!encounterFocused && <button className="mobileNavToggle noPrint" aria-label={mobileNavOpen ? "Close menu" : "☰ Menu"} aria-expanded={mobileNavOpen} aria-controls="main-navigation" onClick={() => setMobileNavOpen(value => !value)}><span>{mobileNavOpen ? "Close menu" : "☰ Menu"}</span><span aria-hidden="true"><BrandWordmark className="mobileWordmark" /></span></button>}
      {!encounterFocused && mobileNavOpen && <button className="navScrim noPrint" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
      {!encounterFocused && <aside className={`sidebar ${mobileNavOpen ? "mobileOpen" : ""}`} id="main-navigation">
        <div className="brand brandWithWordmark">
          <BrandWordmark />
          <div>
            <strong>Mwein HMIS</strong>
            <small>Exceptional care close to you.</small>
          </div>
        </div>
        <nav aria-label="Department modules">
          {departments.map(department => {
            const waiting = department.queue ? queueCounts[department.queue] || 0 : 0;
            const countId = `nav-count-${department.key}`;
            return (
              <div className={`navGroup ${currentDepartment?.key === department.key ? "currentDepartment" : ""}`} data-department={department.key} key={department.key} role="group" aria-label={department.label}>
                {department.key !== "home" && <span className="navGroupLabel" aria-hidden="true">{department.label}{department.queue && <span className={`navCount ${waiting ? "" : "empty"}`}>{waiting}</span>}</span>}
                {department.queue && <span id={countId} className="visuallyHidden">{waiting} waiting</span>}
                {department.entries.map(({ screen: key, label }, index) => (
                  <button
                    className={screen === key ? "active" : ""}
                    aria-current={screen === key ? "page" : undefined}
                    aria-describedby={department.queue && index === 0 ? countId : undefined}
                    onClick={() => { if (!confirmWorkspaceNavigation()) return; setReturnToConsultation(false); if (key === "visit") { setSelected(null); setAppointment(null); } setScreen(key); setFocusedVisitId(null); setContextVisitId(null); setStockFocus(null); setMobileNavOpen(false); setAppointmentFocus(null); setReferralFocus(null); setRecordFocus(null); setAppointment(null); setNotice(""); }}
                    key={key}
                  >
                    {label}
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="facility">
          <small>Signed in as</small>
          <strong>{user.displayName}</strong>
          <span>{user.facility.name}</span>
          <button onClick={signOut}>Sign out</button>
        </div>
      </aside>}
      <section className="workspace">
        {!encounterFocused && currentDepartment && currentDepartment.key !== "home" && <p className="moduleTrail noPrint" data-department={currentDepartment.key}><span>{currentDepartment.label}</span>{currentDepartment.queue && <span className="moduleTrailCount">{queueCounts[currentDepartment.queue] || 0} waiting</span>}</p>}
        {navigationError && <p className="alert" role="alert">{navigationError}</p>}
        {visitsRefreshFailed && user.permissions.includes("visit.read") && (
          <div className="alert syncWarning" role="status">
            <span>
              <strong>Live queue updates are paused.</strong>{" "}
              {visitsLastUpdatedAt
                ? `Showing data last updated at ${visitsLastUpdatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`
                : "Queue data is not available yet."}
            </span>
            <button className="secondary" onClick={() => void loadVisits().catch(() => undefined)}>Retry</button>
          </div>
        )}
        {!encounterFocused && user.permissions.includes("patient.read") && (
          <GlobalPatientFinder onSelect={(patient) => {
            if (!confirmWorkspaceNavigation()) return;
            const activeVisit = visits.find(visit => visit.patient.id === patient.id && isOpenClinicalVisit(visit));
            if (activeVisit) {
              setContextVisitId(activeVisit.id);
              setNotice(`${patient.fullName} is open in visit ${activeVisit.visitNumber}. Use “Open current task” to continue.`);
              setScreen("dashboard");
            } else openVisit(patient);
          }}/>
        )}
        {!encounterFocused && contextVisitId && (() => {
          const visit = visits.find(item => item.id === contextVisitId);
          return visit ? <PatientContextBar
            visit={visit}
            permissions={user.permissions}
            showBalance={user.permissions.includes("billing.read")}
            canCancel={user.permissions.includes("visit.cancel")}
            onClear={() => setContextVisitId(null)}
            onOpen={(target) => { if (!confirmWorkspaceNavigation()) return; setFocusedVisitId(visit.id); setScreen(target); }}
            onCancelled={async () => {
              await loadVisits();
              if (!stillOnThisScreen()) return;
              setContextVisitId(null);
              setFocusedVisitId(null);
              setScreen("dashboard");
              setNotice(`${visit.visitNumber} was cancelled with a documented reason.`);
            }}
          /> : null;
        })()}
        {!encounterFocused && notice && <div className="alert success" role="status">{notice}</div>}
        {screen === "dashboard" && (
          <Dashboard
            visits={visits}
            onGovernance={() => setScreen("admin")}
            onOpenWorkspace={target => { if (!confirmWorkspaceNavigation()) return; if (target === "visit") { setSelected(null); setAppointment(null); } setContextVisitId(null); setFocusedVisitId(null); setNotice(""); setScreen(target); }}
            user={user}
            onStart={() => {
              setContextVisitId(null); setAppointment(null);
              setScreen("registration");
              setNotice("");
            }}
            onOpenTask={(target, visitId) => { setFocusedVisitId(visitId); setContextVisitId(visitId); setScreen(target); }}
            onUpdated={loadVisits}
          />
        )}
        {screen === "forms" && <ClinicForms permissions={user.permissions} />}
        {screen === "registration" && (
          <PatientRegister
            onRegistered={(patient) => {
              if (!stillOnThisScreen()) return;
              setContextVisitId(null); setAppointment(null);
              setSelected(patient);
              setNotice(
                `${patient.fullName} registered as ${patient.patientNumber}.`,
              );
              setScreen("visit");
            }}
            onStart={openVisit}
          />
        )}
        {screen === "appointments" && (
          <AppointmentWorkstation
            key={appointmentFocus?.appointmentId || "appointments"}
            initialPatient={appointmentFocus?.patient}
            initialAppointmentId={appointmentFocus?.appointmentId}
            onCheckIn={(booked) => {
              setContextVisitId(null);
              setSelected(booked.patient);
              setAppointment({ id: booked.id, clinic: booked.clinic });
              setNotice(`Confirm check-in for ${booked.patient.fullName}.`);
              setScreen("visit");
            }}
          />
        )}
        {screen === "visit" && (
          <StartVisit
            key={`${selected?.id || "search"}:${appointment?.id || "walk-in"}`}
            patient={selected}
            appointment={appointment}
            fromConsultation={returnToConsultation}
            onCreated={async (visit) => {
              const refreshed = await loadVisits().then(() => true, () => false);
              if (!stillOnThisScreen()) return;
              setAppointment(null);
              setContextVisitId(visit.id);
              setFocusedVisitId(visit.id);
              if (!isOpenClinicalVisit(visit)) {
                setNotice(`Check-in was already saved as ${visit.visitNumber}. This visit is now closed; no new visit was created.`);
                setFocusedVisitId(null); setContextVisitId(null); setScreen("dashboard");
                return;
              }
              if (!refreshed) {
                setNotice(`Check-in saved as ${visit.visitNumber}. Refresh the queue to open the saved visit.`);
                setFocusedVisitId(null); setScreen("dashboard");
                return;
              }
              const refill = visit.clinic === "Medicine refill";
              const initialStatus = refill ? "AWAITING_PHARMACY" : visit.clinic === "Walk-in" ? "AWAITING_CLINICIAN" : "AWAITING_TRIAGE";
              if (visit.status && visit.status !== initialStatus) {
                setNotice(`Check-in saved as ${visit.visitNumber}. This visit has progressed to ${visit.status.replaceAll("_", " ").toLowerCase()}; continue its current task.`);
                setFocusedVisitId(null); setScreen("dashboard");
                return;
              }
              if (refill) {
                setNotice(`${visit.visitNumber} started and sent to pharmacy for a medicine refill.`);
                setScreen(user.permissions.includes("pharmacy.dispense") ? "pharmacy" : "dashboard");
                return;
              }
              const direct = visit.clinic === "Walk-in";
              setNotice(`${visit.visitNumber} started and sent to ${direct ? "the walk-in clinical review" : "triage"}.`);
              setScreen(direct && user.permissions.includes("encounter.write") ? "servicePoints" : user.permissions.includes("triage.write") ? "triage" : user.permissions.includes("vitals.write") ? "triage" : "dashboard");
            }}
            onExisting={async (visit) => {
              await loadVisits().catch(() => undefined);
              if (!stillOnThisScreen()) return;
              setAppointment(null); setFocusedVisitId(null); setContextVisitId(visit.id);
              setNotice(`${visit.visitNumber} is already open. Continue its current task; no additional visit or invoice was created.`);
              setScreen("dashboard");
            }}
          />
        )}
        {screen === "triage" && user.permissions.some(permission => ["triage.write", "vitals.write"].includes(permission)) && (
          <VitalsTriageWorkstation
            canAssess={user.permissions.includes("triage.write")}
            canCapture={user.permissions.includes("vitals.write")}
            visits={visits.filter(isOpenClinicalVisit)}
            onCompleted={async (patientName, visitId, status) => {
              let refreshed = true;
              try { await loadVisits(); } catch { refreshed = false; }
              if (!stillOnThisScreen()) return;
              setNotice(
                `Triage saved for ${patientName}. Current status: ${status.replaceAll("_", " ").toLowerCase()}.${refreshed ? "" : " The visit list could not refresh; refresh before continuing."}`,
              );
              setFocusedVisitId(returnToConsultation ? visitId : null);
              setContextVisitId(returnToConsultation ? visitId : null);
              setScreen(returnToConsultation ? "consultation" : "triage");
              setReturnToConsultation(false);
            }}
            initialVisitId={focusedVisitId}
            onInitialVisitOpened={() => setFocusedVisitId(null)}
            facilityTimeZone={user.facility.timezone}
          />
        )}
        {screen === "servicePoints" && (
          <ServicePointsWorkstation
            key={referralFocus || "services"}
            initialReferralNumber={referralFocus}
            visits={visits}
            facilityTimeZone={user.facility.timezone}
            initialVisitId={focusedVisitId}
            onInitialVisitOpened={() => setFocusedVisitId(null)}
            onOpenClinical={(visitId) => { setFocusedVisitId(visitId); setContextVisitId(visitId); setScreen("consultation"); }}
            onUpdated={loadVisits}
          />
        )}
        {screen === "consultation" && (
          <>
          <ConsultationWorkstation
            onWorkspaceChange={setEncounterWorkspaceOpen}
            onHome={() => { if (!confirmWorkspaceNavigation()) return; setScreen("dashboard"); setContextVisitId(null); setFocusedVisitId(null); setNotice(""); }}
            onSignOut={signOut}
            visits={visits.filter((visit) =>
              ["AWAITING_CLINICIAN", "UNDER_CONSULTATION"].includes(
                visit.status,
              ),
            )}
            onCompleted={async (patientName) => {
              await loadVisits();
              if (!stillOnThisScreen()) return;
              setNotice(
                `Consultation signed for ${patientName}; orders and billing have been updated.`,
              );
              setFocusedVisitId(null); setContextVisitId(null); setScreen("consultation");
            }}
            onOpenServicePoints={(visitId) => { if (!confirmWorkspaceNavigation()) return; setFocusedVisitId(visitId); setContextVisitId(visitId); setScreen("servicePoints"); }}
            initialVisitId={focusedVisitId}
            onInitialVisitOpened={() => setFocusedVisitId(null)}
          />
          {!encounterFocused && <VisitClosurePanel visits={visits} onUpdated={loadVisits} />}
          </>
        )}
        {screen === "today" && <TodayQueues permissions={user.permissions} onOpen={(target, visitId) => { setFocusedVisitId(visitId); setContextVisitId(visitId); setNotice(""); if (target === "summaries") setRecordFocus(visitId); setScreen(target); }} />}
        {screen === "diagnosticReviews" && <DiagnosticReviewWorkstation />}
        {screen === "diagnostics" && (
          <LaboratoryWorkstation visits={visits} onUpdated={loadVisits} initialVisitId={focusedVisitId} onInitialVisitOpened={() => setFocusedVisitId(null)} />
        )}{" "}
        {screen === "imaging" && <ImagingWorkstation visits={visits} onUpdated={loadVisits} initialVisitId={focusedVisitId} onInitialVisitOpened={() => setFocusedVisitId(null)} />}
        {screen === "pharmacy" && (
          <PharmacyCenter permissions={user.permissions} visits={visits} onUpdated={loadVisits} initialVisitId={focusedVisitId} onInitialVisitOpened={() => setFocusedVisitId(null)} stockFocus={stockFocus} onStockFocusConsumed={() => setStockFocus(null)} />
        )}
        {screen === "billing" && (
          <BillingWorkstation visits={visits} permissions={user.permissions} onUpdated={loadVisits} initialVisitId={focusedVisitId} onInitialVisitOpened={() => setFocusedVisitId(null)} />
        )}
        {screen === "summaries" && <VisitSummaryWorkstation key={recordFocus || "records"} initialVisitId={recordFocus} canAddendum={user.permissions.includes("encounter.write")} />}
        {screen === "followUps" && <FollowUpWorkstation permissions={user.permissions}
          onAppointments={(patient, appointmentId) => { setAppointmentFocus({ patient, appointmentId }); setContextVisitId(null); setNotice(""); setScreen("appointments"); }}
          onReferral={reference => { setReferralFocus(reference); setFocusedVisitId(null); setContextVisitId(null); setNotice(""); setScreen("servicePoints"); }}
          onRecord={visitId => { setRecordFocus(visitId); setContextVisitId(null); setNotice(""); setScreen("summaries"); }}
        />}
        {screen === "ancRegister" && <AncRegister permissions={user.permissions} onRecord={visitId => { setRecordFocus(visitId); setContextVisitId(null); setNotice(""); setScreen("summaries"); }} />}
        {screen === "cwcRegister" && <CwcRegister onRecord={visitId => { setRecordFocus(visitId); setContextVisitId(null); setNotice(""); setScreen("summaries"); }} />}
        {screen === "pncRegister" && <PncRegister permissions={user.permissions} onRecord={visitId => { setRecordFocus(visitId); setContextVisitId(null); setNotice(""); setScreen("summaries"); }} />}
        {screen === "surveillance" && <SurveillanceWorkstation permissions={user.permissions} />}
        {screen === "reports" && <ReportingWorkstation permissions={user.permissions} />}
        {screen === "security" && <MfaWorkstation enrolled={user.mfaEnrolled} required={false} onCompleted={async () => {
          const result = await api<{ user: User }>("/api/auth/me"); setUser(result.user); setScreen("dashboard");
        }} />}
        {screen === "admin" && <AdminCenter permissions={user.permissions} onOpenStock={(focus) => { setStockFocus(focus); setFocusedVisitId(null); setScreen("pharmacy"); }} />}
      </section>
    </main>
  );
}

function GlobalPatientFinder({ onSelect }: { onSelect: (patient: Patient) => void }) {
  const [query, setQuery] = useState("");
  const search = useWorklist<{ patients: Patient[] }>(query.trim().length >= 2 ? `/api/patients?q=${encodeURIComponent(query.trim())}` : null, 0, 250);
  return <div className="globalPatientFinder noPrint"><label><span>Find a patient anywhere</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name, patient number, phone, National ID or SHA number" autoComplete="off"/></label>{search.error && <small className="dangerText" role="alert">{search.error}</small>}{search.loading && <small role="status">Searching patients…</small>}{search.data && <div className="globalPatientResults">{search.data.patients.slice(0, 8).map(patient => <button type="button" key={patient.id} onClick={() => { onSelect(patient); setQuery(""); }}><strong>{patient.fullName}</strong><span>{patient.patientNumber} · {patientClinicalGroup(patient).label}</span></button>)}{!search.data.patients.length && <p>No matching patient. Check the identifier or use Registration.</p>}</div>}</div>;
}

function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    const form = new FormData(event.currentTarget);
    try {
      onLogin(
        (
          await api<{ user: User }>("/api/auth/login", {
            method: "POST",
            body: JSON.stringify({
              facilityCode: form.get("facilityCode"),
              email: form.get("email"),
              password: form.get("password"),
            }),
          })
        ).user,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <main className="publicEntry">
      <nav className="publicNav" aria-label="Public navigation">
        <div className="brand dark brandWithWordmark">
          <BrandWordmark />
          <div>
            <strong>Mwein HMIS</strong>
            <small>Connected outpatient care</small>
          </div>
        </div>
        <a href="#sign-in">Staff sign in</a>
      </nav>
      <section className="publicHero">
        <div className="heroCopy">
          <p className="eyebrow">Exceptional care, close to you</p>
          <h1>One calm workspace for every outpatient visit.</h1>
          <p className="heroLead">Mwein connects reception, consultation, laboratory, pharmacy, billing and reporting around one patient journey—so teams spend less time searching and more time caring.</p>
          <div className="heroActions">
            <a className="heroPrimary" href="#sign-in">Open clinical workspace</a>
            <span>Secure · Role-based · Audit-ready</span>
          </div>
          <img className="loginImage" src="/images/mwein-care-hero.webp" width={1672} height={941} fetchPriority="high" alt="Clinician reviewing care information with a patient" />
        </div>
        <aside className="loginVisual" id="sign-in">
          <form className="formCard landingLogin" onSubmit={submit}>
            <div><p className="eyebrow">Secure access</p><h2>Welcome back</h2><p>Sign in with your staff account.</p></div>
            {error && <div className="alert" role="alert">{error}</div>}
            <label>Facility code<input name="facilityCode" defaultValue="MMS" autoComplete="organization" required maxLength={30} /></label>
            <label>Email<input name="email" type="email" autoComplete="username" required /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            <Button type="submit" pending={submitting} pendingLabel="Signing in…">Sign in securely</Button>
            <small className="privacyLine">Authorised facility staff only. All access is recorded.</small>
          </form>
        </aside>
      </section>
      <div className="publicFeatures" aria-label="Platform benefits">
        <article><b>01</b><strong>Follow the patient</strong><span>Clear queues and direct handoffs at every service point.</span></article>
        <article><b>02</b><strong>Work safely</strong><span>Clinical checks, duplicate prevention and traceable actions.</span></article>
        <article><b>03</b><strong>Know the facility</strong><span>Live stock, billing and monthly reporting in one system.</span></article>
      </div>
      <footer className="publicFooter"><span>© {new Date().getFullYear()} Mwein Medical Services</span><span>Built for clear, connected care.</span></footer>
    </main>
  );
}

function PasswordChange({ onChanged }: { onChanged: () => Promise<void> }) {
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    const form = new FormData(event.currentTarget);
    try {
      await api("/api/auth/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword: form.get("currentPassword"), newPassword: form.get("newPassword") }),
      });
      await onChanged();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setSubmitting(false);
    }
  }
  return <main className="login"><form className="formCard" onSubmit={submit}>
    <p className="eyebrow">Account security</p><h1>Choose your permanent password</h1>
    <p>Your administrator issued a temporary password. Replace it before opening patient records.</p>
    {error && <div className="alert" role="alert">{error}</div>}
    <label>Temporary password<input name="currentPassword" type="password" autoComplete="current-password" required /></label>
    <label>New password<input name="newPassword" type="password" autoComplete="new-password" minLength={16} required /></label>
    <small>Use at least 16 characters. Changing it signs out your other sessions.</small>
    <button className="primary" disabled={submitting}>{submitting ? "Changing password…" : "Change password"}</button>
  </form></main>;
}

function Dashboard({
  visits,
  onOpenWorkspace,
  onGovernance,
  user,
  onStart,
  onOpenTask,
  onUpdated,
}: {
  visits: Visit[];
  onOpenWorkspace: (screen: Screen) => void;
  onGovernance: () => void;
  user: User;
  onStart: () => void;
  onOpenTask: (screen: Screen, visitId: string) => void;
  onUpdated: () => Promise<void>;
}) {
  const [taskSearch, setTaskSearch] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [department, setDepartment] = useState<ServicePointCode | "ALL">("ALL");
  const access: Partial<Record<ServicePointCode, { permission: string; screen: Screen; action: string }>> = {
    TRIAGE: user.permissions.includes("triage.write") ? { permission: "triage.write", screen: "triage", action: "Start triage" } : { permission: "vitals.write", screen: "triage", action: "Record vitals" },
    CONSULTATION: { permission: "encounter.write", screen: "consultation", action: "Open consultation" },
    LABORATORY: { permission: "laboratory.write", screen: "diagnostics", action: "Open laboratory" },
    IMAGING: { permission: "imaging.write", screen: "imaging", action: "Open imaging" },
    PHARMACY: { permission: "pharmacy.dispense", screen: "pharmacy", action: "Dispense" },
    BILLING: { permission: "billing.read", screen: "billing", action: "Receive payment" },
  };
  const priorityRank: Record<string, number> = { EMERGENCY: 0, URGENT: 1, PRIORITY: 2, ROUTINE: 3 };
  const tasks = visits.flatMap(visit => activeServiceTasks(visit).map(task => ({ visit, ...task })))
    .filter(item => user.permissions.includes(access[item.point]?.permission || ""))
    .sort((a, b) => priorityRank[a.visit.priority] - priorityRank[b.visit.priority] || b.wait - a.wait);
  const financial = visits.reduce((totals, visit) => {
    const billed = visit.invoice?.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0) || 0;
    const paid = visit.invoice?.payments.filter(item => item.status === "CONFIRMED").reduce((sum, item) => sum + Number(item.amount), 0) || 0;
    const claims = visit.invoice?.claims.filter(item => !["PAID", "REJECTED", "CANCELLED"].includes(item.status)).reduce((sum, item) => sum + Number(item.amount), 0) || 0;
    return { billed: totals.billed + billed, paid: totals.paid + paid, claims: totals.claims + claims };
  }, { billed: 0, paid: 0, claims: 0 });
  const serviceCounts = tasks.reduce<Record<string, number>>((counts, item) => ({ ...counts, [item.point!]: (counts[item.point!] || 0) + 1 }), {});
  const visibleTasks = tasks.filter(({ visit, wait, point }) => (department === "ALL" || point === department) && (!overdueOnly || isWaitingOverdue(visit.priority, wait)) && `${visit.patient.fullName} ${visit.patient.patientNumber} ${visit.visitNumber} ${visit.clinic}`.toLowerCase().includes(taskSearch.trim().toLowerCase()));
  return (
    <>
      <header>
        <div>
          <p className="eyebrow">Mwein · care workspace</p>
          <h1>My work now</h1>
          <p>{rolesSummary(user.roles)} · tasks are ordered by urgency and waiting time.</p>
        </div>
      </header>
      {user.permissions.some(permission => ["patient.create", "visit.create"].includes(permission)) && <section className="card" aria-label="Reception">
        <h2>Reception</h2>
        <div className="actions">
          {user.permissions.includes("patient.create") && <button className="primary" onClick={onStart}>Register patient</button>}
          {user.permissions.includes("visit.create") && <>
            <button className="secondary" onClick={() => onOpenWorkspace("appointments")}>Book appointment</button>
            <button className="secondary" onClick={() => onOpenWorkspace("visit")}>Check in existing patient</button>
          </>}
        </div>
      </section>}
      {(() => {
        const tiles = homeWorkTiles(user.permissions, departmentQueueCounts(visits, user.permissions));
        return tiles.length ? <section className="homeWork" aria-label="My work">
          <h2>My work</h2>
          <p>Choose your area. The number shows how many patients are waiting.</p>
          <div className="homeWorkTiles">{tiles.map(tile => {
            const describedBy = `home-tile-${tile.department}`;
            return <button key={tile.screen} type="button" className="homeWorkTile" data-department={tile.department} aria-label={tile.label} aria-describedby={describedBy} onClick={() => onOpenWorkspace(tile.screen)}>
              <strong aria-hidden="true">{tile.label}</strong>
              <span id={describedBy}>{tile.waiting === undefined ? tile.hint : `${tile.waiting} waiting · ${tile.hint}`}</span>
            </button>;
          })}</div>
        </section> : null;
      })()}
      <div className="metrics">
        <article>
          <small>My open tasks</small>
          <strong>{tasks.length}</strong>
          <span>{new Set(tasks.map(task => task.visit.id)).size} patient{new Set(tasks.map(task => task.visit.id)).size === 1 ? "" : "s"} at your service points</span>
        </article>
        <article>
          <small>Emergency</small>
          <strong>
            {visits.filter((v) => v.priority === "EMERGENCY").length}
          </strong>
          <span>Immediate response required</span>
        </article>
        <article>
          <small>Overdue</small>
          <strong>{tasks.filter(item => isWaitingOverdue(item.visit.priority, item.wait)).length}</strong>
          <span>Needs attention now</span>
        </article>
        <article>
          <small>Facility active</small>
          <strong>{visits.length}</strong>
          <span>Across all service points</span>
        </article>
      </div>
      {user.permissions.includes("admin.dashboard") && <ReadinessSnapshot onOpen={onGovernance} />}
      <section className="dashboardInsights">
        <article className="card"><div className="cardHead"><div><h2>Work by service point</h2><p>Current actionable load for your role.</p></div></div>{Object.keys(serviceCounts).length ? Object.entries(serviceCounts).map(([point, count]) => <div className="summaryLine" key={point}><strong>{point.replaceAll("_", " ")}</strong><span>{count} active</span></div>) : <p>No work waiting.</p>}</article>
        {user.permissions.includes("billing.read") && <article className="card"><div className="cardHead"><div><h2>Active-visit finance</h2><p>Live exposure from currently active patient visits.</p></div></div><div className="summaryLine"><strong>Billed</strong><span>KES {financial.billed.toLocaleString()}</span></div><div className="summaryLine"><strong>Collected</strong><span>KES {financial.paid.toLocaleString()}</span></div><div className="summaryLine"><strong>Patient balance</strong><span>KES {Math.max(0, financial.billed - financial.paid - financial.claims).toLocaleString()}</span></div><div className="summaryLine"><strong>Claims in process</strong><span>KES {financial.claims.toLocaleString()}</span></div></article>}
      </section>
      <section className="card clinicFlow" aria-label="Clinic flow">
        <div className="cardHead">
          <div>
            <h2>Next actions</h2>
            <p>One visit, all active departments. A patient can have more than one task.</p>
          </div>
        </div>
        <div className="flowDepartments" aria-label="Filter by department">
          <button className="flowDepartment" aria-pressed={department === "ALL"} onClick={() => setDepartment("ALL")}><span>All my departments</span><strong>{tasks.length}</strong></button>
          {servicePoints.filter(point => user.permissions.includes(access[point.code]?.permission || "")).map(point => <button key={point.code} className="flowDepartment" aria-pressed={department === point.code} onClick={() => setDepartment(point.code)}><span>{point.label}</span><strong>{serviceCounts[point.code] || 0}</strong></button>)}
        </div>
        <div className="queueTools">
          <label>Find a task<input type="search" value={taskSearch} onChange={event => setTaskSearch(event.target.value)} placeholder="Patient, visit number or clinic" /></label>
          <label className="queueToggle"><input type="checkbox" checked={overdueOnly} onChange={event => setOverdueOnly(event.target.checked)} />Overdue only</label>
          <span role="status">{visibleTasks.length} of {tasks.length} tasks</span>
        </div>
        {visibleTasks.length === 0 ? (
          <div className="empty">
            <strong>{tasks.length ? "No matching tasks" : "Your queue is clear"}</strong>
            <p>{tasks.length ? "Clear the search or overdue filter to see more patients." : "New tasks will appear here when a patient reaches your service point."}</p>
          </div>
        ) : (
          <div className="queue">
            {visibleTasks.map(({ visit: v, point, wait, status }) => { const task = access[point!]; const overdue = isWaitingOverdue(v.priority, wait); return (
              <button className={`row taskRow ${v.priority.toLowerCase()} ${overdue ? "overdue" : ""}`} key={`${v.id}:${point}`} onClick={() => onOpenTask(point === "CONSULTATION" && careServiceForClinic(v.clinic) ? "servicePoints" : task!.screen, v.id)}>
                <span className="dot" />
                <div>
                  <strong>{v.patient.fullName}</strong>
                  <small>
                    {v.patient.patientNumber} · {v.visitNumber} · {v.clinic} · {task!.action}
                  </small>
                </div>
                <span className="flowTaskState">{status === "IN_PROGRESS" ? "In progress" : status === "CALLED" ? "Called" : "Waiting"}</span><b>{v.priority}</b><time>{overdue ? "OVERDUE · " : ""}{wait} min at {servicePoints.find(item => item.code === point)?.label}</time>
              </button>
            );})}
          </div>
        )}
      </section>
      {user.permissions.includes("encounter.write") && <VisitClosurePanel visits={visits} onUpdated={onUpdated} />}
      {user.permissions.includes("patient.create") && user.permissions.includes("patient.read") && <PatientIdentityPanel onUpdated={onUpdated} />}
{user.permissions.includes("visit.read") && <QueueOperationsPanel permissions={user.permissions} onOpenTask={onOpenTask} onUpdated={onUpdated} />}
    </>
  );
}

function PatientContextBar({ visit, permissions, showBalance, canCancel, onClear, onOpen, onCancelled }: {
  permissions: string[];
  visit: Visit;
  showBalance: boolean;
  canCancel: boolean;
  onClear: () => void;
  onOpen: (target: Screen) => void;
  onCancelled: () => Promise<void>;
}) {
  const active = activeServiceTasks(visit);
  const point = active.map(task => servicePoints.find(item => item.code === task.point)?.label).join(" · ") || visit.status.replaceAll("_", " ");
  const pointPermission: Record<ServicePointCode, string> = { TRIAGE: permissions.includes("triage.write") ? "triage.write" : "vitals.write", CONSULTATION: "encounter.write", LABORATORY: "laboratory.write", IMAGING: "imaging.write", PHARMACY: "pharmacy.dispense", BILLING: "billing.read" };
  const targets: Partial<Record<ServicePointCode, Screen>> = { TRIAGE: "triage", CONSULTATION: careServiceForClinic(visit.clinic) ? "servicePoints" : "consultation", LABORATORY: "diagnostics", IMAGING: "imaging", PHARMACY: "pharmacy", BILLING: "billing" };
  const balance = showBalance && visit.invoice ? visit.invoice.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0) - visit.invoice.payments.filter(item => item.status === "CONFIRMED").reduce((sum, item) => sum + Number(item.amount), 0) - discountTotal(visit.invoice.discounts) : 0;
  return <div className="patientContextGroup">
    <aside className="patientContext" aria-label="Current patient context">
      <div><strong>{visit.patient.fullName}</strong><span>{visit.patient.patientNumber} · {visit.visitNumber} · {visit.clinic}</span></div>
      <div><small>Active departments</small><b>{point}</b></div>
      {visit.patient.allergies && <div><small>Allergies</small><b className={visit.patient.allergies.length ? "dangerText" : ""}>{visit.patient.allergies.length ? visit.patient.allergies.map(item => item.substance).join(", ") : "None recorded"}</b></div>}
      {visit.invoice && <div><small>Payment</small><b>{visit.invoice.status}{showBalance ? ` · KES ${Math.max(0, balance).toLocaleString()}` : ""}</b></div>}
      {active.filter(task => permissions.includes(pointPermission[task.point])).map(task => <button key={task.point} className="contextAction" onClick={() => onOpen(targets[task.point]!)}>{active.length === 1 ? "Open current task" : `Open ${servicePoints.find(item => item.code === task.point)?.label}`}</button>)}
      <button className="contextClose" onClick={onClear} aria-label="Clear patient context">×</button>
    </aside>
    {permissions.includes("encounter.write") && <PatientJourney visit={visit} />}
    {canCancel && <VisitCancellationControl key={visit.id} visit={visit} onCancelled={onCancelled} />}
  </div>;
}

function VisitCancellationControl({ visit, onCancelled }: { visit: Visit; onCancelled: () => Promise<void> }) {
  const [reasonCode, setReasonCode] = useState("");
  const [details, setDetails] = useState("");
  const [shaOutcome, setShaOutcome] = useState("");
  const [shaEligibilityReference, setShaEligibilityReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isSha = reasonCode === "SHA_BENEFIT_OR_ELIGIBILITY";
  const emergencySha = isSha && (["URGENT", "EMERGENCY"].includes(visit.priority) || visit.clinic.toLowerCase().includes("emergency") || visit.visitType?.toLowerCase().includes("emergency"));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (emergencySha) return setError("Urgent and emergency care must not be cancelled because of a SHA benefit or eligibility outcome.");
    if (!confirmWorkspaceNavigation()) return;
    setBusy(true);
    try {
      await api(`/api/visits/${visit.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({
          reasonCode,
          details,
          ...(isSha ? { shaOutcome, shaEligibilityReference } : {}),
        }),
      });
      await onCancelled();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The visit could not be cancelled");
    } finally {
      setBusy(false);
    }
  }

  return <details className="visitCancellationPanel">
    <summary>Cancel this visit</summary>
    <form onSubmit={submit}>
      <p>Use this only when care has not been delivered. Completed clinical work, payments, and submitted claims cannot be cancelled here.</p>
      <label>Reason
        <select aria-label="Cancellation reason" required value={reasonCode} onChange={(event) => {
          setReasonCode(event.target.value);
          setShaOutcome("");
          setShaEligibilityReference("");
          setError("");
        }}>
          <option value="">Select a reason</option>
          {visitCancellationReasons.map((reason) => <option key={reason.code} value={reason.code}>{reason.label}</option>)}
        </select>
      </label>
      {isSha && <>
        <div className="shaCareWarning">SHA eligibility and benefit checks must not delay emergency assessment or stabilisation.</div>
        <label>SHA outcome
          <select aria-label="SHA outcome" required value={shaOutcome} onChange={(event) => setShaOutcome(event.target.value)}>
            <option value="">Select the verified outcome</option>
            {shaCancellationOutcomes.map((outcome) => <option key={outcome.code} value={outcome.code}>{outcome.label}</option>)}
          </select>
        </label>
        <label>SHA check / verification reference
          <input aria-label="SHA check / verification reference" required minLength={3} maxLength={120} value={shaEligibilityReference} onChange={(event) => setShaEligibilityReference(event.target.value)} placeholder="Portal, call, or manual verification reference" />
        </label>
      </>}
      <label>Explanation
        <textarea aria-label="Cancellation explanation" required minLength={5} maxLength={500} rows={3} value={details} onChange={(event) => setDetails(event.target.value)} placeholder="Record what happened and any handover or next step" />
      </label>
      {error && <div className="alert">{error}</div>}
      <div className="visitCancellationActions">
        <button type="submit" className="dangerAction" disabled={busy || emergencySha}>{busy ? "Cancelling…" : "Confirm cancellation"}</button>
      </div>
    </form>
  </details>;
}

function PatientRegister({
  onRegistered,
  onStart,
}: {
  onRegistered: (patient: Patient) => void;
  onStart: (patient: Patient) => void;
}) {
  const [patientQuery, setPatientQuery] = useState("");
  const patientSearch = useWorklist<{ patients: Patient[] }>(patientQuery.trim().length >= 2 ? `/api/patients?q=${encodeURIComponent(patientQuery.trim())}` : null, 0, 250);
  const patients = patientSearch.data?.patients || [];
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [registrationMode, setRegistrationMode] = useState("STANDARD");
  function search(value: string) { setPatientQuery(value); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true);
    setError("");
    const body = registrationFormPayload(new FormData(event.currentTarget));
    try {
      onRegistered(
        (
          await api<{ patient: Patient }>("/api/patients", {
            method: "POST",
            body: JSON.stringify(body),
          })
        ).patient,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally { savingRef.current = false; setSaving(false); }
  }
  return (
    <>
      <header>
        <div>
          <p className="eyebrow">Reception</p>
          <h1>Patient registration</h1>
          <p>Search first so the patient is not registered twice. Then check them in.</p>
        </div>
      </header>
      <section className="card search">
        <label>
          Step 1 · Search first: is the patient already registered?
          <input
            value={patientQuery}
            onChange={(e) => search(e.target.value)}
            placeholder="Name, patient number, phone, National ID or SHA number"
          />
        </label>
        {patientSearch.loading && <p role="status">Searching patients…</p>}
        {patientSearch.error && <p role="alert">{patientSearch.error}</p>}
        {patientQuery.trim().length >= 2 && !patientSearch.loading && !patientSearch.error && !patients.length && <p className="registrationHint">No match. Register the patient below.</p>}
        {patients.map((p) => (
          <button
            className="patientResult"
            key={p.id}
            onClick={() => onStart(p)}
          >
            <div>
              <strong>{p.fullName}</strong>
              <small>
                {p.patientNumber} · {patientClinicalGroup(p).label}
              </small>
            </div>
            <span>Check in patient →</span>
          </button>
        ))}
      </section>
      <form className="card registrationForm" aria-label="Patient registration" onSubmit={submit}>
        <header className="registrationHeading"><div>
          <h2>Step 2 · Register a new patient</h2>
          <p>Fill the fields marked *. The rest can be added later.</p>
        </div>
        <label>Who is giving the details?
          <select name="registrationMode" value={registrationMode} onChange={(event) => setRegistrationMode(event.target.value)}>
            <option value="STANDARD">The patient</option>
            <option value="GUARDIAN_ASSISTED">A parent, guardian or helper</option>
            <option value="EMERGENCY_UNKNOWN">Emergency: patient cannot be identified</option>
          </select>
        </label>
        </header>
        {error && <div className="alert" role="alert">{error}</div>}
        {registrationMode === "EMERGENCY_UNKNOWN" && <div className="wide notice">Leave unknown details blank. Do not guess a name, age, phone or consent. Update the record as soon as it is safe.</div>}
        <fieldset className="registrationSection"><legend>Name</legend>
        <div className="registrationFields registrationNames">
        <label>First name {registrationMode !== "EMERGENCY_UNKNOWN" ? "*" : ""}<input name="givenName" required={registrationMode !== "EMERGENCY_UNKNOWN"} autoComplete="given-name" /></label>
        <label>Middle name<input name="middleName" autoComplete="additional-name" /></label>
        <label>Surname {registrationMode !== "EMERGENCY_UNKNOWN" ? "*" : ""}<input name="familyName" required={registrationMode !== "EMERGENCY_UNKNOWN"} autoComplete="family-name" /></label>
        </div>
        </fieldset>
        <fieldset className="registrationSection"><legend>Age, sex and phone</legend>
        <div className="registrationFields registrationDemographics">
        <label>
          Estimated age
          <input name="estimatedAgeYears" type="number" min="0" max="120" inputMode="numeric" placeholder="Years, if no date of birth" />
        </label>
        <label>
          Date of birth
          <input name="dateOfBirth" type="date" />
        </label>
        <label>
          Sex at birth {registrationMode === "EMERGENCY_UNKNOWN" ? "" : "*"}
          <select name="sexAtBirth" required={registrationMode !== "EMERGENCY_UNKNOWN"} defaultValue="">
            <option value="" disabled>
              Select
            </option>
            <option value="FEMALE">Female</option>
            <option value="MALE">Male</option>
            <option value="INTERSEX">Intersex</option>
            <option value="UNKNOWN">Not known</option>
          </select>
        </label>
        <label>
          {registrationMode === "GUARDIAN_ASSISTED" ? "Representative phone *" : `Phone ${registrationMode === "EMERGENCY_UNKNOWN" ? "" : "*"}`}<input name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="07… or +254…" required={registrationMode !== "EMERGENCY_UNKNOWN"} />
        </label>
        </div>
        </fieldset>
        {registrationMode === "GUARDIAN_ASSISTED" && <fieldset className="registrationSection"><legend>Parent, guardian or helper</legend><div className="registrationFields">
          <label>Representative name *<input name="representativeName" required /></label>
          <label>Relationship *<input name="representativeRelationship" required placeholder="Parent, guardian, spouse…" /></label>
        </div></fieldset>}
        <fieldset className="registrationSection"><legend>Where the patient lives</legend>
        <div className="registrationFields registrationLocation">
        <label>
          County {registrationMode !== "EMERGENCY_UNKNOWN" ? "*" : ""}<input name="county" required={registrationMode !== "EMERGENCY_UNKNOWN"} />
        </label>
        <label>
          Subcounty {registrationMode !== "EMERGENCY_UNKNOWN" ? "*" : ""}<input name="subcounty" required={registrationMode !== "EMERGENCY_UNKNOWN"} />
        </label>
        </div>
        </fieldset>
        <fieldset className="registrationSection"><legend>SHA cover</legend>
        <div className="registrationFields registrationSha">
        <label>SHA number<input name="shaNumber" aria-describedby="registration-sha-hint" /></label>
        <p id="registration-sha-hint" className="registrationHint">Ask every patient. Leave blank if they have none.</p>
        </div>
        </fieldset>
        <details className="registrationSection registrationMore">
          <summary>More details (optional): National ID, language, ward, village</summary>
          <div className="registrationFields registrationVillage">
            <label>National ID<input name="nationalId" inputMode="numeric" /></label>
            <label>Preferred language<select name="preferredLanguage"><option>English</option><option>Kiswahili</option></select></label>
          </div>
          <div className="registrationFields registrationVillage">
            <label>Ward<input name="ward" /></label>
            <label>Village<input name="village" /></label>
          </div>
        </details>
        {registrationMode === "EMERGENCY_UNKNOWN" && <label className="wide">Emergency registration reason *<textarea name="emergencyReason" required minLength={5} placeholder="Why the patient cannot be identified or give consent now" /></label>}
        <input type="hidden" name="noticeVersion" value="MWEIN-PRIVACY-2026-01" />
        <input type="hidden" name="lawfulBasis" value={registrationMode === "EMERGENCY_UNKNOWN" ? "VITAL_INTERESTS" : "CONSENT"} />
        <fieldset className="registrationSection"><legend>Patient agreement {registrationMode === "EMERGENCY_UNKNOWN" ? "(when possible)" : "(ask the patient)"}</legend><div className="registrationConsents">
          <label>
            <input name="treatmentConsent" type="checkbox" required={registrationMode !== "EMERGENCY_UNKNOWN"} /> Consent
            to treatment {registrationMode !== "EMERGENCY_UNKNOWN" ? "*" : ""}
          </label>
          <label>
            <input name="electronicRecordConsent" type="checkbox" required={registrationMode !== "EMERGENCY_UNKNOWN"} />{" "}
            Consent to electronic record {registrationMode !== "EMERGENCY_UNKNOWN" ? "*" : ""}
          </label>
          <label>
            <input name="messagingConsent" type="checkbox" /> Consent to
            appointment messages
          </label>
        </div></fieldset>
        <div className="registrationActions"><button className="primary" disabled={saving}>{saving ? "Registering patient…" : "Register patient and continue"}</button></div>
      </form>
    </>
  );
}

type ExistingVisit = Pick<Visit, "id" | "visitNumber" | "clinic" | "status">;

function StartVisit({
  patient,
  appointment,
  fromConsultation = false,
  onCreated,
  onExisting,
}: {
  patient: Patient | null;
  appointment?: { id: string; clinic: string } | null;
  fromConsultation?: boolean;
  onCreated: (visit: Visit) => void | Promise<void>;
  onExisting: (visit: ExistingVisit) => void | Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(patient);
  const search = useWorklist<{ patients: Patient[] }>(!chosen && query.trim().length >= 2 ? `/api/patients?q=${encodeURIComponent(query.trim())}` : null, 0, 250);
  const matches = search.data?.patients || [];
  const [clinic, setClinic] = useState(appointment?.clinic || "Outpatient");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // Closed clinics leave the list; names the registry does not know stay, as before.
  const registry = useWorklist<{ clinics: { checkInName: string | null; active: boolean }[] }>("/api/clinics");
  const checkInClinics = appointmentClinics.filter(name => name === appointment?.clinic || !registry.data || registry.data.clinics.every(item => item.checkInName !== name) || registry.data.clinics.some(item => item.checkInName === name && item.active));
  const attempt = useRef<{ body: string } | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [confirmedVisit, setConfirmedVisit] = useState<Visit | null>(null);
  const [existingVisit, setExistingVisit] = useState<ExistingVisit | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!chosen) return setError("Select a patient first");
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true); setError("");
    let saved = confirmedVisit;
    try {
      if (!saved) {
        if (!attempt.current) {
          const f = new FormData(event.currentTarget);
          const destinationClinic = appointment?.clinic || clinic;
          attempt.current = { body: JSON.stringify({
              idempotencyKey: crypto.randomUUID(),
              patientId: chosen.id,
              appointmentId: appointment?.id,
              clinic: destinationClinic,
              priority:
                f.get("visitType") === "EMERGENCY" ? "EMERGENCY" : "ROUTINE",
              visitType: appointment ? "APPOINTMENT" : f.get("visitType"),
              ancEvidence: destinationClinic === "ANC" ? {
                result: f.get("ancResult"),
                method: f.get("ancMethod"),
                testedAt: f.get("ancTestedAt"),
                evidenceReference: f.get("ancEvidenceReference"),
                consentConfirmed: f.get("ancConsentConfirmed") === "on",
              } : undefined,
              coverage: coverageFromForm(f),
          }) };
        }
        saved = (await api<{ visit: Visit }>("/api/visits", { method: "POST", body: attempt.current.body })).visit;
        setConfirmedVisit(saved); setUncertain(false);
      }
      await onCreated(saved);
    } catch (e) {
      if (saved) {
        setError(`Check-in saved as ${saved.visitNumber}. Continue to refresh the worklist; this will not create another visit.`);
      } else if (!(e instanceof ApiRequestError) || e.status === 0 || e.status >= 500) {
        setUncertain(true);
        setError("Check-in confirmation is unavailable. The request may have been saved. Retry the same check-in to confirm it safely.");
      } else {
        const existing = (e.details as { activeVisit?: ExistingVisit } | undefined)?.activeVisit;
        if (uncertain && !existing) {
          // A failed retry cannot disprove that the original request committed.
          setError(`${e.message} The earlier check-in is still unconfirmed. Retry the same check-in to confirm its outcome.`);
          return;
        }
        attempt.current = null; setUncertain(false);
        setExistingVisit(existing || null);
        setError(e.message);
      }
    } finally { savingRef.current = false; setSaving(false); }
  }
  return (
    <>
      <header>
        <div>
          <p className="eyebrow">{fromConsultation ? "Consultation room" : "Reception"}</p>
          <h1>Patient check-in</h1>
          <p>Choose the clinic and how the patient arrived, then press Check in patient.</p>
        </div>
      </header>
      <form className="card" onSubmit={submit}>
        {error && <div className="alert" role="alert">{error}</div>}
        {existingVisit && <div className="alert" role="status"><strong>{existingVisit.visitNumber} · {existingVisit.clinic} · {existingVisit.status.replaceAll("_", " ")}</strong><p>Continue the existing visit to keep its queue and invoice together.</p><button type="button" className="secondary" disabled={saving} onClick={async () => { if (savingRef.current) return; savingRef.current = true; setSaving(true); try { await onExisting(existingVisit); } catch (reason) { setError((reason as Error).message); } finally { savingRef.current = false; setSaving(false); } }}>Open existing visit</button></div>}
        <fieldset className="dataForm worklistFieldset" disabled={saving || uncertain || Boolean(confirmedVisit)}>
        {chosen ? (
          <div className="patientBanner wide">
            <div>
              <strong>{chosen.fullName}</strong>
              <span>
                {chosen.patientNumber} · {patientClinicalGroup(chosen).label}
              </span>
            </div>
            <button type="button" disabled={saving || Boolean(appointment)} onClick={() => { setChosen(null); setQuery(""); setExistingVisit(null); setError(""); }}>
              Change patient
            </button>
          </div>
        ) : (
          <label className="wide">
            Search patient *
            <input
              placeholder="Name, patient number, phone, National ID or SHA number"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
            {search.loading && <span role="status">Searching patients…</span>}
            {search.error && <span role="alert">{search.error}</span>}
            {matches.map((p) => (
              <button
                type="button"
                className="patientResult"
                onClick={() => {
                  setChosen(p);
                  setQuery("");
                }}
                key={p.id}
              >
                <strong>{p.fullName}</strong>
                <span>{p.patientNumber}</span>
              </button>
            ))}
          </label>
        )}
        <label>
          Clinic *
          <select name="clinic" value={appointment?.clinic || clinic} onChange={(event) => setClinic(event.target.value)} disabled={Boolean(appointment)}>
            {checkInClinics.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <fieldset className="arrivalChoices wide" disabled={Boolean(appointment)}>
          <legend>Arrival type *</legend>
          {([["WALK_IN", "Walk-in", "Came without booking"], ["APPOINTMENT", "Appointment", "Has a booking"], ["EMERGENCY", "Emergency", "Needs care now"]] as const).map(([value, label, hint]) => (
            <label key={value} className={`arrivalChoice ${value === "EMERGENCY" ? "emergencyChoice" : ""}`}>
              <input type="radio" name="visitType" value={value} defaultChecked={value === (appointment ? "APPOINTMENT" : "WALK_IN")} />
              <span><strong>{label}</strong><small>{hint}</small></span>
            </label>
          ))}
        </fieldset>
        {(appointment?.clinic || clinic) === "ANC" && <fieldset className="coverageItems wide ancAdmission">
          <legend>ANC pregnancy confirmation</legend>
          <p>Routine ANC needs a positive pregnancy test on record. If the test is negative, pending or not done, send the patient for pregnancy confirmation or general assessment instead. Emergencies go straight to Emergency.</p>
          <label>Pregnancy-test result *<select name="ancResult" defaultValue="" required><option value="">Select result</option><option value="POSITIVE">Positive</option><option value="NEGATIVE">Negative</option><option value="PENDING">Pending</option><option value="NOT_TESTED">Not tested</option></select></label>
          <label>Confirmation source *<select name="ancMethod" defaultValue="" required><option value="">Select source</option><option value="FACILITY_LAB">Facility laboratory</option><option value="EXTERNAL_LAB">External laboratory</option></select></label>
          <label>Test date *<input name="ancTestedAt" type="date" max={new Date().toISOString().slice(0, 10)} required /></label>
          <label>Result or accession reference *<input name="ancEvidenceReference" minLength={3} maxLength={160} required placeholder="Laboratory accession or retained result reference" /></label>
          <label className="wide"><input name="ancConsentConfirmed" type="checkbox" required /> The patient gave informed consent to record this pregnancy-test evidence.</label>
          {chosen && patientClinicalGroup(chosen).age !== null && patientClinicalGroup(chosen).age! < 15 && <div className="alert wide"><strong>Confidential safeguarding review required.</strong> Do not ask the patient to justify the pregnancy at reception and do not deny ANC. A clinician must provide a private, non-judgemental safeguarding assessment.</div>}
        </fieldset>}
        {chosen && <PayerCoverageFields key={chosen.id} shaNumber={chosen.identifiers?.find(identifier => identifier.type === "SHA")?.value} />}
        <div className="privacyNotice wide">
          <strong>Privacy</strong>
          <span>Do not ask about symptoms here. The clinician will ask in private.</span>
        </div>
        </fieldset>
        <button className="primary" disabled={saving || !chosen || Boolean(existingVisit)}>{saving ? "Confirming check-in…" : confirmedVisit ? "Continue to worklist" : uncertain ? "Retry same check-in" : "Check in patient"}</button>
      </form>
    </>
  );
}

