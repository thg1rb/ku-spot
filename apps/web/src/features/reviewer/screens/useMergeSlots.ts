"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getReviewerTicket, type ReviewerTicketSummary } from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { reviewerErrorIs, reviewerErrorMessage, validReviewerNumber } from "../liveReviewer";

export type MergeRole = "source" | "target";
export type MergePrefillInput = { initialSource?: string; initialTarget?: string };

export function useMergeSlots(
  { initialSource, initialTarget }: MergePrefillInput,
  clearSubmitError: () => void,
) {
  const [manualSource, setManualSource] = useState<ReviewerTicketSummary | null>();
  const [manualTarget, setManualTarget] = useState<ReviewerTicketSummary | null>();
  const [manualSlot, setManualSlot] = useState<MergeRole>();
  const [refreshKey, setRefreshKey] = useState(0);

  const [pairConflictError, setPairConflictError] = useState("");
  const conflictSeqRef = useRef(0);
  const { prefillValue, prefillError } = useMergePrefill(initialSource, initialTarget, refreshKey);
  const { source, target } = resolveMergeSlots(manualSource, manualTarget, prefillValue);
  const activeSlot: MergeRole = manualSlot ?? (source && !target ? "target" : "source");

  const handlePairConflict = useCallback(
    (cause: unknown, srcTicket?: ReviewerTicketSummary, tgtTicket?: ReviewerTicketSummary) => {
      setPairConflictError(reviewerErrorMessage(cause));
      setRefreshKey((k) => k + 1);
      const seq = ++conflictSeqRef.current;
      const revalidateSlot = async (ticket?: ReviewerTicketSummary) => {
        if (!ticket) return null;
        try {
          const fresh = await getReviewerTicket(ticket.ticketNumber);
          return isActiveTicket(fresh.status) ? fresh : null;
        } catch {
          return null;
        }
      };
      void Promise.all([revalidateSlot(srcTicket), revalidateSlot(tgtTicket)]).then(
        ([freshSrc, freshTgt]) => {
          if (conflictSeqRef.current !== seq) return;
          if (srcTicket) setManualSource(freshSrc);
          if (tgtTicket) setManualTarget(freshTgt);
        },
      );
    },
    [],
  );

  function pickTicket(picked: ReviewerTicketSummary) {
    conflictSeqRef.current += 1;
    setPairConflictError("");
    clearSubmitError();
    if (activeSlot === "source") {
      if (target?.id === picked.id) return;
      setManualSource(picked);
      if (!target) setManualSlot("target");
    } else {
      if (source?.id === picked.id) return;
      setManualTarget(picked);
      if (!source) setManualSlot("source");
    }
  }

  function swapPair() {
    if (!source || !target) return;
    conflictSeqRef.current += 1;
    setPairConflictError("");
    setManualSource(target);
    setManualTarget(source);
    clearSubmitError();
  }

  function clearSlot(slot: MergeRole) {
    conflictSeqRef.current += 1;
    setPairConflictError("");
    if (slot === "source") setManualSource(null);
    else setManualTarget(null);
    setManualSlot(slot);
  }

  return {
    source,
    target,
    activeSlot,
    setManualSlot,
    clearSlot,
    refreshKey,
    pickTicket,
    swapPair,
    pairConflictError,
    prefillError,
    handlePairConflict,
    clearConflict: () => setPairConflictError(""),
  };
}

function useMergePrefill(
  initialSource: string | undefined,
  initialTarget: string | undefined,
  refreshKey: number,
) {
  const loadPrefill = useCallback(
    async (signal: AbortSignal) => {
      const [srcRes, tgtRes] = await Promise.all([
        fetchMergeSlot(initialSource, "ต้นทาง", signal),
        fetchMergeSlot(initialTarget, "ปลายทาง", signal),
      ]);
      return { srcRes, tgtRes };
    },
    [initialSource, initialTarget],
  );

  const prefill = useApiResource(loadPrefill, Boolean(initialSource || initialTarget));
  const { reload: reloadPrefill } = prefill;
  useEffect(() => {
    if (refreshKey > 0 && (initialSource || initialTarget)) reloadPrefill();
  }, [refreshKey, initialSource, initialTarget, reloadPrefill]);
  const prefillValue = prefill.result.status === "ready" ? prefill.result.value : undefined;
  const prefillError = prefillValue
    ? [prefillValue.srcRes.error, prefillValue.tgtRes.error].filter(Boolean).join(" · ")
    : "";

  return { prefillValue, prefillError };
}
async function fetchMergeSlot(num: string | undefined, label: string, signal: AbortSignal) {
  if (!num || !validReviewerNumber(num, "TKT")) return { ticket: undefined, error: "" };
  try {
    const detail = await getReviewerTicket(num, signal);
    if (!isActiveTicket(detail.status)) {
      return {
        ticket: undefined,
        error: `เรื่อง ${num} (${label}) อยู่ในสถานะแก้ไขเสร็จแล้ว ไม่สามารถนำมารวมได้`,
      };
    }
    return { ticket: detail, error: "" };
  } catch (cause) {
    if (reviewerErrorIs(cause, "SEPARATION_OF_DUTIES_VIOLATION")) {
      return {
        ticket: undefined,
        error: `คุณเป็นผู้แจ้งในเรื่อง ${num} จึงไม่สามารถนำมารวมได้ตามหลัก Separation of Duties`,
      };
    }
    return { ticket: undefined, error: reviewerErrorMessage(cause) };
  }
}

function resolveMergeSlots(
  manualSource: ReviewerTicketSummary | null | undefined,
  manualTarget: ReviewerTicketSummary | null | undefined,
  prefillValue: ReturnType<typeof useMergePrefill>["prefillValue"],
) {
  const source = manualSource === null ? undefined : (manualSource ?? prefillValue?.srcRes.ticket);
  const rawPrefillTarget = prefillValue?.tgtRes.ticket;
  const eligiblePrefillTarget =
    rawPrefillTarget && rawPrefillTarget.id !== source?.id ? rawPrefillTarget : undefined;
  const target = manualTarget === null ? undefined : (manualTarget ?? eligiblePrefillTarget);

  return { source, target };
}
