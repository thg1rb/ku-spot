"use client";

import { useCallback, useId, useMemo, useRef, useState } from "react";
import { EmptyState } from "@/components/shared/EmptyState";
import { TextField } from "@/components/shared/FormControls";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import {
  listReviewerTickets,
  type ReviewerQueueItem,
  type ReviewerTicketSummary,
} from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { SimilarTicketCard } from "../components/SimilarTicketCard";
import {
  ReviewerError,
  reviewerErrorIs,
  reviewerErrorMessage,
  reviewerLocation,
} from "../liveReviewer";

import { ReviewTargetPagination } from "./ReviewTargetPagination";

function aiEmptyMessage(run: ReviewerQueueItem["latestAiRun"]) {
  if (!run) {
    return "ยังไม่มีผลวิเคราะห์ความคล้ายคลึงจาก AI — สามารถค้นหาและเลือกเรื่องที่เปิดอยู่ด้านล่างได้";
  }
  if (run.status === "FAILED") {
    return "AI วิเคราะห์ไม่สำเร็จ — กรุณาค้นหาและเลือกเรื่องที่เปิดอยู่ด้านล่างด้วยตนเอง";
  }
  if (run.status === "PENDING") {
    return "AI กำลังวิเคราะห์ความคล้ายคลึง — คุณสามารถค้นหาและเลือกเรื่องที่เปิดอยู่ด้านล่างได้ทันที";
  }
  return "ไม่พบเรื่องที่เปิดอยู่ที่คล้ายกันตามเกณฑ์ของ AI — หากเป็นปัญหาเดียวกันสามารถค้นหาเพิ่มด้านล่าง";
}

export type RecommendedTarget = {
  ticket: ReviewerTicketSummary;
  similarity: number;
};

const API_PAGE_SIZE = 25;
const CARDS_PER_PAGE = 5;

export function EligibleTargets({
  currentAIRun,
  aiCandidates,
  recommendedTargets,
  hint,
  unavailableTargets,
  selected,
  onSelect,
  disabled,
}: {
  currentAIRun: ReviewerQueueItem["latestAiRun"];
  aiCandidates: ReturnType<typeof useApiResource<ReviewerTicketSummary[]>>;
  recommendedTargets: RecommendedTarget[];
  hint: ReturnType<typeof useApiResource<ReviewerTicketSummary | null>>;
  unavailableTargets: string[];
  selected?: ReviewerTicketSummary;
  onSelect: (ticket: ReviewerTicketSummary) => void;
  disabled: boolean;
}) {
  const model = useEligibleTargets(hint, recommendedTargets, unavailableTargets);
  function card(
    ticket: ReviewerTicketSummary,
    options: { hinted?: boolean; ranking?: { rank: number; similarity: number } } = {},
  ) {
    return (
      <SimilarTicketCard
        key={ticket.id}
        ticket={{ ...ticket, location: reviewerLocation(ticket.location) }}
        href={`/reviewer/tickets/${ticket.ticketNumber}`}
        photo={ticket.thumbnailUrl ? { url: ticket.thumbnailUrl, alt: "" } : undefined}
        category={ticket.categoryName}
        hinted={options.hinted}
        ranking={options.ranking}
        reportCount={ticket.confirmedReportCount}
        selected={selected?.id === ticket.id}
        disabled={disabled}
        onSelect={() => onSelect(ticket)}
      />
    );
  }

  return (
    <div className="grid min-w-0 gap-4">
      <RecommendedReviewTargets
        {...{ aiCandidates, recommendedTargets, currentAIRun, card }}
        requestedID={model.requested?.id}
      />
      <Separator />

      <AllReviewTargets {...{ model, hint, card, disabled }} />
    </div>
  );
}

type TargetProps = Parameters<typeof EligibleTargets>[0];
type TargetCardRenderer = (
  ticket: ReviewerTicketSummary,
  options?: { hinted?: boolean; ranking?: { rank: number; similarity: number } },
) => React.ReactNode;

function useEligibleTargets(
  hint: TargetProps["hint"],
  recommendedTargets: RecommendedTarget[],
  unavailableTargets: string[],
) {
  const allSectionId = useId();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim());
  const [pageState, setPageState] = useState({ key: q, page: 1 });
  const currentPage = pageState.key === q ? pageState.page : 1;
  const listRef = useRef<HTMLUListElement>(null);
  const subPagesPerApiPage = API_PAGE_SIZE / CARDS_PER_PAGE;
  const apiPage = Math.floor((currentPage - 1) / subPagesPerApiPage) + 1;
  const subIndex = (currentPage - 1) % subPagesPerApiPage;
  const targets = useApiResource(
    useCallback(
      (signal: AbortSignal) =>
        listReviewerTickets({ q, page: apiPage, pageSize: API_PAGE_SIZE }, signal),
      [q, apiPage],
    ),
  );
  const page = targets.result.status === "ready" ? targets.result.value : targets.previousValue;
  const hintSelfReported =
    hint.result.status === "error" &&
    reviewerErrorIs(hint.result.error, "SEPARATION_OF_DUTIES_VIOLATION");
  const requested = hint.result.status === "ready" ? hint.result.value : null;
  const recommendedIds = useMemo(
    () => new Set(recommendedTargets.map((item) => item.ticket.id)),
    [recommendedTargets],
  );
  const eligible = filterReviewTargets(
    page?.items ?? [],
    requested,
    recommendedIds,
    unavailableTargets,
    q,
  );
  const matches = eligible.matches.slice(
    subIndex * CARDS_PER_PAGE,
    (subIndex + 1) * CARDS_PER_PAGE,
  );
  const totalItems = page?.pagination.totalItems ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / CARDS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const pageStart = totalItems === 0 ? 0 : (safePage - 1) * CARDS_PER_PAGE + 1;
  const pageEnd = Math.min(totalItems, safePage * CARDS_PER_PAGE);
  const visiblePinned = safePage === 1 ? eligible.pinned : null;
  const goToPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages, nextPage));
    setPageState({ key: q, page: clamped });
    listRef.current?.scrollTo?.({ top: 0 });
  };

  return {
    allSectionId,
    page,
    search,
    setSearch,
    targets,
    requested,
    hintSelfReported,
    visiblePinned,
    matches,
    listRef,
    allFilteredByRecommendation: eligible.allFilteredByRecommendation,
    safePage,
    totalPages,
    pageStart,
    pageEnd,
    totalItems,
    goToPage,
  };
}

function filterReviewTargets(
  items: ReviewerTicketSummary[],
  requested: ReviewerTicketSummary | null,
  recommendedIds: Set<string>,
  unavailableTargets: string[],
  q: string,
) {
  const hideRecommendedInAll = !q;
  const allMatches = items.filter(
    (ticket) =>
      !ticket.isSelfReported &&
      isActiveTicket(ticket.status) &&
      (!hideRecommendedInAll || ticket.id !== requested?.id) &&
      !unavailableTargets.includes(ticket.id) &&
      (!hideRecommendedInAll || !recommendedIds.has(ticket.id)),
  );
  const pinned =
    hideRecommendedInAll &&
    requested &&
    !requested.isSelfReported &&
    isActiveTicket(requested.status) &&
    !unavailableTargets.includes(requested.id) &&
    !recommendedIds.has(requested.id)
      ? requested
      : null;
  const allFilteredByRecommendation =
    hideRecommendedInAll &&
    items.length > 0 &&
    items.every(
      (ticket) =>
        ticket.isSelfReported ||
        !isActiveTicket(ticket.status) ||
        unavailableTargets.includes(ticket.id) ||
        recommendedIds.has(ticket.id),
    );
  return { matches: allMatches, pinned, allFilteredByRecommendation };
}

function RecommendedReviewTargets({
  aiCandidates,
  recommendedTargets,
  currentAIRun,
  card,
  requestedID,
}: Pick<TargetProps, "aiCandidates" | "recommendedTargets" | "currentAIRun"> & {
  card: TargetCardRenderer;
  requestedID?: string;
}) {
  const aiSectionId = useId();
  return (
    <section
      aria-labelledby={aiSectionId}
      className="grid min-w-0 gap-2.5 rounded-lg border border-border bg-muted/35 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <h4 id={aiSectionId} className="text-sm font-semibold">
            เรื่องที่ AI แนะนำ
          </h4>
          <p className="text-xs text-muted-foreground">
            เรียงตามคะแนนความคล้ายจากมากไปน้อย (ไม่นับรวมเรื่องที่ปิดงานแล้ว)
          </p>
        </div>
        {recommendedTargets.length > 0 && (
          <Badge variant="outline" data-tone="neutral" className="tabular-nums">
            {recommendedTargets.length} เรื่อง
          </Badge>
        )}
      </div>
      {aiCandidates.result.status === "loading" && (
        <Skeleton role="status" aria-label="กำลังโหลดเรื่องที่ AI แนะนำ" className="h-24" />
      )}
      {aiCandidates.result.status === "error" && (
        <ReviewerError
          message={`โหลดเรื่องที่ AI แนะนำไม่สำเร็จ · ${reviewerErrorMessage(aiCandidates.result.error)}`}
          retry={aiCandidates.reload}
        />
      )}
      {aiCandidates.result.status !== "loading" &&
        aiCandidates.result.status !== "error" &&
        (recommendedTargets.length > 0 ? (
          <ul className="grid gap-2">
            {recommendedTargets.map(({ ticket, similarity }, index) =>
              card(ticket, {
                hinted: ticket.id === requestedID,
                ranking: { rank: index + 1, similarity },
              }),
            )}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{aiEmptyMessage(currentAIRun)}</p>
        ))}
    </section>
  );
}

function AllReviewTargets({
  model,
  hint,
  card,
  disabled,
}: {
  model: ReturnType<typeof useEligibleTargets>;
  hint: TargetProps["hint"];
  card: TargetCardRenderer;
  disabled: boolean;
}) {
  const {
    allSectionId,
    page,
    search,
    setSearch,
    targets,
    requested,
    hintSelfReported,
    visiblePinned,
    matches,
    listRef,
    allFilteredByRecommendation,
    safePage,
    totalPages,
    pageStart,
    pageEnd,
    totalItems,
    goToPage,
  } = model;
  return (
    <section aria-labelledby={allSectionId} className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <h4 id={allSectionId} className="text-sm font-semibold">
            เรื่องที่เปิดอยู่ทั้งหมด
          </h4>
          <p className="text-xs text-muted-foreground">
            ค้นหาและเลือกจากเรื่องที่เปิดอยู่ทั้งหมดในระบบเพื่อเป็นทางเลือกเพิ่มเติม
          </p>
        </div>
        {page && (
          <Badge variant="outline" data-tone="neutral" className="tabular-nums">
            {page.pagination.totalItems} เรื่อง
          </Badge>
        )}
      </div>
      <TextField label="ค้นหาเรื่องที่เปิดอยู่" value={search} onChange={setSearch} disabled={disabled} />
      <ReviewTargetHint {...{ hint, hintSelfReported, requested }} />
      {targets.result.status === "loading" && (
        <Skeleton role="status" aria-label="กำลังโหลดเรื่อง" className="h-24" />
      )}
      {targets.result.status === "error" && (
        <ReviewerError
          message={reviewerErrorMessage(targets.result.error)}
          retry={targets.reload}
        />
      )}
      <EligibleTargetList
        {...{ visiblePinned, matches, listRef, card, requested, page, allFilteredByRecommendation }}
      />
      {page && totalPages > 1 && (
        <ReviewTargetPagination
          {...{ safePage, totalPages, pageStart, pageEnd, totalItems, disabled, goToPage }}
        />
      )}
    </section>
  );
}

function ReviewTargetHint({
  hint,
  hintSelfReported,
  requested,
}: {
  hint: TargetProps["hint"];
  hintSelfReported: boolean;
  requested: ReviewerTicketSummary | null;
}) {
  return (
    <>
      {hint.result.status === "error" && !hintSelfReported && (
        <ReviewerError
          message={`โหลดเรื่องที่ผู้แจ้งระบุไม่สำเร็จ · ${reviewerErrorMessage(hint.result.error)}`}
          retry={hint.reload}
        />
      )}
      {requested?.status === "RESOLVED" && (
        <p className="text-sm text-muted-foreground">เรื่องที่ผู้แจ้งระบุแก้ไขเสร็จแล้ว ไม่สามารถผูกเพิ่มได้</p>
      )}
      {(hintSelfReported || requested?.isSelfReported) && (
        <p className="text-sm text-muted-foreground">
          คุณเป็นผู้แจ้งในเรื่องนี้ จึงไม่สามารถผูกเข้าเรื่องเดิมได้ตามหลัก Separation of Duties
        </p>
      )}
    </>
  );
}

function EligibleTargetList({
  visiblePinned,
  matches,
  listRef,
  card,
  requested,
  page,
  allFilteredByRecommendation,
}: Pick<
  ReturnType<typeof useEligibleTargets>,
  "visiblePinned" | "matches" | "listRef" | "requested" | "page" | "allFilteredByRecommendation"
> & { card: TargetCardRenderer }) {
  return (
    <>
      {(visiblePinned || matches.length > 0) && (
        <ul
          ref={listRef}
          className="grid max-h-96 gap-2 overflow-y-auto overscroll-contain pr-1 [scrollbar-gutter:stable]"
        >
          {visiblePinned && card(visiblePinned, { hinted: true })}
          {matches.map((ticket) => card(ticket, { hinted: ticket.id === requested?.id }))}
        </ul>
      )}
      {page &&
        !matches.length &&
        !visiblePinned &&
        (allFilteredByRecommendation ? (
          <div className="rounded-lg border border-dashed border-border/80 p-4 text-center text-xs text-muted-foreground">
            เรื่องที่เปิดอยู่ในหน้านี้แสดงอยู่ในส่วน &apos;เรื่องที่ AI แนะนำ&apos; ด้านบนแล้ว
          </div>
        ) : (
          <EmptyState title="ไม่พบเรื่องในหน้านี้ที่คุณสามารถเลือกได้" />
        ))}
    </>
  );
}
