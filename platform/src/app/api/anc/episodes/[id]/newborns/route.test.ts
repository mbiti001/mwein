import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), transaction: vi.fn(), episode: vi.fn(), patient: vi.fn(), create: vi.fn(), relationship: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
import { POST } from "./route";

const id = "11111111-1111-4111-8111-111111111111";
const baby = "22222222-2222-4222-8222-222222222222";
const actor = { id: "clinician", facilityId: "facility-a", sessionId: "s" };
const link = (newbornPatientId = baby) => POST(new Request("https://t", { method: "POST", body: JSON.stringify({ newbornPatientId }) }), { params: Promise.resolve({ id }) });
const delivered = (over: Record<string, unknown> = {}) => ({ id, patientId: "mother", outcome: "DELIVERED", outcomeDate: new Date("2026-12-01"), liveBirths: 2, _count: { newborns: 0 }, ...over });
const newborn = (over: Record<string, unknown> = {}) => ({ id: baby, patientNumber: "B-1", fullName: "Synthetic Baby", dateOfBirth: new Date("2026-12-01"), estimatedAgeYears: 0, birthRecord: null, ...over });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(actor);
  mocks.episode.mockResolvedValue(delivered());
  mocks.patient.mockResolvedValue(newborn());
  mocks.create.mockResolvedValue({ id: "link" });
  mocks.transaction.mockImplementation(async (callback) => callback({
    pregnancyEpisode: { findFirst: mocks.episode }, patient: { findFirst: mocks.patient },
    pregnancyNewborn: { create: mocks.create }, patientRelationship: { upsert: mocks.relationship },
  }));
});

describe("linking a baby's record to its delivery", () => {
  it("needs encounter.write, links within the facility, records the mother-of relationship and audits", async () => {
    const response = await link();
    expect(response.status).toBe(201);
    expect(mocks.permission).toHaveBeenCalledWith("encounter.write");
    expect(mocks.episode).toHaveBeenCalledWith(expect.objectContaining({ where: { id, facilityId: "facility-a" } }));
    expect(mocks.patient).toHaveBeenCalledWith(expect.objectContaining({ where: { id: baby, facilityId: "facility-a", active: true } }));
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: { episodeId: id, newbornPatientId: baby, linkedById: "clinician" } }));
    expect(mocks.relationship).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ patientId: "mother", relatedPatientId: baby, relationship: "MOTHER_OF" }) }));
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "NEWBORN_LINKED_TO_DELIVERY", entityId: "link" }));
  });
  it("returns the existing link on a repeat, even when every live birth is linked", async () => {
    mocks.episode.mockResolvedValue(delivered({ liveBirths: 1, _count: { newborns: 1 } }));
    mocks.patient.mockResolvedValue(newborn({ birthRecord: { episodeId: id } }));
    const response = await link();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ alreadyLinked: true });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each([
    ["a pregnancy not delivered", () => mocks.episode.mockResolvedValue(delivered({ outcome: "PREGNANCY_LOSS" })), 409],
    ["every live birth already linked", () => mocks.episode.mockResolvedValue(delivered({ liveBirths: 1, _count: { newborns: 1 } })), 409],
    ["a baby linked to another delivery", () => mocks.patient.mockResolvedValue(newborn({ birthRecord: { episodeId: "other" } })), 409],
    ["a birth date that does not match", () => mocks.patient.mockResolvedValue(newborn({ dateOfBirth: new Date("2026-10-01") })), 422],
    ["an unknown pregnancy", () => mocks.episode.mockResolvedValue(null), 404],
    ["an unknown baby", () => mocks.patient.mockResolvedValue(null), 404],
  ])("refuses %s", async (_label, arrange, status) => {
    arrange();
    expect((await link()).status).toBe(status);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.relationship).not.toHaveBeenCalled();
  });
  it("refuses linking the mother as her own baby", async () => {
    mocks.episode.mockResolvedValue(delivered({ patientId: baby }));
    expect((await link()).status).toBe(422);
  });
});
