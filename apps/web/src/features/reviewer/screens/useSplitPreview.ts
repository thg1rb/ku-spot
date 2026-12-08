import { useEffect, useRef, useState, type RefObject } from "react";
import { ApiError } from "@/lib/api/client";
import {
  previewSplitReviewerTicket,
  type ReviewerTicketDetail,
  type SplitPreview,
} from "@/lib/api/reviewer";
import { reviewerErrorIs, reviewerErrorMessage } from "../liveReviewer";
const sourceConflictCodes = [
  "NOT_FOUND",
  "TICKET_IS_FINAL",
  "SEPARATION_OF_DUTIES_VIOLATION",
  "LAST_REPORT_REMAINING_REQUIRED",
  "VALIDATION_ERROR",
];

export function isSplitSourceConflict(cause: unknown) {
  return sourceConflictCodes.some((code) => reviewerErrorIs(cause, code));
}

export function useSplitPreview({
  ticket,
  selected,
  ready,
  writing,
  resetSource,
  setError,
}: {
  ticket: ReviewerTicketDetail | undefined;
  selected: string[];
  ready: boolean;
  writing: RefObject<boolean>;
  resetSource: () => void;
  setError: (message: string) => void;
}) {
  const [preview, setPreview] = useState<
    { key: string } & (
      | { status: "loading" }
      | { status: "ready"; data: SplitPreview }
      | { status: "error"; unavailable: boolean; message: string }
    )
  >();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const selectionKey = JSON.stringify([ticket?.reevaluationRevision, selected]);
  const currentPreview = preview?.key === selectionKey ? preview : undefined;

  function clearPreview() {
    request.current?.abort();
    setPreview(undefined);
  }

  const canLoad = ready && selected.length > 0 && currentPreview?.status !== "loading";

  async function loadPreview() {
    if (!ticket || writing.current || !canLoad) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPreview({ key: selectionKey, status: "loading" });
    try {
      const data = await previewSplitReviewerTicket(ticket.id, selected, controller.signal);
      if (!controller.signal.aborted) setPreview({ key: selectionKey, status: "ready", data });
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (isSplitSourceConflict(cause)) {
        setError(reviewerErrorMessage(cause));
        clearPreview();
        resetSource();
        return;
      }
      const unavailable =
        !(cause instanceof ApiError) || reviewerErrorIs(cause, "SERVICE_UNAVAILABLE");
      setPreview({
        key: selectionKey,
        status: "error",
        unavailable,
        message: reviewerErrorMessage(cause),
      });
    }
  }

  return { currentPreview, clearPreview, loadPreview };
}
