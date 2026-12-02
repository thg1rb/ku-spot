"use client";

import { useCallback } from "react";
import Link from "next/link";
import { reportRoutingHint } from "../components/ReportFormGuidance";
import { PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api/client";
import { getPublicTicket, type PublicTicket } from "@/lib/api/publicTickets";
import { isActiveTicket } from "@/lib/domain/permissions";
import { getReport } from "@/lib/api/reports";
import { useApiResource } from "@/lib/api/useApiResource";
import type { Report } from "@/types/domain";
import { ReportForm } from "../components/ReportForm";
import { ReporterAccess, ReportLoadError } from "../components/ReporterAccess";
import { asReport } from "../liveReport";

function CreateReportLoading() {
  return (
    <PageFrame>
      <div role="status" className="grid gap-5">
        <span className="sr-only">กำลังโหลดแบบฟอร์มแจ้งปัญหา…</span>
        <div className="grid gap-2 border-b border-border pb-4">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-4 w-80" />
        </div>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Skeleton className="h-[28rem] w-full rounded-lg" />
          <Skeleton className="h-56 w-full rounded-lg" />
        </div>
      </div>
    </PageFrame>
  );
}

function DraftUnavailable() {
  return (
    <PageFrame>
      <EmptyState title="ไม่พบฉบับร่างที่แก้ไขได้" />
    </PageFrame>
  );
}

function CreateForm({ draft, liveTarget }: { draft?: Report; liveTarget?: PublicTicket }) {
  return (
    <PageFrame>
      <header className="grid gap-1 border-b border-border pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
          {draft ? "แก้ไขฉบับร่าง" : "แจ้งปัญหาใหม่"}
        </h1>
        <p className="text-sm text-muted-foreground">{reportRoutingHint}</p>
      </header>
      <ReportForm existing={draft} liveTarget={liveTarget} />
    </PageFrame>
  );
}

function LiveDraftForm({
  draftId,
  userId,
  liveTarget,
}: {
  draftId: string;
  userId: string;
  liveTarget?: PublicTicket;
}) {
  const load = useCallback((signal: AbortSignal) => getReport(draftId, signal), [draftId]);
  const { result, reload } = useApiResource(load);
  if (result.status === "loading") return <CreateReportLoading />;
  if (result.status === "error") {
    if (result.error instanceof ApiError && [400, 404].includes(result.error.status))
      return <DraftUnavailable />;
    return <ReportLoadError error={result.error} reload={reload} />;
  }
  return result.value.status === "DRAFT" && result.value.reporterId === userId ? (
    <CreateForm draft={asReport(result.value)} liveTarget={liveTarget} />
  ) : (
    <DraftUnavailable />
  );
}

function LiveTargetForm({
  targetId,
  draftId,
  userId,
}: {
  targetId: string;
  draftId?: string;
  userId: string;
}) {
  const load = useCallback((signal: AbortSignal) => getPublicTicket(targetId, signal), [targetId]);
  const { result, reload } = useApiResource(load);
  if (result.status === "loading") return <CreateReportLoading />;
  if (
    result.status === "error" &&
    !(result.error instanceof ApiError && result.error.status === 404)
  ) {
    return <ReportLoadError error={result.error} reload={reload} />;
  }
  if (result.status !== "ready" || !isActiveTicket(result.value.status)) {
    return (
      <PageFrame>
        <EmptyState title="เรื่องนี้ไม่เปิดรับรายงานเพิ่มเติม">
          <Button asChild>
            <Link href="/reports/new">แจ้งปัญหาใหม่</Link>
          </Button>
        </EmptyState>
      </PageFrame>
    );
  }
  return draftId ? (
    <LiveDraftForm draftId={draftId} userId={userId} liveTarget={result.value} />
  ) : (
    <CreateForm liveTarget={result.value} />
  );
}

export default function CreateReportScreen({
  draftId,
  targetId,
}: {
  draftId?: string;
  targetId?: string;
}) {
  const params = new URLSearchParams();
  if (draftId) params.set("draftId", draftId);
  if (targetId) params.set("targetTicketNumber", targetId);
  const query = params.size ? "?" + params.toString() : "";
  return (
    <ReporterAccess path={`/reports/new${query}`} write>
      {({ userId }) => {
        const key = `${userId}:${draftId ?? ""}:${targetId ?? ""}`;
        if (targetId)
          return <LiveTargetForm key={key} targetId={targetId} draftId={draftId} userId={userId} />;
        if (draftId) return <LiveDraftForm key={key} draftId={draftId} userId={userId} />;
        return <CreateForm key={key} />;
      }}
    </ReporterAccess>
  );
}
