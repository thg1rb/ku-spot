"use client";

import Link from "next/link";
import { Check, ExternalLink, Target } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { Skeleton } from "@/components/ui/skeleton";
import { getMoveReportCandidates, type ReviewerTicketSummary } from "@/lib/api/reviewer";
import { ApiError } from "@/lib/api/client";
import { useApiResource } from "@/lib/api/useApiResource";
import { MoveTicketLabel, MoveTicketMetadata } from "./MoveTicketCombobox";
import { reviewerErrorMessage } from "../liveReviewer";

type CandidateResult = Awaited<ReturnType<typeof getMoveReportCandidates>>;
type CandidateResource = ReturnType<typeof useApiResource<CandidateResult>>["result"];

export function MoveCandidates({
  outcome,
  candidates,
  targetID,
  sourceConflict,
  busy,
  setTarget,
  reload,
}: {
  outcome: CandidateResource;
  candidates: CandidateResult["candidates"];
  targetID: string | undefined;
  sourceConflict: boolean;
  busy: boolean;
  setTarget: (target: ReviewerTicketSummary | undefined) => void;
  reload: () => void;
}) {
  return (
    <section className="w-full min-w-0 shrink-0 rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-lg border-b border-border bg-muted/35 px-4 py-2.5">
        <h3 className="flex items-center gap-2 font-semibold leading-snug">
          <Target aria-hidden="true" className="size-4 shrink-0 text-primary" />
          เรื่องที่ตรงกับรายงานนี้ · เรียงตามความมั่นใจ
        </h3>
        {outcome.status === "ready" && outcome.value.aiStatus === "COMPLETED" && (
          <Badge variant="outline" className="tabular-nums">
            {candidates.length} เรื่อง
          </Badge>
        )}
      </div>
      {outcome.status === "loading" && (
        <Skeleton role="status" aria-label="กำลังโหลดเรื่องที่แนะนำ" className="m-4 h-24" />
      )}
      {outcome.status === "error" && !sourceConflict && (
        <CandidateFailure error={outcome.error} {...{ busy, reload }} />
      )}
      {outcome.status === "ready" && outcome.value.aiStatus === "UNAVAILABLE" && (
        <p role="status" className="p-4 text-sm leading-relaxed text-muted-foreground">
          ไม่มีข้อมูลความคล้ายจาก AI สำหรับรายงานนี้ สามารถค้นหาและเลือกเรื่องได้จากรายการด้านบน
        </p>
      )}
      {outcome.status === "ready" &&
        outcome.value.aiStatus === "COMPLETED" &&
        candidates.length === 0 && (
          <p role="status" className="p-4 text-sm leading-relaxed text-muted-foreground">
            ไม่พบเรื่องที่เปิดอยู่และมีความคล้ายถึงเกณฑ์ ลองค้นหาจากรายการด้านบน
          </p>
        )}
      {candidates.length > 0 && (
        <ol className="divide-y divide-border">
          {candidates.map(({ ticket, similarity }, index) => (
            <MoveCandidate
              key={ticket.id}
              candidate={ticket}
              {...{ similarity, index, busy, setTarget }}
              selected={targetID === ticket.id}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function CandidateFailure({
  error,
  busy,
  reload,
}: {
  error: unknown;
  busy: boolean;
  reload: () => void;
}) {
  return error instanceof ApiError &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 429 ? (
    <Alert className="m-4 w-auto">
      <AlertDescription>{reviewerErrorMessage(error)}</AlertDescription>
    </Alert>
  ) : (
    <Alert data-tone="warning" className="m-4 w-auto">
      <AlertDescription>
        โหลดเรื่องที่แนะนำไม่สำเร็จ ยังสามารถค้นหาและเลือกจากรายการด้านบนได้
        <Button
          type="button"
          variant="outline"
          className="mt-2 min-h-11 w-fit"
          disabled={busy}
          onClick={reload}
        >
          ลองอีกครั้ง
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function MoveCandidate({
  candidate,
  similarity,
  index,
  busy,
  setTarget,
  selected,
}: {
  candidate: ReviewerTicketSummary;
  similarity: number;
  index: number;
  busy: boolean;
  setTarget: (target: ReviewerTicketSummary | undefined) => void;
  selected: boolean;
}) {
  const confidence = Math.round(similarity);
  function matchTone() {
    if (confidence >= 65) return "success";
    if (confidence >= 40) return "warning";
    return "neutral";
  }

  const tone = matchTone();
  return (
    <li
      data-selected={selected}
      className="grid w-full min-w-0 gap-3 border-l-4 border-l-transparent p-3.5 transition-colors data-[selected=true]:border-l-primary data-[selected=true]:bg-(--color-brand-soft)/35 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
    >
      <div className="grid min-w-0 gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" data-tone={tone} className="tabular-nums">
            อันดับ {index + 1} · ความมั่นใจ {confidence}%
          </Badge>
          <StatusBadge status={candidate.status} />
          <SeverityBadge level={candidate.severity} />
        </div>
        <h4 className="text-sm font-semibold leading-relaxed wrap-anywhere">
          <MoveTicketLabel ticket={candidate} />
        </h4>
        <MoveTicketMetadata ticket={candidate} showBadges={false} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant={selected ? "default" : "outline"}
          className="min-h-11"
          aria-pressed={selected}
          disabled={busy}
          onClick={() => setTarget(selected ? undefined : candidate)}
        >
          {selected && <Check aria-hidden="true" />}
          เลือกเรื่องนี้
          <span className="sr-only"> {candidate.ticketNumber}</span>
        </Button>
        <InspectTicket ticket={candidate} />
      </div>
    </li>
  );
}

export function InspectTicket({ ticket }: { ticket: ReviewerTicketSummary }) {
  return (
    <Button asChild variant="ghost" size="sm" className="min-h-11">
      <Link
        href={`/reviewer/tickets/${encodeURIComponent(ticket.ticketNumber)}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        <ExternalLink aria-hidden="true" />
        เปิดดู<span className="sr-only"> {ticket.ticketNumber}</span>
      </Link>
    </Button>
  );
}
