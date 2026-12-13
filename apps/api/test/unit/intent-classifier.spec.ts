import { describe, expect, it } from "vitest";
import { classifyIntent } from "../../src/keywords/intent-classifier.js";

describe("classifyIntent", () => {
  it("detects transactional intent from ready-to-buy signals", () => {
    const result = classifyIntent("buy wireless headphones online");
    expect(result.intent).toBe("TRANSACTIONAL");
    expect(result.signals).toContain("buy");
    expect(result.confidence).toBeGreaterThanOrEqual(0.85);
    expect(result.rationale.length).toBeGreaterThan(20);
  });

  it("detects transactional pricing language", () => {
    expect(classifyIntent("seo audit pricing").intent).toBe("TRANSACTIONAL");
  });

  it("detects commercial intent from evaluation signals", () => {
    expect(classifyIntent("best seo tools 2026").intent).toBe("COMMERCIAL");
    expect(classifyIntent("CRM alternatives").intent).toBe("COMMERCIAL");
  });

  it("detects navigational intent from access signals", () => {
    expect(classifyIntent("github login").intent).toBe("NAVIGATIONAL");
    expect(classifyIntent("example official download").intent).toBe("NAVIGATIONAL");
  });

  it("detects informational intent from question/learning signals", () => {
    expect(classifyIntent("how to fix broken links").intent).toBe("INFORMATIONAL");
    expect(classifyIntent("seo audit checklist").intent).toBe("INFORMATIONAL");
  });

  it("transactional signals win over commercial ones", () => {
    // "buy the best ..." contains both buy (transactional) and best (commercial).
    expect(classifyIntent("buy the best laptop").intent).toBe("TRANSACTIONAL");
  });

  it("defaults to informational with low confidence when no signals match", () => {
    const result = classifyIntent("modern furniture trends");
    expect(result.intent).toBe("INFORMATIONAL");
    expect(result.confidence).toBeLessThan(0.7);
    expect(result.signals).toEqual([]);
    expect(result.rationale).toContain("defaulted");
  });
});
