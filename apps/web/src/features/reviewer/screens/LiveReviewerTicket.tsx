"use client";

import { useCallback } from "react";
import { ClipboardCheck } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { SeverityBadge, StatusBadge, ticketStatusLabels } from "@/components/shared/Badges";
import { CampusHeading } from "@/components/shared/CampusHeading";
import { PageFrame } from "@/components/shared/Controls";
import { SoDGuardBanner } from "@/components/shared/SoDGuardBanner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { roleLabels } from "@/features/auth/roleLabels";
import { CampusMap } from "@/features/map";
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
import { asReportImage } from "@/lib/api/publicTickets";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { formatThaiDateTime } from "@/lib/format";
import { CorrectReport, DepartmentManager } from "../components/TicketReviewControls";
import {
  ReviewerError,
  ReviewerNotFound,
  validReviewerNumber,
  reviewerErrorIs,
  reviewerErrorMessage,
  reviewerImages,
  reviewerLocation,
} from "../liveReviewer";

export function LiveReviewerTicket({ ticketNumber }: { ticketNumber: string }) {
  if (!validReviewerNumber(ticketNumber, "TKT")) return <ReviewerNotFound record="ticket" />;
  return <ReviewerTicketResource ticketNumber={ticketNumber} />;
}

function ReviewerTicketResource({ ticketNumber }: { ticketNumber: string }) {
  const resource = useApiResource(
    useCallback((signal: AbortSignal) => getReviewerTicket(ticketNumber, signal), [ticketNumber]),
  );
  const ticket = resource.result.status === "ready" ? resource.result.value : undefined;
  const active = !!ticket && isActiveTicket(ticket.status);
  const editable = active && !ticket?.isSelfReported;
  const master = useApiResource(getPublicMasterData, editable);
  if (resource.result.status === "error" && reviewerErrorIs(resource.result.error, "NOT_FOUND")) {
    return <ReviewerNotFound record="ticket" />;
  }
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
  if (!ticket) return <ReportLoading />;
  const disabled = !editable;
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
        subtitle={[ticket.location.locationName, ticket.location.detailNote]
          .filter(Boolean)
          .join(" · ")}
        badges={
          <>
            <span className="font-mono text-sm tabular-nums" translate="no">
              {ticket.ticketNumber}
            </span>
            <StatusBadge status={ticket.status} />
            <SeverityBadge level={ticket.severity} />
            <Badge variant="outline">{ticket.categoryName}</Badge>
          </>
        }
        meta={`ยืนยันเมื่อ ${formatThaiDateTime(ticket.confirmedAt)}`}
      />
      {ticket.isSelfReported && <SoDGuardBanner />}
      {!active && (
        <Alert role="status">
          <AlertTitle>เรื่องนี้อยู่ในสถานะสิ้นสุดแล้ว</AlertTitle>
          <AlertDescription>การแก้ไขรายงานและหน่วยงานที่รับผิดชอบถูกล็อกแล้ว</AlertDescription>
        </Alert>
      )}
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
      <CampusMap point={reviewerLocation(ticket.location)} />
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <div className="grid min-w-0 content-start gap-4">
          <DepartmentAssignmentProgress departments={ticket.departments} />
          {active && (data || disabled) && (
            <DepartmentManager
              key={ticket.departments.map(({ departmentId }) => departmentId).join(",")}
              assignments={ticket.departments}
              departments={data?.departments ?? []}
              disabled={disabled}
              onFinal={resource.reload}
              save={async (ids) => {
                const result = await updateTicketDepartments(ticket.id, ids);
                resource.reload();
                return { resolved: result.status === "RESOLVED" };
              }}
            />
          )}
          <section className="campus-panel grid gap-3 p-4">
            <h2 className="font-semibold">ประวัติการดำเนินงาน</h2>
            {ticket.publicActivities.length === 0 && (
              <p className="text-sm text-muted-foreground">ยังไม่มีประวัติการดำเนินงาน</p>
            )}
            <ol className="grid gap-2">
              {ticket.publicActivities.map((event) => (
                <li key={event.id} className="border-b pb-2 last:border-0">
                  <p>{event.summary}</p>
                  <p className="text-sm text-muted-foreground">
                    {[
                      event.actorRole === "SYSTEM" ? "ระบบ" : roleLabels[event.actorRole],
                      event.departmentName,
                      formatThaiDateTime(event.createdAt),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {!!event.evidenceImages?.length && (
                    <EvidenceGallery images={event.evidenceImages.map(asReportImage)} />
                  )}
                  {event.newStatus && (
                    <p className="text-sm">
                      {event.oldStatus && `${ticketStatusLabels[event.oldStatus]} → `}
                      {ticketStatusLabels[event.newStatus]}
                    </p>
                  )}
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
                <span className="font-mono tabular-nums">{report.reportNumber}</span> · @
                {report.reporterUsername} ·{" "}
                <span className="font-mono tabular-nums">v{report.version}</span>
              </p>
              <p className="whitespace-pre-wrap break-words">{report.description}</p>
              <EvidenceGallery images={reviewerImages(report.images)} />
              {(data || disabled) && (
                <div>
                  <CorrectReport
                    key={report.version}
                    report={{ ...report, location: reviewerLocation(report.location) }}
                    locations={data?.locations ?? []}
                    onFinal={resource.reload}
                    disabled={disabled}
                    save={async (reportTitle, { description, location }) => {
                      if (!location) return "กรุณาระบุสถานที่";
                      await correctConfirmedReport(report.id, {
                        reportTitle:
                          reportTitle.trim() === (report.aiGeneratedTitle ?? report.title)
                            ? undefined
                            : reportTitle,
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
