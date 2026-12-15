import type { SeverityPolicy } from "@/lib/api/aiPolicy";

export const POLICY_PRESETS: { id: string; label: string; policy: SeverityPolicy }[] = [
  {
    id: "balanced",
    label: "สมดุล (ค่าเริ่มต้น)",
    policy: {
      weights: { safetyRisk: 0.4, operationalImpact: 0.25, affectedScope: 0.2, urgency: 0.15 },
      thresholds: { medium: 0.8, high: 1.6, critical: 2.35 },
      safetyOverride: true,
    },
  },
  {
    id: "safety-first",
    label: "เน้นความปลอดภัยสูง",
    policy: {
      weights: { safetyRisk: 0.55, operationalImpact: 0.2, affectedScope: 0.15, urgency: 0.1 },
      thresholds: { medium: 0.7, high: 1.45, critical: 2.15 },
      safetyOverride: true,
    },
  },
  {
    id: "operational",
    label: "เน้นผลกระทบการใช้งาน",
    policy: {
      weights: { safetyRisk: 0.25, operationalImpact: 0.4, affectedScope: 0.2, urgency: 0.15 },
      thresholds: { medium: 0.75, high: 1.55, critical: 2.3 },
      safetyOverride: true,
    },
  },
];

function validateWeights(w: SeverityPolicy["weights"]): string | null {
  const values = [w.safetyRisk, w.operationalImpact, w.affectedScope, w.urgency];
  if (values.some((v) => !Number.isFinite(v) || v < 0)) {
    return "น้ำหนักปัจจัยต้องเป็นตัวเลขที่ไม่ติดลบ";
  }
  if (values.reduce((acc, v) => acc + v, 0) <= 0) {
    return "ผลรวมน้ำหนักปัจจัยต้องมากกว่า 0";
  }
  return null;
}

function validateThresholds(t: SeverityPolicy["thresholds"]): string | null {
  const valid =
    [t.medium, t.high, t.critical].every(Number.isFinite) &&
    0 < t.medium &&
    t.medium < t.high &&
    t.high < t.critical &&
    t.critical <= 3.0;
  return valid ? null : "เกณฑ์คะแนนต้องเรียงลำดับ 0 < Medium < High < Critical ≤ 3.0";
}

const FACTOR_KEYS = ["safetyRisk", "operationalImpact", "affectedScope", "urgency"] as const;
const SCORE_KEYS = ["0", "1", "2", "3"] as const;

function validateFactorGuide(g: SeverityPolicy["factorGuide"]): string | null {
  if (!g) return null;
  for (const fk of FACTOR_KEYS) {
    const scores = g[fk];
    if (!scores) continue;
    for (const sk of SCORE_KEYS) {
      const val = scores[sk];
      if (val !== undefined && val.trim().length > 400) {
        return "คำอธิบายเกณฑ์ปัจจัยย่อยต้องไม่เกิน 400 ตัวอักษร";
      }
    }
  }
  return null;
}

function validateDepartmentRec(policy: SeverityPolicy): string | null {
  const minConf = policy.departmentMinConfidence ?? 0.45;
  if (!Number.isFinite(minConf) || minConf < 0 || minConf > 1) {
    return "เกณฑ์ความมั่นใจขั้นต่ำของหน่วยงานรองต้องอยู่ระหว่าง 0.00 ถึง 1.00";
  }
  const maxDepts = policy.maxRecommendedDepartments ?? 3;
  if (!Number.isInteger(maxDepts) || maxDepts < 1 || maxDepts > 10) {
    return "จำนวนหน่วยงานที่แนะนำสูงสุดต้องเป็นจำนวนเต็มระหว่าง 1 ถึง 10";
  }
  return null;
}

export function validateDraft(policy: SeverityPolicy): string | null {
  return (
    validateWeights(policy.weights) ??
    validateThresholds(policy.thresholds) ??
    validateFactorGuide(policy.factorGuide) ??
    validateDepartmentRec(policy)
  );
}

const eqNum = (x: number, y: number) => Math.abs(x - y) < 0.0001;

function factorGuidesEqual(
  a?: SeverityPolicy["factorGuide"],
  b?: SeverityPolicy["factorGuide"],
): boolean {
  return FACTOR_KEYS.every((fk) =>
    SCORE_KEYS.every((sk) => (a?.[fk]?.[sk] ?? "").trim() === (b?.[fk]?.[sk] ?? "").trim()),
  );
}

function weightsEqual(a: SeverityPolicy["weights"], b: SeverityPolicy["weights"]): boolean {
  const keys = ["safetyRisk", "operationalImpact", "affectedScope", "urgency"] as const;
  return keys.every((k) => eqNum(a[k], b[k]));
}

function thresholdsEqual(
  a: SeverityPolicy["thresholds"],
  b: SeverityPolicy["thresholds"],
): boolean {
  const keys = ["medium", "high", "critical"] as const;
  return keys.every((k) => eqNum(a[k], b[k]));
}

function deptRecEqual(a: SeverityPolicy, b: SeverityPolicy): boolean {
  return (
    eqNum(a.departmentMinConfidence ?? 0.45, b.departmentMinConfidence ?? 0.45) &&
    (a.maxRecommendedDepartments ?? 3) === (b.maxRecommendedDepartments ?? 3)
  );
}

export function policiesEqual(a: SeverityPolicy, b: SeverityPolicy): boolean {
  return [
    weightsEqual(a.weights, b.weights),
    thresholdsEqual(a.thresholds, b.thresholds),
    a.safetyOverride === b.safetyOverride,
    factorGuidesEqual(a.factorGuide, b.factorGuide),
    deptRecEqual(a, b),
  ].every(Boolean);
}
