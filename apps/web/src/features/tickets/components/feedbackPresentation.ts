import { ThumbsDown, ThumbsUp } from "lucide-react";
import { feedbackReasonCatalog } from "@/lib/domain/analytics";
import type { FeedbackOperationalDimensionKey, FeedbackReasonCode } from "@/types/domain";

export const verdictOptions = {
  SATISFIED: { label: "พอใจ", icon: ThumbsUp, tone: "success" },
  DISSATISFIED: { label: "ไม่พอใจ", icon: ThumbsDown, tone: "danger" },
} as const;
export function reasonEntries(key: FeedbackOperationalDimensionKey) {
  return Object.entries(feedbackReasonCatalog[key]) as [FeedbackReasonCode, string][];
}
