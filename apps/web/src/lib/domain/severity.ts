import type { Severity } from "@/types/domain";

type SeverityFactorLevel = 0 | 1 | 2 | 3;
type SeverityFactor = "safetyRisk" | "operationalImpact" | "affectedScope" | "urgency";
export type SeverityFactors = Record<SeverityFactor, SeverityFactorLevel>;
export type PartialSeverityFactors = Partial<SeverityFactors>;

export type SeverityPolicy = {
  weights: Record<SeverityFactor, number>;
  thresholds: { medium: number; high: number; critical: number };
  safetyOverride: boolean;
};

export type SeverityDetails = {
  riskScore: number;
  factors: SeverityFactors;
  safetyOverrideTriggered: boolean;
};

export type SeverityAssessment = SeverityDetails & { policy: SeverityPolicy };

export const DEFAULT_SEVERITY_POLICY: SeverityPolicy = {
  weights: { safetyRisk: 0.4, operationalImpact: 0.25, affectedScope: 0.2, urgency: 0.15 },
  thresholds: { medium: 0.8, high: 1.6, critical: 2.35 },
  safetyOverride: true,
};

export const severityLevels = [0, 1, 2, 3] as const;

export const severityDimensions = [
  {
    key: "safetyRisk",
    title: "ความเสี่ยงด้านความปลอดภัย",
    labels: ["ไม่มี", "เล็กน้อย", "เสี่ยงบาดเจ็บ / เสียหาย", "อันตรายร้ายแรงทันที"],
    guidance: [
      "ชำรุดเล็กน้อยหรือกระทบความสวยงาม",
      "เช่น ทางเดินมืดบางจุด",
      "เช่น พื้นลื่นจากน้ำขังหรือฝาท่อเผยอ",
      "เช่น ไฟรั่วหรือโครงสร้างเสี่ยงถล่ม",
    ],
  },
  {
    key: "operationalImpact",
    title: "ผลกระทบต่อการใช้งาน",
    labels: ["ไม่กระทบ", "กระทบบางส่วน", "กระทบการใช้งานหลัก", "ใช้งานไม่ได้เลย"],
    guidance: [
      "การใช้งานหลักยังปกติ",
      "กระทบความสะดวก แต่มีทางเลือกทดแทน",
      "กระทบการใช้งานหลักของห้องหรือโซนอย่างชัดเจน",
      "ระบบหรือพื้นที่หลักใช้งานไม่ได้ เช่น น้ำไม่ไหลทั้งอาคาร",
    ],
  },
  {
    key: "affectedScope",
    title: "ขอบเขตพื้นที่ / ผู้ได้รับผลกระทบ",
    labels: ["จุดเดียว", "ห้องเดียว", "ทั้งชั้น / หลายห้อง", "ทั้งอาคาร / พื้นที่หลัก"],
    guidance: [
      "จุดเดียวหรืออุปกรณ์ชิ้นเดียว",
      "ห้องเดียวหรือผู้ใช้กลุ่มย่อย",
      "หลายห้องหรือทั้งชั้น",
      "ทั้งอาคาร พื้นที่ส่วนกลางขนาดใหญ่ หรือทางสัญจรหลัก",
    ],
  },
  {
    key: "urgency",
    title: "ความเร่งด่วนในการแก้ไข",
    labels: ["รอตามรอบได้", "ภายในไม่กี่วัน", "ภายในวันนี้", "เร่งด่วนทันที"],
    guidance: [
      "รอตามรอบบำรุงรักษาปกติ",
      "ควรแก้ไขภายในไม่กี่วัน",
      "ควรแก้ไขภายในวันเดียวกัน",
      "ต้องรับทราบหรือกั้นพื้นที่ทันที เพราะปัญหากำลังลุกลามหรืออาจเกิดอุบัติเหตุ",
    ],
  },
] as const;

export function completeSeverityFactors(
  factors: PartialSeverityFactors,
): factors is SeverityFactors {
  return severityDimensions.every(({ key }) =>
    severityLevels.some((level) => level === factors[key]),
  );
}

export function sameSeverityFactors(a: PartialSeverityFactors, b: PartialSeverityFactors) {
  return severityDimensions.every(({ key }) => a[key] === b[key]);
}

export function computeSeverity(
  factors: SeverityFactors,
  policy = DEFAULT_SEVERITY_POLICY,
): SeverityAssessment & { level: Severity } {
  const weights = severityDimensions.map(({ key }) => policy.weights[key]);
  const max = Math.max(...weights);
  let weighted = 0;
  let total = 0;
  severityDimensions.forEach(({ key }, index) => {
    const scaled = weights[index] / max;
    weighted += scaled * factors[key];
    total += scaled;
  });
  const scaledScore = (weighted / total) * 10_000;
  const floor = Math.floor(scaledScore);
  const rounded = scaledScore - floor === 0.5 ? floor + (floor % 2) : Math.round(scaledScore);
  const riskScore = rounded / 10_000;
  const safetyOverrideTriggered = policy.safetyOverride && factors.safetyRisk === 3;
  const { critical, high, medium } = policy.thresholds;
  let level: Severity = "LOW";
  if (safetyOverrideTriggered || riskScore >= critical) level = "CRITICAL";
  else if (riskScore >= high) level = "HIGH";
  else if (riskScore >= medium) level = "MEDIUM";
  return { level, riskScore, factors, safetyOverrideTriggered, policy };
}
