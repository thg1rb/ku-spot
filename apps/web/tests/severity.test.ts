import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { computeSeverity, type SeverityDetails } from "@/lib/domain/severity";
import type { Severity } from "@/types/domain";

it("matches all 256 Campus Default results shared with Go and Python", () => {
  const cases = JSON.parse(
    readFileSync(
      new URL("../../../contracts/testdata/campus-severity.json", import.meta.url),
      "utf8",
    ),
  ) as (SeverityDetails & { level: Severity })[];
  expect(cases).toHaveLength(256);
  expect(new Set(cases.map(({ factors }) => JSON.stringify(factors))).size).toBe(256);
  for (const expected of cases) {
    expect(computeSeverity(expected.factors)).toMatchObject(expected);
  }
});

it("rounds exact ties to the nearest even four-decimal score", () => {
  const factors = { safetyRisk: 1, operationalImpact: 0, affectedScope: 0, urgency: 0 } as const;
  const { policy } = computeSeverity(factors);
  const weighted = {
    ...policy,
    weights: { safetyRisk: 1, operationalImpact: 31, affectedScope: 0, urgency: 0 },
  };
  expect(computeSeverity(factors, weighted).riskScore.toFixed(4)).toBe("0.0312");
  expect(computeSeverity({ ...factors, safetyRisk: 3 }, weighted).riskScore.toFixed(4)).toBe(
    "0.0938",
  );
});
