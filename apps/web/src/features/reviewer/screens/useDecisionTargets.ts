"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getReviewerTicket,
  listReviewerTickets,
  type ReviewerQueueItem,
  type ReviewerTicketSummary,
} from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";

import { type RecommendedTarget } from "./EligibleReviewTargets";

export function useDecisionTargets(
  report: ReviewerQueueItem,
  completedAI: ReviewerQueueItem["latestAiRun"],
  mode: string,
) {
  const similarCandidates = useMemo(
    () => [...(completedAI?.similarCandidates ?? [])].sort((a, b) => b.similarity - a.similarity),
    [completedAI],
  );
  const candidateIdsParam = useMemo(
    () =>
      similarCandidates
        .map((item) => item.ticketId)
        .filter(Boolean)
        .slice(0, 10)
        .join(","),
    [similarCandidates],
  );
  const [manualTarget, setManualTarget] = useState<ReviewerTicketSummary>();
  const [unavailableTargets, setUnavailableTargets] = useState<string[]>([]);

  useEffect(() => {
    const clearSelection = () => {
      setManualTarget(undefined);
    };
    window.addEventListener("pagehide", clearSelection);
    return () => {
      window.removeEventListener("pagehide", clearSelection);
      clearSelection();
    };
  }, []);
  const aiCandidates = useApiResource(
    useCallback(
      (signal: AbortSignal) =>
        candidateIdsParam
          ? listReviewerTickets({ ids: candidateIdsParam, page: 1, pageSize: 25 }, signal).then(
              (page) => page.items,
            )
          : Promise.resolve([]),
      [candidateIdsParam],
    ),
  );
  const recommendedTargets = useMemo<RecommendedTarget[]>(() => {
    if (aiCandidates.result.status !== "ready") return [];
    const byId = new Map(aiCandidates.result.value.map((item) => [item.id, item]));
    const out: RecommendedTarget[] = [];
    for (const candidate of similarCandidates) {
      const ticket = byId.get(candidate.ticketId);
      if (
        !ticket ||
        ticket.isSelfReported ||
        !isActiveTicket(ticket.status) ||
        unavailableTargets.includes(ticket.id)
      ) {
        continue;
      }
      out.push({ ticket, similarity: candidate.similarity });
    }
    return out;
  }, [aiCandidates.result, similarCandidates, unavailableTargets]);
  const topMatchedTicket = useMemo(() => {
    if (completedAI?.matchDecision !== "MATCHED" || !completedAI.candidateTicketId)
      return undefined;
    return recommendedTargets.find((item) => item.ticket.id === completedAI.candidateTicketId)
      ?.ticket;
  }, [completedAI, recommendedTargets]);
  const hintNumber = report.requestedTargetTicketNumber;
  const hint = useApiResource(
    useCallback(
      (signal: AbortSignal) =>
        hintNumber ? getReviewerTicket(hintNumber, signal) : Promise.resolve(null),
      [hintNumber],
    ),
    mode === "existing" && !!hintNumber,
  );
  const selected =
    manualTarget && !unavailableTargets.includes(manualTarget.id) ? manualTarget : undefined;
  const [targetRefresh, setTargetRefresh] = useState(0);
  function toggleTarget(ticket: ReviewerTicketSummary) {
    setManualTarget((current) => (current?.id === ticket.id ? undefined : ticket));
  }

  function reloadTargets() {
    if (selected) setUnavailableTargets((ids) => [...ids, selected.id]);
    setManualTarget(undefined);
    if (hintNumber) hint.reload();
    if (candidateIdsParam) aiCandidates.reload();
    setTargetRefresh((version) => version + 1);
  }
  return {
    selected,
    topMatchedTicket,
    setManualTarget,
    targetRefresh,
    aiCandidates,
    recommendedTargets,
    hint,
    unavailableTargets,
    toggleTarget,
    reloadTargets,
  };
}
