import { describe, expect, it } from "vitest";
import { encounterSections, neighbourSections } from "./EncounterNavigation";

describe("encounter section order", () => {
  it("numbers sections in order and links each to its neighbours", () => {
    expect(neighbourSections("triage")).toMatchObject({ previous: null, next: { id: "history" }, number: 1, total: encounterSections.length });
    expect(neighbourSections("history")).toMatchObject({ previous: { id: "triage" }, next: { id: "background" }, number: 2 });
    expect(neighbourSections("disposition")).toMatchObject({ previous: { id: "diagnosis" }, next: null, number: encounterSections.length });
  });
  it("uses plain section names", () => {
    expect(encounterSections.map(section => section.label)).toEqual(["Triage", "Complaints", "Background history", "Examination", "Tests & results", "Prescription", "Procedures", "Final diagnosis", "Plan & discharge"]);
  });
});
