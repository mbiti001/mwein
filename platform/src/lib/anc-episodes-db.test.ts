import { beforeEach, describe, expect, it, vi } from "vitest";
import { ancEpisodeForVisit, linkAncAssessment } from "./anc-episodes-db";

const tx = {
  ancContact: { findUnique: vi.fn(), create: vi.fn() },
  pregnancyEpisode: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
};
const base = { facilityId: "facility", visitId: "visit-2", patientId: "patient", userId: "user", today: "2026-12-06" };
const data = { gravida: "2", para: "1", lmp: "2026-06-01", edd: "2027-03-08", datingMethod: "LNMP" };

beforeEach(() => {
  vi.resetAllMocks();
  tx.pregnancyEpisode.create.mockResolvedValue({ id: "new-episode" });
});

describe("linking an ANC assessment to its pregnancy", () => {
  it("registers a new pregnancy at the first ANC assessment", async () => {
    tx.ancContact.findUnique.mockResolvedValue(null);
    tx.pregnancyEpisode.findFirst.mockResolvedValue(null);
    expect(await linkAncAssessment(tx as any, { ...base, data })).toEqual({ episodeId: "new-episode", registered: true });
    expect(tx.pregnancyEpisode.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { facilityId: "facility", patientId: "patient", status: "ACTIVE", source: "ANC" } }));
    expect(tx.pregnancyEpisode.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ facilityId: "facility", openedVisitId: "visit-2", gravida: 2, para: 1, estimatedDeliveryDate: new Date("2027-03-08") }) }));
    expect(tx.ancContact.create).toHaveBeenCalledWith({ data: { episodeId: "new-episode", visitId: "visit-2" } });
  });
  it("adds a later visit to the open pregnancy without changing its registration", async () => {
    tx.ancContact.findUnique.mockResolvedValue(null);
    tx.pregnancyEpisode.findFirst.mockResolvedValue({ id: "open", estimatedDeliveryDate: new Date("2027-03-08") });
    expect(await linkAncAssessment(tx as any, { ...base, data: { ...data, gravida: "4", para: "2" } })).toEqual({ episodeId: "open", registered: false });
    expect(tx.pregnancyEpisode.update).not.toHaveBeenCalled();
    expect(tx.pregnancyEpisode.create).not.toHaveBeenCalled();
    expect(tx.ancContact.create).toHaveBeenCalledWith({ data: { episodeId: "open", visitId: "visit-2" } });
  });
  it("refreshes the registration only from the opening visit", async () => {
    tx.ancContact.findUnique.mockResolvedValue({ episode: { id: "open", status: "ACTIVE", openedVisitId: "visit-2" } });
    await linkAncAssessment(tx as any, { ...base, data: { ...data, gravida: "3" } });
    expect(tx.pregnancyEpisode.update).toHaveBeenCalledWith({ where: { id: "open", status: "ACTIVE" }, data: expect.objectContaining({ gravida: 3 }) });
    expect(tx.ancContact.create).not.toHaveBeenCalled();
    vi.resetAllMocks();
    tx.ancContact.findUnique.mockResolvedValue({ episode: { id: "open", status: "ACTIVE", openedVisitId: "visit-1" } });
    await linkAncAssessment(tx as any, { ...base, data });
    expect(tx.pregnancyEpisode.update).not.toHaveBeenCalled();
  });
  it("never edits a closed pregnancy", async () => {
    tx.ancContact.findUnique.mockResolvedValue({ episode: { id: "closed", status: "CLOSED", openedVisitId: "visit-2" } });
    await linkAncAssessment(tx as any, { ...base, data });
    expect(tx.pregnancyEpisode.update).not.toHaveBeenCalled();
  });
  it("asks for the outcome of an overdue pregnancy before registering a new one", async () => {
    tx.ancContact.findUnique.mockResolvedValue(null);
    tx.pregnancyEpisode.findFirst.mockResolvedValue({ id: "old", estimatedDeliveryDate: new Date("2026-09-01") });
    await expect(linkAncAssessment(tx as any, { ...base, data })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Record its outcome/) });
    expect(tx.ancContact.create).not.toHaveBeenCalled();
  });
  it("refuses an assessment that cannot register a pregnancy", async () => {
    await expect(linkAncAssessment(tx as any, { ...base, data: { gravida: "1", para: "1", edd: "2027-03-08" } })).rejects.toMatchObject({ status: 422 });
    expect(tx.ancContact.findUnique).not.toHaveBeenCalled();
  });
});

describe("pregnancy summary for the ANC screen", () => {
  const episode = (contacts: { visitId: string; at: string }[]) => ({
    id: "episode", status: "ACTIVE", openedAt: new Date("2026-08-01T07:00:00Z"), openedVisitId: "visit-1", lastMenstrualPeriod: new Date("2026-06-01"),
    estimatedDeliveryDate: new Date("2027-03-08"), datingMethod: "LNMP", gravida: 2, para: 1, outcome: null, outcomeDate: null,
    contacts: contacts.map(item => ({ visitId: item.visitId, visit: { arrivedAt: new Date(item.at) } })),
  });
  const client = { ancContact: { findUnique: vi.fn() }, pregnancyEpisode: { findFirst: vi.fn() } };
  it("numbers contacts by arrival and shows today's gestation", async () => {
    client.ancContact.findUnique.mockResolvedValue({ episode: episode([{ visitId: "visit-2", at: "2026-10-01T07:00:00Z" }, { visitId: "visit-1", at: "2026-08-01T07:00:00Z" }]) });
    expect(await ancEpisodeForVisit(client as any, "facility", "visit-2", "patient", "2026-12-06")).toMatchObject({ contactNumber: 2, contactCount: 2, openedHere: false, gestationToday: { weeks: 26, days: 6 } });
  });
  it("shows the open pregnancy a new visit will join, scoped to the facility", async () => {
    client.ancContact.findUnique.mockResolvedValue(null);
    client.pregnancyEpisode.findFirst.mockResolvedValue(episode([{ visitId: "visit-1", at: "2026-08-01T07:00:00Z" }]));
    expect(await ancEpisodeForVisit(client as any, "facility", "visit-3", "patient", "2026-12-06")).toMatchObject({ contactNumber: null, contactCount: 1 });
    expect(client.pregnancyEpisode.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { facilityId: "facility", patientId: "patient", status: "ACTIVE", source: "ANC" } }));
  });
});
