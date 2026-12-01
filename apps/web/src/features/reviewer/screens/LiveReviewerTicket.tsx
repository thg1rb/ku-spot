"use client";

import { LivePrivateThread } from "@/features/tickets/components/PrivateThread";
import { LiveRequestInfo } from "@/features/tickets/components/TicketStatusActions";

import { useCallback } from "react";
import { CheckCircle2, ClipboardCheck, FileText, History, MapPin } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { SeverityBadge, StatusBadge, ticketStatusLabels } from "@/components/shared/Badges";
import { CampusHeading } from "@/components/shared/CampusHeading";
import { PageFrame } from "@/components/shared/Controls";
import { SoDGuardBanner } from "@/components/shared/SoDGuardBanner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { roleLabels } from "@/features/auth/roleLabels";
import { CampusMap } from "@/features/map";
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
import { TicketReevaluationPanel } from "../components/TicketReevaluationPanel";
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
  const needsMasterData = editable || (active && !!ticket?.pendingReevaluation);
  const master = useApiResource(getPublicMasterData, needsMasterData);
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
  const locationText = [ticket.location.locationName, ticket.location.detailNote]
    .filter(Boolean)
    .join(" · ");

  return (
    <PageFrame wide>
      <BackButton
        href="/reviewer"
        label="กลับคิวตรวจสอบ"
        breadcrumb={{ parent: "คิวตรวจสอบ", current: ticket.ticketNumber }}
      />
      <CampusHeading
        title={ticket.title}
        context="รายละเอียดเรื่อง (ผู้ตรวจสอบ)"
        icon={ClipboardCheck}
        badges={
          <span
            className="rounded-full border border-white/25 bg-white/15 px-3 py-0.5 font-mono text-xs font-medium text-white tabular-nums"
            translate="no"
          >
            {ticket.ticketNumber}
          </span>
        }
        meta={`ยืนยันเมื่อ ${formatThaiDateTime(ticket.confirmedAt)} · ${ticket.confirmedReportCount} รายงานที่ยืนยันแล้ว`}
      />

      {ticket.isSelfReported && <SoDGuardBanner />}
      <div>
        <LiveRequestInfo ticket={ticket} disabled={disabled} reload={resource.reload} />
      </div>
      {!active && (
        <Alert role="status" data-tone="success">
          <CheckCircle2 aria-hidden="true" />
          <AlertTitle>เรื่องนี้อยู่ในสถานะสิ้นสุดแล้ว</AlertTitle>
          <AlertDescription>
            การแก้ไขรายงานและหน่วยงานที่รับผิดชอบถูกล็อกแล้ว
            {ticket.resolvedAt ? ` · แก้ไขเสร็จเมื่อ ${formatThaiDateTime(ticket.resolvedAt)}` : ""}
          </AlertDescription>
        </Alert>
      )}
      {active && needsMasterData && master.result.status === "error" && (
        <ReviewerError message={reviewerErrorMessage(master.result.error)} retry={master.reload} />
      )}
      {active && needsMasterData && master.result.status === "loading" && (
        <Skeleton role="status" aria-label="กำลังโหลดข้อมูลอ้างอิง" className="h-24" />
      )}
      {active && (data || (disabled && !ticket.pendingReevaluation)) && (
        <TicketReevaluationPanel
          key={`${ticket.pendingReevaluation?.id ?? ticket.id}:${ticket.pendingReevaluation?.status ?? "none"}:${ticket.reevaluationRevision}`}
          ticket={ticket}
          departments={data?.departments ?? []}
          disabled={disabled}
          reload={resource.reload}
        />
      )}

      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="grid min-w-0 content-start gap-5">
          <LivePrivateThread ticketId={ticket.id} status={ticket.status} />
          <section className="campus-panel grid min-w-0 gap-4 p-4 sm:p-6">
            <h2 className="flex items-center gap-2 font-semibold">
              <FileText size={19} className="shrink-0 text-primary" aria-hidden="true" />
              ข้อมูลและรายละเอียดเรื่อง
            </h2>

            <dl className="grid gap-3 rounded-xl border border-border bg-muted/25 p-3.5 text-sm sm:grid-cols-2 xl:grid-cols-3">
              <div className="grid min-w-0 content-start gap-1">
                <dt className="text-xs font-medium text-muted-foreground">สถานะปัจจุบัน</dt>
                <dd className="flex flex-wrap items-center">
                  <StatusBadge status={ticket.status} />
                </dd>
              </div>

              <div className="grid min-w-0 content-start gap-1">
                <dt className="text-xs font-medium text-muted-foreground">ระดับความรุนแรง</dt>
                <dd className="flex flex-wrap items-center">
                  <SeverityBadge level={ticket.severity} />
                </dd>
              </div>

              <div className="grid min-w-0 content-start gap-1">
                <dt className="text-xs font-medium text-muted-foreground">ประเภทปัญหา</dt>
                <dd className="font-medium text-foreground wrap-anywhere">{ticket.categoryName}</dd>
              </div>

              <div className="grid min-w-0 content-start gap-1">
                <dt className="text-xs font-medium text-muted-foreground">จำนวนรายงาน</dt>
                <dd className="font-medium tabular-nums text-foreground">
                  {ticket.confirmedReportCount} รายงาน
                </dd>
              </div>

              <div className="grid min-w-0 content-start gap-1">
                <dt className="text-xs font-medium text-muted-foreground">วันที่ยืนยันเรื่อง</dt>
                <dd className="text-foreground">{formatThaiDateTime(ticket.confirmedAt)}</dd>
              </div>

              {ticket.resolvedAt && (
                <div className="grid min-w-0 content-start gap-1">
                  <dt className="text-xs font-medium text-muted-foreground">วันที่แก้ไขเสร็จ</dt>
                  <dd className="text-foreground">{formatThaiDateTime(ticket.resolvedAt)}</dd>
                </div>
              )}
            </dl>

            <Separator />

            <div className="grid min-w-0 gap-1.5">
              <h3 className="text-sm font-semibold text-foreground">สรุปปัญหา</h3>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground wrap-anywhere">
                {ticket.summary}
              </p>
            </div>

            {ticket.resolutionSummary && (
              <div
                data-tone="success"
                className="grid min-w-0 gap-1.5 rounded-xl border p-3.5 text-sm"
              >
                <h3 className="font-semibold">สรุปผลการแก้ไข</h3>
                <p className="whitespace-pre-wrap leading-relaxed wrap-anywhere">
                  {ticket.resolutionSummary}
                </p>
              </div>
            )}
          </section>

          <section className="campus-panel grid min-w-0 gap-3 p-4 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="grid min-w-0 gap-1">
                <h2 className="flex items-center gap-2 font-semibold">
                  <MapPin size={19} className="shrink-0 text-primary" aria-hidden="true" />
                  สถานที่และตำแหน่งบนแผนที่
                </h2>
                <p className="text-sm text-foreground wrap-anywhere">{locationText}</p>
              </div>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {ticket.location.lat.toFixed(5)}, {ticket.location.lng.toFixed(5)}
              </span>
            </div>
            <CampusMap point={reviewerLocation(ticket.location)} />
          </section>

          <section className="campus-panel grid min-w-0 content-start gap-4 p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">รายงานที่ยืนยันแล้ว</h2>
              <Badge variant="outline" data-tone="neutral" className="tabular-nums">
                {ticket.reports.length} รายงาน
              </Badge>
            </div>
            <div className="grid min-w-0 gap-3">
              {ticket.reports.map((report) => (
                <article
                  key={report.id}
                  className="grid min-w-0 gap-3 rounded-xl border border-border bg-muted/20 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="grid min-w-0 gap-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="font-mono font-medium text-foreground tabular-nums">
                          {report.reportNumber}
                        </span>
                        <span>·</span>
                        <span>@{report.reporterUsername}</span>
                        <span>·</span>
                        <span className="font-mono tabular-nums">v{report.version}</span>
                        <span>·</span>
                        <span>ส่งเมื่อ {formatThaiDateTime(report.submittedAt)}</span>
                      </div>
                      <h3 className="text-base font-semibold text-foreground wrap-anywhere">
                        {report.aiGeneratedTitle ?? report.title}
                      </h3>
                    </div>
                    {(data || disabled) && (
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
                    )}
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground wrap-anywhere">
                    {report.description}
                  </p>
                  <EvidenceGallery images={reviewerImages(report.images)} />
                </article>
              ))}
            </div>
          </section>
        </div>

        <div className="grid min-w-0 content-start gap-5">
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
          <section className="campus-panel grid min-w-0 gap-4 p-4 sm:p-6">
            <h2 className="flex items-center gap-2 font-semibold">
              <History size={19} className="shrink-0 text-primary" aria-hidden="true" />
              ประวัติการดำเนินงาน
            </h2>
            {ticket.publicActivities.length === 0 && (
              <p className="text-sm text-muted-foreground">ยังไม่มีประวัติการดำเนินงาน</p>
            )}
            {ticket.publicActivities.length > 0 && (
              <ol className="grid gap-3">
                {ticket.publicActivities.map((event) => (
                  <li
                    key={event.id}
                    className="grid min-w-0 gap-1.5 rounded-xl border border-border bg-muted/20 p-3 text-sm"
                  >
                    <p className="font-medium text-foreground wrap-anywhere">{event.summary}</p>
                    {event.newStatus && (
                      <p className="justify-self-start rounded-md border border-border bg-card px-2 py-0.5 text-xs font-medium text-foreground">
                        {event.oldStatus && `${ticketStatusLabels[event.oldStatus]} → `}
                        {ticketStatusLabels[event.newStatus]}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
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
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>
    </PageFrame>
  );
}
