"use client";

import { useEffect, useRef, useState } from "react";
import { type PublicMasterData } from "@/lib/api/masterdata";
import {
  previewMergeTickets,
  type MergeTicketsPreview,
  type ReviewerTicketSummary,
} from "@/lib/api/reviewer";
import { reviewerErrorIs, reviewerErrorMessage } from "../liveReviewer";

import type { useMergeForm } from "./useMergeForm";
import type { useMergeSlots } from "./useMergeSlots";

type MergeForm = ReturnType<typeof useMergeForm>;

export function isPairConflictError(cause: unknown) {
  return (
    reviewerErrorIs(cause, "TICKET_IS_FINAL") ||
    reviewerErrorIs(cause, "SEPARATION_OF_DUTIES_VIOLATION") ||
    reviewerErrorIs(cause, "NOT_FOUND")
  );
}

function isBlockingPreviewError(cause: unknown) {
  return (
    isPairConflictError(cause) ||
    reviewerErrorIs(cause, "UNAUTHENTICATED") ||
    reviewerErrorIs(cause, "FORBIDDEN") ||
    reviewerErrorIs(cause, "ADMIN_NON_OPERATIONAL") ||
    reviewerErrorIs(cause, "VALIDATION_ERROR")
  );
}

export function useMergePreview({
  pairKey,
  readyPair,
  source,
  target,
  masterData,
  handlePairConflict,
  clearConflict,
  acceptPreview,
}: {
  pairKey: string;
  readyPair: boolean;
  source: ReviewerTicketSummary | undefined;
  target: ReviewerTicketSummary | undefined;
  masterData: PublicMasterData | undefined;
  handlePairConflict: ReturnType<typeof useMergeSlots>["handlePairConflict"];
  clearConflict: () => void;
  acceptPreview: MergeForm["acceptPreview"];
}) {
  const [previewState, setPreviewState] = useState<{
    key: string;
    nonce: number;
    status: "ready" | "error";
    data?: MergeTicketsPreview;
    error?: string;
    aiUnavailable?: boolean;
  }>();
  const [previewNonce, setPreviewNonce] = useState(0);

  const latestContextRef = useRef<{
    source?: ReviewerTicketSummary;
    target?: ReviewerTicketSummary;
    masterData?: PublicMasterData;
    acceptPreview: MergeForm["acceptPreview"];
  }>({ acceptPreview });

  const sourceId = source?.id ?? "";
  const targetId = target?.id ?? "";
  const hasMasterData = Boolean(masterData);

  useEffect(() => {
    latestContextRef.current = { source, target, masterData, acceptPreview };
  }, [source, target, masterData, acceptPreview]);

  useEffect(() => {
    if (!pairKey || !sourceId || !targetId || !hasMasterData) return;

    const controller = new AbortController();
    void previewMergeTickets(
      { sourceTicketId: sourceId, targetTicketId: targetId },
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        const {
          source: src,
          target: tgt,
          masterData: md,
          acceptPreview,
        } = latestContextRef.current;
        setPreviewState({ key: pairKey, nonce: previewNonce, status: "ready", data });
        if (!src || !tgt || !md) return;
        acceptPreview(pairKey, data, src, tgt, md);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        const blocking = isBlockingPreviewError(cause);
        setPreviewState({
          key: pairKey,
          nonce: previewNonce,
          status: "error",
          error: reviewerErrorMessage(cause),
          aiUnavailable: !blocking,
        });
        if (isPairConflictError(cause)) {
          const { source: src, target: tgt } = latestContextRef.current;
          handlePairConflict(cause, src, tgt);
        }
      });

    return () => controller.abort();
  }, [pairKey, sourceId, targetId, hasMasterData, previewNonce, handlePairConflict]);

  const currentPreview = (function currentPreview() {
    if (previewState?.key === pairKey && previewState?.nonce === previewNonce) return previewState;
    if (readyPair) return { key: pairKey, nonce: previewNonce, status: "loading" as const };
    return { key: "", nonce: previewNonce, status: "idle" as const };
  })();
  const blockingPreviewError = currentPreview.status === "error" && !currentPreview.aiUnavailable;

  function retryPreview(resetConflict: boolean) {
    if (resetConflict) clearConflict();
    setPreviewNonce((n) => n + 1);
  }

  return { currentPreview, blockingPreviewError, retryPreview };
}
