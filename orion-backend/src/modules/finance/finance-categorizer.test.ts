import { describe, expect, it } from "vitest";
import { classifyFinanceConcept, normalizeFinanceConcept } from "./finance-categorizer.js";

describe("finance categorization", () => {
  it("normalizes accents, transaction labels, and numeric terminal identifiers", () => {
    expect(normalizeFinanceConcept("COMPRA TARJETA MERCADONA 0042")).toBe("mercadona");
    expect(normalizeFinanceConcept("PAGO CONTACTLESS CAFÉ 123")).toBe("cafe");
  });

  it("classifies common concepts with explicit confidence", () => {
    expect(classifyFinanceConcept("COMPRA MERCADONA 0042")).toEqual({
      category: "Alimentación",
      confidence: 0.92,
      source: "pattern",
    });
  });

  it("learns an exact normalized concept only from a supplied user rule", () => {
    const rules = [{ normalizedConcept: "cafe central", category: "Alimentación" }];
    expect(classifyFinanceConcept("PAGO CAFÉ CENTRAL 123", rules)).toMatchObject({
      category: "Alimentación",
      confidence: 1,
      source: "learned",
    });
  });

  it("does not guess an unknown category", () => {
    expect(classifyFinanceConcept("CONCEPTO SIN IDENTIFICAR")).toMatchObject({
      category: null,
      confidence: 0,
      source: "unknown",
    });
  });
});
