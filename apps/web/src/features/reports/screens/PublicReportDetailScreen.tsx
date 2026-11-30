"use client";

import { useCallback } from "react";
import Link from "next/link";
import { FileText, MapPin } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { CampusHeading } from "@/components/shared/CampusHeading";
import { Button } from "@/components/ui/button";
import { publicFeedPath } from "@/features/auth";
import { EmptyState } from "@/components/shared/EmptyState";
import { PageFrame } from "@/components/shared/Controls";
import { ReportStatusBadge } from "@/components/shared/Badges";
import { CampusMap } from "@/features/map";
import { ApiError } from "@/lib/api/client";
import { asReportImage, getPublicReport } from "@/lib/api/publicTickets";
import { useApiResource } from "@/lib/api/useApiResource";
import { ReportLoading, ReportLoadError } from "../components/ReporterAccess";
import { formatThaiDateTime } from "@/lib/format";
import { EvidenceGallery } from "../components/EvidenceGallery";

export default function PublicReportDetailScreen({ reportNumber }: { reportNumber: string }) {
  const load = useCallback(
    (signal: AbortSignal) => getPublicReport(reportNumber, signal),
    [reportNumber],
  );
  const { result, reload } = useApiResource(load);
  if (result.status === "loading") return <ReportLoading />;
  if (result.status === "error") {
    if (!(result.error instanceof ApiError && result.error.status === 404))
      return <ReportLoadError error={result.error} reload={reload} />;
    return (
      <PageFrame>
        <BackButton href={publicFeedPath} label="กลับรายการปัญหา" />
        <EmptyState title="ไม่พบรายงานสาธารณะนี้" />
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
      <CampusHeading
        icon={FileText}
        context="รายละเอียดรายงาน"
        title={report.aiGeneratedTitle || report.title}
        badges={
          <>
            <span className="text-sm font-medium" translate="no">
              {report.reportNumber}
            </span>
            <ReportStatusBadge status="CONFIRMED" />
          </>
        }
        meta={<>ส่งเมื่อ {formatThaiDateTime(report.submittedAt)}</>}
      >
        {report.reporterUsername && (
          <Button asChild variant="outline">
            <Link href={`/u/${encodeURIComponent(report.reporterUsername)}`} translate="no">
              @{report.reporterUsername}
            </Link>
          </Button>
        )}
      </CampusHeading>
      <div className="grid min-w-0 gap-5 md:grid-cols-2">
        <section className="grid min-w-0 content-start gap-3 rounded-lg border bg-card p-4">
          <h2>รายละเอียดปัญหา</h2>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{report.description}</p>
          <EvidenceGallery images={report.images.map(asReportImage)} />
        </section>
        {report.location && (
          <section className="grid content-start gap-3 rounded-lg border bg-card p-4">
            <h2>สถานที่เกิดเหตุ</h2>
            <p className="flex gap-2">
              <MapPin size={18} className="shrink-0" aria-hidden="true" />
              {report.location.locationName} {report.location.detailNote}
            </p>
            <CampusMap point={report.location} />
          </section>
        )}
      </div>
    </PageFrame>
  );
}
