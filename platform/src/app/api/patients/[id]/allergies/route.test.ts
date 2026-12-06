import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ requireAnyPermission: vi.fn() }));
vi.mock("@/lib/audit", () => ({ appendAudit: vi.fn() }));
vi.mock("@/lib/disclosure-audit", () => ({ recordDisclosure: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { patient: { findFirst: vi.fn() }, $transaction: vi.fn() } }));

import { requireAnyPermission } from "@/lib/auth";
import { appendAudit } from "@/lib/audit";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { db } from "@/lib/db";
import { ALLERGY_MANAGE_PERMISSIONS, ALLERGY_READ_PERMISSIONS, ALLERGY_RECORD_PERMISSIONS } from "@/lib/allergies";
import { GET, POST } from "./route";
import { PATCH } from "./[allergyId]/route";
import { PUT } from "./status/route";

const user = { id: "nurse", facilityId: "facility-a", sessionId: "session-a" };
const params = { params: Promise.resolve({ id: "patient-1" }) };
const allergy = { substance: "Amoxicillin", category: "DRUG", severity: "SEVERE", verification: "CONFIRMED", reaction: "Hives" };
const post = (body: object) => POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), params);
let tx: any;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireAnyPermission).mockResolvedValue(user as any);
  tx = {
    patient: { findFirst: vi.fn(), update: vi.fn() },
    allergy: { create: vi.fn().mockImplementation(async ({ data }: any) => ({ id: "allergy-1", ...data })), findFirst: vi.fn(), update: vi.fn(), count: vi.fn() },
  };
  vi.mocked(db.$transaction).mockImplementation(async (work: any) => work(tx));
});

describe("allergy record API", () => {
  it("uses the documented permission sets", async () => {
    vi.mocked(db.patient.findFirst).mockResolvedValue({ id: "patient-1", allergyStatus: "NOT_RECORDED", allergies: [] } as any);
    await GET(new Request("http://localhost/x"), params);
    expect(requireAnyPermission).toHaveBeenLastCalledWith(ALLERGY_READ_PERMISSIONS);
    tx.patient.findFirst.mockResolvedValue({ id: "patient-1", allergyStatus: "NOT_RECORDED", allergies: [] });
    await post(allergy);
    expect(requireAnyPermission).toHaveBeenLastCalledWith(ALLERGY_RECORD_PERMISSIONS);
    await PUT(new Request("http://localhost/x", { method: "PUT", body: "{}" }), params);
    expect(requireAnyPermission).toHaveBeenLastCalledWith(ALLERGY_MANAGE_PERMISSIONS);
  });
  it("returns active allergies and history, scoped to the facility, and audits the read", async () => {
    vi.mocked(db.patient.findFirst).mockResolvedValue({ id: "patient-1", allergyStatus: "ALLERGIES_RECORDED", allergyStatusReviewedAt: null, allergyStatusReviewedBy: null, allergies: [{ id: "a", active: true }, { id: "b", active: false }] } as any);
    const response = await GET(new Request("http://localhost/x"), params);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.active.map((item: any) => item.id)).toEqual(["a"]);
    expect(body.history.map((item: any) => item.id)).toEqual(["b"]);
    expect(vi.mocked(db.patient.findFirst).mock.calls[0][0]).toMatchObject({ where: { id: "patient-1", facilityId: "facility-a" } });
    expect(recordDisclosure).toHaveBeenCalledWith(user, "PATIENT_ALLERGIES", ["patient-1", "a", "b"]);
    expect(response.headers.get("cache-control")).toContain("no-store");
  });
  it("returns 404 for a patient in another facility without disclosing", async () => {
    vi.mocked(db.patient.findFirst).mockResolvedValue(null);
    expect((await GET(new Request("http://localhost/x"), params)).status).toBe(404);
    expect(recordDisclosure).not.toHaveBeenCalled();
  });
  it("records an allergy, marks allergies recorded and audits without substance text", async () => {
    tx.patient.findFirst.mockResolvedValue({ id: "patient-1", allergyStatus: "NOT_RECORDED", allergies: [] });
    const response = await post(allergy);
    expect(response.status).toBe(201);
    expect(tx.patient.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ allergyStatus: "ALLERGIES_RECORDED", allergyStatusReviewedById: "nurse" }) }));
    expect(tx.allergy.create.mock.calls[0][0].data).toMatchObject({ patientId: "patient-1", substance: "Amoxicillin", recordedById: "nurse" });
    expect(appendAudit).toHaveBeenCalledWith(tx, expect.objectContaining({ action: "PATIENT_ALLERGY_RECORDED", afterHash: "DRUG:SEVERE:CONFIRMED" }));
    expect(JSON.stringify(vi.mocked(appendAudit).mock.calls)).not.toContain("Amoxicillin");
  });
  it("supersedes a no-known-allergies assertion with an audit event", async () => {
    tx.patient.findFirst.mockResolvedValue({ id: "patient-1", allergyStatus: "NO_KNOWN_ALLERGIES", allergies: [] });
    expect((await post(allergy)).status).toBe(201);
    expect(appendAudit).toHaveBeenCalledWith(tx, expect.objectContaining({ action: "PATIENT_NO_KNOWN_ALLERGIES_SUPERSEDED" }));
    expect(tx.patient.update.mock.invocationCallOrder[0]).toBeLessThan(tx.allergy.create.mock.invocationCallOrder[0]);
  });
  it("refuses a duplicate active allergy", async () => {
    tx.patient.findFirst.mockResolvedValue({ id: "patient-1", allergyStatus: "ALLERGIES_RECORDED", allergies: [{ substance: "amoxicillin " }] });
    expect((await post(allergy)).status).toBe(409);
    expect(tx.allergy.create).not.toHaveBeenCalled();
  });
  it("rejects incomplete input before any write", async () => {
    expect((await post({ substance: "Amoxicillin" })).status).toBe(422);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("ending an allergy", () => {
  const patch = (body: object) => PATCH(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "patient-1", allergyId: "allergy-1" }) });
  it("ends with reason and returns the patient to not recorded when none remain", async () => {
    tx.allergy.findFirst.mockResolvedValue({ id: "allergy-1", active: true });
    tx.allergy.count.mockResolvedValue(0);
    const response = await patch({ reason: "ENTERED_IN_ERROR", note: "Recorded on the wrong patient" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ended: "allergy-1", status: "NOT_RECORDED" });
    expect(tx.allergy.findFirst.mock.calls[0][0].where).toMatchObject({ id: "allergy-1", patientId: "patient-1", patient: { facilityId: "facility-a" } });
    expect(tx.allergy.update.mock.calls[0][0].data).toMatchObject({ active: false, endedById: "nurse", endReason: "ENTERED_IN_ERROR" });
    expect(tx.patient.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ allergyStatus: "NOT_RECORDED" }) }));
    expect(vi.mocked(appendAudit).mock.calls.map(call => call[1].action)).toEqual(["PATIENT_ALLERGY_ENDED", "PATIENT_ALLERGY_STATUS_RESET"]);
  });
  it("keeps allergies recorded while others remain", async () => {
    tx.allergy.findFirst.mockResolvedValue({ id: "allergy-1", active: true });
    tx.allergy.count.mockResolvedValue(1);
    expect(await (await patch({ reason: "RESOLVED", note: "Tolerated a full course in 2026" })).json()).toEqual({ ended: "allergy-1", status: "ALLERGIES_RECORDED" });
    expect(tx.patient.update).not.toHaveBeenCalled();
  });
  it("refuses to end twice, or without a note", async () => {
    tx.allergy.findFirst.mockResolvedValue({ id: "allergy-1", active: false });
    expect((await patch({ reason: "RESOLVED", note: "Tolerated a full course" })).status).toBe(409);
    expect((await patch({ reason: "RESOLVED" })).status).toBe(422);
  });
  it("returns 404 for an allergy outside the facility", async () => {
    tx.allergy.findFirst.mockResolvedValue(null);
    expect((await patch({ reason: "RESOLVED", note: "Tolerated a full course" })).status).toBe(404);
  });
});

describe("no known allergies", () => {
  const put = () => PUT(new Request("http://localhost/x", { method: "PUT", body: JSON.stringify({ status: "NO_KNOWN_ALLERGIES" }) }), params);
  it("records an attributed assertion", async () => {
    tx.patient.findFirst.mockResolvedValue({ id: "patient-1", allergyStatus: "NOT_RECORDED", _count: { allergies: 0 } });
    expect((await put()).status).toBe(200);
    expect(tx.patient.update.mock.calls[0][0].data).toMatchObject({ allergyStatus: "NO_KNOWN_ALLERGIES", allergyStatusReviewedById: "nurse" });
    expect(appendAudit).toHaveBeenCalledWith(tx, expect.objectContaining({ action: "PATIENT_NO_KNOWN_ALLERGIES_RECORDED" }));
  });
  it("refuses while an allergy is active", async () => {
    tx.patient.findFirst.mockResolvedValue({ id: "patient-1", allergyStatus: "ALLERGIES_RECORDED", _count: { allergies: 2 } });
    expect((await put()).status).toBe(409);
    expect(tx.patient.update).not.toHaveBeenCalled();
  });
  it("is denied to staff without clinical permission", async () => {
    vi.mocked(requireAnyPermission).mockRejectedValue(Object.assign(new Error("Permission denied"), { status: 403 }));
    expect((await put()).status).toBe(403);
  });
});
