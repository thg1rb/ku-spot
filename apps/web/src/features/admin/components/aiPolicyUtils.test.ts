import { describe, expect, it } from "vitest";
import { policiesEqual, validateDraft } from "@/features/admin/components/aiPolicyUtils";
import type { SeverityPolicy } from "@/lib/api/aiPolicy";

const basePolicy: SeverityPolicy = {
  weights: { safetyRisk: 0.4, operationalImpact: 0.25, affectedScope: 0.2, urgency: 0.15 },
  thresholds: { medium: 0.8, high: 1.6, critical: 2.35 },
  safetyOverride: true,
  departmentMinConfidence: 0.45,
  maxRecommendedDepartments: 3,
};

describe("aiPolicyUtils factorGuide", () => {
  it("accepts valid factorGuide entries up to 400 characters", () => {
    const policy: SeverityPolicy = {
      ...basePolicy,
      factorGuide: {
        safetyRisk: { "3": "ไฟฟ้าลัดวงจรหรือมีประกายไฟ" },
        urgency: { "2": "ต้องแก้ไขภายในวันเดียวกัน" },
      },
    };
    expect(validateDraft(policy)).toBeNull();
  });

  it("rejects factorGuide score descriptions over 400 characters", () => {
    const policy: SeverityPolicy = {
      ...basePolicy,
      factorGuide: {
        operationalImpact: { "2": "ก".repeat(401) },
      },
    };
    expect(validateDraft(policy)).toContain("400");
  });

  it("compares factorGuide values ignoring surrounding whitespace", () => {
    const a: SeverityPolicy = {
      ...basePolicy,
      factorGuide: { safetyRisk: { "3": "  ไฟรั่ว  " } },
    };
    const b: SeverityPolicy = {
      ...basePolicy,
      factorGuide: { safetyRisk: { "3": "ไฟรั่ว", "0": "   " } },
    };
    expect(policiesEqual(a, b)).toBe(true);
  });
});
