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

export function validateDraft(policy: SeverityPolicy): string | null {
  const w = policy.weights;
  const values = [w.safetyRisk, w.operationalImpact, w.affectedScope, w.urgency];
  if (values.some((v) => !Number.isFinite(v) || v < 0)) {
    return "น้ำหนักปัจจัยต้องเป็นตัวเลขที่ไม่ติดลบ";
  }
  if (values.reduce((acc, v) => acc + v, 0) <= 0) {
    return "ผลรวมน้ำหนักปัจจัยต้องมากกว่า 0";
  }
  const t = policy.thresholds;
  if (
    !Number.isFinite(t.medium) ||
    !Number.isFinite(t.high) ||
    !Number.isFinite(t.critical) ||
    !(0 < t.medium && t.medium < t.high && t.high < t.critical && t.critical <= 3.0)
  ) {
    return "เกณฑ์คะแนนต้องเรียงลำดับ 0 < Medium < High < Critical ≤ 3.0";
  }
  const r = policy.rubric;
  if (r) {
    const tooLong = [r.low, r.medium, r.high, r.critical].some(
      (v) => v !== undefined && v.trim().length > 400,
    );
    if (tooLong) {
      return "คำอธิบายเกณฑ์ความรุนแรง (Rubric) ต้องไม่เกิน 400 ตัวอักษร";
    }
  }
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

function normalizeRubricField(value?: string): string {
  return (value ?? "").trim();
}

export function policiesEqual(a: SeverityPolicy, b: SeverityPolicy): boolean {
  const eq = (x: number, y: number) => Math.abs(x - y) < 0.0001;
  return (
    eq(a.weights.safetyRisk, b.weights.safetyRisk) &&
    eq(a.weights.operationalImpact, b.weights.operationalImpact) &&
    eq(a.weights.affectedScope, b.weights.affectedScope) &&
    eq(a.weights.urgency, b.weights.urgency) &&
    eq(a.thresholds.medium, b.thresholds.medium) &&
    eq(a.thresholds.high, b.thresholds.high) &&
    eq(a.thresholds.critical, b.thresholds.critical) &&
    a.safetyOverride === b.safetyOverride &&
    normalizeRubricField(a.rubric?.low) === normalizeRubricField(b.rubric?.low) &&
    normalizeRubricField(a.rubric?.medium) === normalizeRubricField(b.rubric?.medium) &&
    normalizeRubricField(a.rubric?.high) === normalizeRubricField(b.rubric?.high) &&
    normalizeRubricField(a.rubric?.critical) === normalizeRubricField(b.rubric?.critical) &&
    eq(a.departmentMinConfidence ?? 0.45, b.departmentMinConfidence ?? 0.45) &&
    (a.maxRecommendedDepartments ?? 3) === (b.maxRecommendedDepartments ?? 3)
  );
}
