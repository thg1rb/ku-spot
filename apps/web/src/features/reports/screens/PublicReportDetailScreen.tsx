"use client";

import { useCallback } from "react";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { publicFeedPath } from "@/features/auth";
import { EmptyState } from "@/components/shared/EmptyState";
import { PageFrame } from "@/components/shared/Controls";
import { ReportStatusBadge } from "@/components/shared/Badges";
import { IncidentMap } from "@/features/map/components/IncidentMap";
import { ApiError } from "@/lib/api/client";
import { asReportImage, getPublicReport } from "@/lib/api/publicTickets";
import { useApiResource } from "@/lib/api/useApiResource";
import { ReportLoadError } from "../components/ReporterAccess";
import { formatThaiDateTime } from "@/lib/format";
import { EvidenceGallery } from "../components/EvidenceGallery";

function PublicReportLoading() {
  return (
    <PageFrame>
      <div role="status" className="grid gap-5">
        <span className="sr-only">กำลังโหลดรายละเอียดรายงาน…</span>
        <Skeleton className="h-11 w-44 rounded-md" />
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
          <div className="grid gap-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-8 w-72" />
            <Skeleton className="h-4 w-48" />
          </div>
          <Skeleton className="h-11 w-28 rounded-md" />
        </div>
        <div className="grid gap-5 md:grid-cols-2">
          <Skeleton className="h-72 w-full rounded-lg" />
          <Skeleton className="h-72 w-full rounded-lg" />
        </div>
      </div>
    </PageFrame>
  );
}

export default function PublicReportDetailScreen({ reportNumber }: { reportNumber: string }) {
  const load = useCallback(
    (signal: AbortSignal) => getPublicReport(reportNumber, signal),
    [reportNumber],
  );
  const { result, reload } = useApiResource(load);
  if (result.status === "loading") return <PublicReportLoading />;
  if (result.status === "error") {
    if (!(result.error instanceof ApiError && result.error.status === 404))
      return (
        <ReportLoadError
          error={result.error}
          reload={reload}
          header={<BackButton href={publicFeedPath} label="กลับรายการปัญหา" />}
        />
      );
    return (
      <PageFrame>
        <BackButton href={publicFeedPath} label="กลับรายการปัญหา" />
        <EmptyState title="ไม่พบรายงานที่ยืนยันแล้วนี้" />
      </PageFrame>
    );
  }
  const report = result.value;
  return (
    <PageFrame>
      <BackButton
        href={`/tickets/${report.ticketNumber}`}
        label="กลับรายละเอียดเรื่อง"
        breadcrumb={{ parent: report.ticketNumber, current: reportNumber }}
      />
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="grid min-w-0 gap-2 [overflow-wrap:anywhere]">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground tabular-nums" translate="no">
              {report.reportNumber}
            </span>
            <ReportStatusBadge status="CONFIRMED" />
            {report.campusName && (
              <span className="rounded-md border px-1.5 py-0.5 text-xs">{report.campusName}</span>
            )}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
            {report.aiGeneratedTitle || report.title}
          </h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            ส่งเมื่อ {formatThaiDateTime(report.submittedAt)}
          </p>
        </div>
        {report.reporterUsername && (
          <Button asChild variant="outline">
            <Link href={`/u/${encodeURIComponent(report.reporterUsername)}`} translate="no">
              @{report.reporterUsername}
            </Link>
          </Button>
        )}
      </header>
      <div className="grid min-w-0 gap-5 md:grid-cols-2">
        <section className="campus-panel grid min-w-0 content-start gap-3 p-4 sm:p-5">
          <h2 className="text-base font-semibold">รายละเอียดปัญหา</h2>
          <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {report.description}
          </p>
          <EvidenceGallery images={report.images.map(asReportImage)} />
        </section>
        {report.location && (
          <section className="campus-panel grid content-start gap-3 p-4 sm:p-5">
            <h2 className="text-base font-semibold">สถานที่เกิดเหตุ</h2>
            <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
              <MapPin size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                {report.location.locationName} {report.location.detailNote}
              </span>
            </p>
            <IncidentMap campusId={report.campusId} point={report.location} />
          </section>
        )}
      </div>
    </PageFrame>
  );
}
