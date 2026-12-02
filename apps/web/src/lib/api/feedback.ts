import type { FeedbackAggregate, FeedbackReasons, FeedbackSubmission } from "@/types/domain";
import { apiFetch } from "./client";

export type { FeedbackAggregate } from "@/types/domain";
export type FeedbackInput = {
  ratings: FeedbackSubmission["ratings"];
  reasons?: Partial<FeedbackReasons>;
  comment?: string | null;
};
export type TicketFeedback = Pick<FeedbackSubmission, "ratings" | "reasons" | "comment"> & {
  id: string;
  ticketId: string;
  createdAt: string;
  updatedAt: string;
};

export function submitTicketFeedback(ticketId: string, input: FeedbackInput) {
  return apiFetch<{ submission: TicketFeedback; aggregate: FeedbackAggregate }>(
    `/tickets/${encodeURIComponent(ticketId)}/feedback`,
    { method: "POST", body: JSON.stringify(input) },
  );
}
