import type { ThreadMessage, TicketStatus } from "@/types/domain";
import { apiFetch } from "./client";

export type PrivateMessage = ThreadMessage & {
  authorUsername: string;
  authorDepartmentName: string | null;
};

export type TicketThread = {
  ticketStatus: TicketStatus;
  canView: boolean;
  canPost: boolean;
  messages: PrivateMessage[];
};

const threadPath = (id: string) => `/tickets/${encodeURIComponent(id)}/thread`;

export function getTicketThread(ticketId: string, signal?: AbortSignal) {
  return apiFetch<TicketThread>(threadPath(ticketId), { signal });
}

export function requestAdditionalInfo(ticketId: string) {
  return apiFetch<{ ticketStatus: "WAITING_INFORMATION"; message: PrivateMessage }>(
    threadPath(ticketId) + "/request-info",
    { method: "POST" },
  );
}

export type ThreadMessageInput = { body?: string; imageIds?: string[] };

export function postThreadMessage(ticketId: string, input: ThreadMessageInput) {
  return apiFetch<PrivateMessage>(threadPath(ticketId) + "/messages", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
