"use client";

import { useCallback } from "react";
import { ClipboardCheck } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { CampusHeading } from "@/components/shared/CampusHeading";
import { PageFrame } from "@/components/shared/Controls";
import { SoDGuardBanner } from "@/components/shared/SoDGuardBanner";
import { Skeleton } from "@/components/ui/skeleton";
import { EvidenceGallery } from "@/features/reports/components/EvidenceGallery";
import { ReportLoading } from "@/features/reports/components/ReporterAccess";
import { DepartmentAssignmentProgress } from "@/features/tickets/components/TicketPanels";
import { getPublicMasterData } from "@/lib/api/masterdata";
import {
  correctConfirmedReport,
  getReviewerTicket,
  updateTicketDepartments,
} from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { formatThaiDateTime } from "@/lib/format";
import { CorrectReport, DepartmentManager } from "../components/TicketReviewControls";
import {
  ReviewerError,
  reviewerErrorMessage,
  reviewerImages,
  reviewerLocation,
} from "../liveReviewer";

export function LiveReviewerTicket({ ticketNumber }: { ticketNumber: string }) {
  const resource = useApiResource(
    useCallback((signal: AbortSignal) => getReviewerTicket(ticketNumber, signal), [ticketNumber]),
  );
  const master = useApiResource(getPublicMasterData);
  if (resource.result.status === "loading") return <ReportLoading />;
  if (resource.result.status === "error") {
    return (
      <PageFrame>
        <BackButton href="/reviewer" label="กลับคิวตรวจสอบ" />
        <ReviewerError
          message={reviewerErrorMessage(resource.result.error)}
          retry={resource.reload}
        />
      </PageFrame>
    );
  }
  const ticket = resource.result.value;
  const active = isActiveTicket(ticket.status);
  const disabled = !active || ticket.isSelfReported;
  const data = master.result.status === "ready" ? master.result.value : undefined;

  return (
    <PageFrame>
      <BackButton
        href="/reviewer"
        label="กลับคิวตรวจสอบ"
        breadcrumb={{ parent: "คิวตรวจสอบ", current: ticket.ticketNumber }}
      />
      <CampusHeading
        title={ticket.title}
        icon={ClipboardCheck}
        subtitle={ticket.location.locationName}
        badges={
          <>
            <span className="text-sm font-medium" translate="no">
              {ticket.ticketNumber}
            </span>
            <StatusBadge status={ticket.status} />
            <SeverityBadge level={ticket.severity} />
          </>
        }
        meta={`ยืนยันเมื่อ ${formatThaiDateTime(ticket.confirmedAt)}`}
      />
      {ticket.isSelfReported && <SoDGuardBanner />}
      <p className="whitespace-pre-wrap break-words">{ticket.summary}</p>
      {ticket.resolvedAt && <p>แก้ไขเสร็จเมื่อ {formatThaiDateTime(ticket.resolvedAt)}</p>}
      {ticket.resolutionSummary && (
        <p className="whitespace-pre-wrap break-words">{ticket.resolutionSummary}</p>
      )}
      {active && !ticket.isSelfReported && master.result.status === "error" && (
        <ReviewerError message={reviewerErrorMessage(master.result.error)} retry={master.reload} />
      )}
      {active && !ticket.isSelfReported && master.result.status === "loading" && (
        <Skeleton role="status" aria-label="กำลังโหลดข้อมูลอ้างอิง" className="h-24" />
      )}
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <div className="grid min-w-0 content-start gap-4">
          <DepartmentAssignmentProgress departments={ticket.departments} />
          {active && data && (
            <DepartmentManager
              key={ticket.departments.map(({ departmentId }) => departmentId).join(",")}
              assignments={ticket.departments}
              departments={data.departments}
              disabled={disabled}
              save={async (ids) => {
                await updateTicketDepartments(ticket.id, ids);
                resource.reload();
                return undefined;
              }}
            />
          )}
          <section className="campus-panel grid gap-3 p-4">
            <h2 className="font-semibold">ประวัติการดำเนินงาน</h2>
            <ol className="grid gap-2">
              {ticket.publicActivities.map((event) => (
                <li key={event.id} className="border-b pb-2 last:border-0">
                  <p>{event.summary}</p>
                  <p className="text-sm text-muted-foreground">
                    {formatThaiDateTime(event.createdAt)}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </div>
        <section className="campus-panel grid min-w-0 content-start gap-3 p-4">
          <h2 className="font-semibold">รายงานที่ยืนยันแล้ว</h2>
          {ticket.reports.map((report) => (
            <article key={report.id} className="grid min-w-0 gap-2 border-b pb-3 last:border-0">
              <h3 className="font-semibold">{report.aiGeneratedTitle ?? report.title}</h3>
              <p className="text-sm text-muted-foreground">
                {report.reportNumber} · @{report.reporterUsername} · v{report.version}
              </p>
              <p className="whitespace-pre-wrap break-words">{report.description}</p>
              <EvidenceGallery images={reviewerImages(report.images)} />
              {data && (
                <div>
                  <CorrectReport
                    key={report.version}
                    report={{ ...report, location: reviewerLocation(report.location) }}
                    locations={data.locations}
                    disabled={disabled}
                    save={async (reportTitle, { description, location }) => {
                      if (!location) return "กรุณาระบุสถานที่";
                      await correctConfirmedReport(report.id, {
                        reportTitle,
                        description,
                        location: { ...location, detailNote: location.detailNote ?? null },
                      });
                      resource.reload();
                      return undefined;
                    }}
                  />
                </div>
              )}
            </article>
          ))}
        </section>
      </div>
    </PageFrame>
  );
}
