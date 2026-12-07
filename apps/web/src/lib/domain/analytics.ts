import { trimUnicodeWhitespace } from "@/lib/domain/text";
import type {
  FeedbackAggregate,
  FeedbackDimensionKey,
  FeedbackOperationalDimensionKey,
  FeedbackReasonCode,
  FeedbackReasons,
  FeedbackSubmission,
  FeedbackVerdict,
} from "../../types/domain";

export const feedbackDimensions: Record<FeedbackDimensionKey, string> = {
  speed: "ความรวดเร็วในการดำเนินการ",
  quality: "คุณภาพและความเรียบร้อยของการแก้ไข",
  communication: "ความชัดเจนในการสื่อสารและอัปเดตสถานะ",
  overall: "ความพึงพอใจโดยรวม",
};
export const feedbackKeys = Object.keys(feedbackDimensions) as FeedbackDimensionKey[];
export const feedbackReasonCatalog = {
  speed: {
    SLOW_REVIEW: "รอตรวจสอบเรื่องนาน",
    SLOW_START: "รอหน่วยงานเริ่มดำเนินการช้า",
    SLOW_RESOLUTION: "ใช้เวลาดำเนินการแก้ไขนาน",
    OTHER: "อื่นๆ",
  },
  quality: {
    NOT_FIXED: "ปัญหายังคงอยู่ / ยังใช้งานไม่ได้",
    UNTIDY_OR_UNSAFE: "แก้ไขแล้ว แต่งานไม่เรียบร้อย / ไม่ปลอดภัย",
    WRONG_LOCATION_OR_SCOPE: "แก้ไขผิดจุด / ไม่ตรงกับเรื่องที่แจ้ง",
    RECURRING_ISSUE: "กลับมาเกิดซ้ำหลังแก้ไขเสร็จ",
    OTHER: "อื่นๆ",
  },
  communication: {
    LACK_OF_UPDATES: "อัปเดตความคืบหน้าระหว่างดำเนินการน้อย",
    UNCLEAR_SUMMARY: "คำอธิบายผลการแก้ไขไม่ชัดเจน",
    INSUFFICIENT_EVIDENCE: "ไม่มีรูปหรือรูปหลักฐานหลังแก้ไขไม่ชัดเจน",
    UNCLEAR_THREAD_COMMUNICATION: "การสื่อสารช่วงขอข้อมูลเพิ่มเติมไม่ชัดเจน",
    OTHER: "อื่นๆ",
  },
} as const satisfies {
  [K in FeedbackOperationalDimensionKey]: Record<FeedbackReasons[K][number], string>;
};

export const operationalFeedbackKeys = ["speed", "quality", "communication"] as const;

function reasonCodes<K extends FeedbackOperationalDimensionKey>(dimension: K) {
  return Object.keys(feedbackReasonCatalog[dimension]) as FeedbackReasons[K];
}

export function emptyFeedbackReasons(): FeedbackReasons {
  return { speed: [], quality: [], communication: [] };
}

export function toggleFeedbackReason<K extends FeedbackOperationalDimensionKey>(
  reasons: FeedbackReasons,
  dimension: K,
  code: FeedbackReasons[K][number],
): FeedbackReasons {
  const selected: readonly FeedbackReasonCode[] = reasons[dimension];
  return {
    ...reasons,
    [dimension]: selected.includes(code)
      ? selected.filter((item) => item !== code)
      : [...selected, code],
  };
}

export function normalizeFeedback(
  ratings: Partial<FeedbackSubmission["ratings"]>,
  reasons: Partial<FeedbackReasons> = {},
  comment?: string | null,
) {
  const speed = ratings.speed;
  const quality = ratings.quality;
  const communication = ratings.communication;
  const overall = ratings.overall;
  function validVerdict(value: unknown): value is FeedbackVerdict {
    return value === "SATISFIED" || value === "DISSATISFIED";
  }
  if (
    !validVerdict(speed) ||
    !validVerdict(quality) ||
    !validVerdict(communication) ||
    !validVerdict(overall)
  )
    return null;
  const normalizedReasons = emptyFeedbackReasons();
  function validateDimension<K extends FeedbackOperationalDimensionKey>(key: K) {
    const selected = reasons[key] ?? [];
    if (ratings[key] === "SATISFIED") return selected.length === 0;
    const allowed: readonly FeedbackReasonCode[] = reasonCodes(key);
    if (selected.length === 0 || selected.some((code) => !allowed.includes(code))) return false;
    const selectedCodes: readonly FeedbackReasonCode[] = selected;
    normalizedReasons[key] = reasonCodes(key).filter((code) =>
      selectedCodes.includes(code),
    ) as FeedbackReasons[K];
    return true;
  }
  if (!operationalFeedbackKeys.every(validateDimension)) return null;
  const text = trimUnicodeWhitespace(comment ?? "") || null;
  if (text && (text.includes("\0") || Array.from(text).length > 2000)) return null;
  return {
    ratings: { speed, quality, communication, overall },
    reasons: normalizedReasons,
    comment: text,
  };
}

export function feedbackSummary(submissions: readonly FeedbackSubmission[]): FeedbackAggregate {
  const count = submissions.length;
  const dimension = (key: FeedbackDimensionKey) => {
    const satisfiedCount = submissions.filter((item) => item.ratings[key] === "SATISFIED").length;
    return {
      satisfiedCount,
      dissatisfiedCount: count - satisfiedCount,
      satisfactionRate: count ? (100 * satisfiedCount) / count : null,
    };
  };
  const overall = dimension("overall");
  return {
    count,
    satisfiedCount: overall.satisfiedCount,
    satisfactionRate: overall.satisfactionRate,
    dimensions: {
      speed: dimension("speed"),
      quality: dimension("quality"),
      communication: dimension("communication"),
      overall,
    },
  };
}

export function formatSatisfactionRate(rate: number | null) {
  return rate === null ? "—" : `${Math.round(rate)}%`;
}

export function formatSatisfactionSample(summary: FeedbackAggregate) {
  return summary.count === 0
    ? "—"
    : `${formatSatisfactionRate(summary.satisfactionRate)} (${summary.satisfiedCount}/${summary.count} ผู้ประเมิน)`;
}
