import { beforeEach, describe, expect, it, vi } from "vitest";
import { linkPncAssessment, pncContextForVisit } from "./pnc-db";

const tx = { pncContact: { findUnique: vi.fn(), create: vi.fn() }, pregnancyEpisode: { findFirst: vi.fn() } };
const input = { facilityId: "facility", visitId: "visit-2", patientId: "mother", data: { reviewType: "Mother postnatal review" } };
const delivery = (contacts: { visitId: string; patientId: string; at: string }[] = []) => ({
  id: "delivery", patientId: "mother", outcomeDate: new Date("2026-11-28"), deliveryMode: "CAESAREAN", deliveryPlace: "THIS_FACILITY", liveBirths: 2, stillbirths: 0,
  patient: { id: "mother", patientNumber: "M-1", fullName: "Synthetic Mother" },
  newborns: [{ newborn: { id: "baby", patientNumber: "B-1", fullName: "Synthetic Baby" } }],
  pncContacts: contacts.map(item => ({ visitId: item.visitId, patientId: item.patientId, visit: { arrivedAt: new Date(item.at) } })),
});

beforeEach(() => vi.resetAllMocks());

describe("linking a postnatal assessment to its delivery", () => {
  it("links the mother's postnatal review to her latest delivery in the facility", async () => {
    tx.pncContact.findUnique.mockResolvedValue(null);
    tx.pregnancyEpisode.findFirst.mockResolvedValue(delivery());
    expect(await linkPncAssessment(tx as any, input)).toBe("delivery");
    expect(tx.pregnancyEpisode.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { facilityId: "facility", outcome: "DELIVERED", OR: [{ patientId: "mother" }, { newborns: { some: { newbornPatientId: "mother" } } }] },
      orderBy: [{ outcomeDate: "desc" }, { id: "asc" }],
    }));
    expect(tx.pncContact.create).toHaveBeenCalledWith({ data: { episodeId: "delivery", visitId: "visit-2", patientId: "mother" } });
  });
  it("does not link a child welfare visit, a patient with no delivery here, or the same visit twice", async () => {
    expect(await linkPncAssessment(tx as any, { ...input, data: { reviewType: "Child welfare visit" } })).toBeNull();
    expect(tx.pncContact.findUnique).not.toHaveBeenCalled();
    tx.pncContact.findUnique.mockResolvedValue(null);
    tx.pregnancyEpisode.findFirst.mockResolvedValue(null);
    expect(await linkPncAssessment(tx as any, input)).toBeNull();
    tx.pncContact.findUnique.mockResolvedValue({ episodeId: "delivery" });
    expect(await linkPncAssessment(tx as any, input)).toBe("delivery");
    expect(tx.pncContact.create).not.toHaveBeenCalled();
  });
});

describe("postnatal context for the visit", () => {
  it("numbers each patient's own postnatal contacts and names the role", async () => {
    tx.pncContact.findUnique.mockResolvedValue({ episode: delivery([
      { visitId: "visit-2", patientId: "baby", at: "2026-12-05T07:00:00Z" },
      { visitId: "visit-1", patientId: "baby", at: "2026-11-30T07:00:00Z" },
      { visitId: "visit-m", patientId: "mother", at: "2026-11-30T07:00:00Z" },
    ]) });
    expect(await pncContextForVisit(tx as any, "facility", "visit-2", "baby", "2026-12-06")).toMatchObject({
      role: "NEWBORN", contactNumber: 2, contactCount: 2, deliveryDate: "2026-11-28", daysSinceDelivery: 8, mother: { id: "mother" },
    });
  });
});
