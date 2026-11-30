import type { FeedbackDimensionKey, FeedbackSubmission } from "@/types/domain";
import { apiFetch } from "./client";

export type FeedbackInput = { ratings: FeedbackSubmission["ratings"]; comment?: string | null };
export type TicketFeedback = Required<FeedbackInput> & {
  id: string;
  ticketId: string;
  createdAt: string;
  updatedAt: string;
};

export type FeedbackAggregate = {
  count: number;
  average: number | null;
  dimensions: Record<FeedbackDimensionKey, number | null>;
};

export function upsertTicketFeedback(ticketId: string, input: FeedbackInput) {
  return apiFetch<{ submission: TicketFeedback; aggregate: FeedbackAggregate }>(
    `/tickets/${encodeURIComponent(ticketId)}/feedback`,
    { method: "PUT", body: JSON.stringify(input) },
  );
}
