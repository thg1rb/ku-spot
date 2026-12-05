"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import {
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  FileText,
  GitMerge,
  GitBranch,
  History,
  ImageIcon,
  MapPin,
} from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { SeverityBadge, StatusBadge, ticketStatusLabels } from "@/components/shared/Badges";
import { ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { roleLabels } from "@/features/auth/roleLabels";
import { CampusMap } from "@/features/map";
import { CategoryBadge } from "@/features/public-feed";
import { EvidenceGallery } from "@/features/reports/components/EvidenceGallery";
import { LivePrivateThread } from "@/features/tickets/components/PrivateThread";
import { TicketLifecycle } from "@/features/tickets/components/TicketLifecycle";
import { DepartmentAssignmentProgress } from "@/features/tickets/components/TicketPanels";
import { LiveRequestInfo } from "@/features/tickets/components/TicketStatusActions";
import { getPublicMasterData } from "@/lib/api/masterdata";
import { asReportImage } from "@/lib/api/publicTickets";
import { getReviewerTicket, updateTicketDepartments } from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { formatThaiDateTime } from "@/lib/format";
import { ConfirmedReportMetadata } from "../components/ConfirmedReportMetadata";
import { DetachRejectReportDialog } from "../components/DetachRejectReportDialog";
import { MoveReportDialog } from "../components/MoveReportDialog";
import { EditTicketMetadataDialog } from "../components/EditTicketMetadataDialog";
import { TicketReevaluationPanel } from "../components/TicketReevaluationPanel";
import { DepartmentManager } from "../components/TicketReviewControls";
import {
  ReviewerError,
  ReviewerNotFound,
  ReviewerSelfReportedAccessDenied,
  reviewerErrorIs,
  reviewerErrorMessage,
  reviewerImages,
  reviewerLocation,
  validReviewerNumber,
} from "../liveReviewer";

function ReviewerTicketLoading({ editError }: { editError?: string }) {
  return (
    <PageFrame wide>
      {editError && <ErrorNotice message={editError} />}
      <div role="status" className="grid gap-5">
        <span className="sr-only">กำลังโหลดรายละเอียดเรื่อง…</span>
        <Skeleton className="h-11 w-44 rounded-md" />
        <Skeleton className="h-44 w-full rounded-lg" />
        <Skeleton className="h-24 w-full rounded-lg" />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <Skeleton className="h-80 w-full rounded-lg" />
          <Skeleton className="h-80 w-full rounded-lg" />
        </div>
      </div>
    </PageFrame>
  );
}

export function LiveReviewerTicket({ ticketNumber }: { ticketNumber: string }) {
  if (!validReviewerNumber(ticketNumber, "TKT")) return <ReviewerNotFound record="ticket" />;
  return <ReviewerTicketResource key={ticketNumber} ticketNumber={ticketNumber} />;
}

function ReviewerTicketResource({ ticketNumber }: { ticketNumber: string }) {
  const [editError, setEditError] = useState("");
  const resource = useApiResource(
    useCallback((signal: AbortSignal) => getReviewerTicket(ticketNumber, signal), [ticketNumber]),
  );
  const ticket = resource.result.status === "ready" ? resource.result.value : undefined;
  const active = !!ticket && isActiveTicket(ticket.status);
  const master = useApiResource(getPublicMasterData, active);
  if (resource.result.status === "error" && reviewerErrorIs(resource.result.error, "NOT_FOUND")) {
    return <ReviewerNotFound record="ticket" />;
  }
  if (resource.result.status === "loading") return <ReviewerTicketLoading editError={editError} />;
  if (resource.result.status === "error") {
    if (reviewerErrorIs(resource.result.error, "SEPARATION_OF_DUTIES_VIOLATION")) {
      return <ReviewerSelfReportedAccessDenied ticketNumber={ticketNumber} />;
    }
    return (
      <PageFrame wide>
        <BackButton href="/reviewer" label="กลับคิวตรวจสอบ" />
        {editError && <ErrorNotice message={editError} />}
        <ReviewerError
          message={reviewerErrorMessage(resource.result.error)}
          retry={resource.reload}
        />
      </PageFrame>
    );
  }
  if (!ticket) return <ReviewerTicketLoading />;
  const disabled = !active;
  const data = master.result.status === "ready" ? master.result.value : undefined;
  const locationText = [ticket.location.locationName, ticket.location.detailNote]
    .filter(Boolean)
    .join(" · ");
  const completedDepartments = ticket.departments.filter((item) => item.isCompleted).length;

  return (
    <PageFrame wide>
      <BackButton
        href="/reviewer"
        label="กลับคิวตรวจสอบ"
        breadcrumb={{ parent: "คิวตรวจสอบ", current: ticket.ticketNumber }}
      />

      <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="grid content-between gap-4 p-5 sm:p-6">
            <div className="grid min-w-0 gap-2.5 [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <ClipboardCheck size={14} className="shrink-0" aria-hidden="true" />
                  <span>รายละเอียดเรื่อง (ผู้ตรวจสอบ)</span>
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="rounded-sm border border-border bg-muted px-2 py-0.5 font-mono text-xs font-semibold tracking-tight text-foreground tabular-nums"
                    translate="no"
                  >
                    {ticket.ticketNumber}
                  </span>
                  <StatusBadge status={ticket.status} />
                  <SeverityBadge level={ticket.severity} />
                  <CategoryBadge categoryId={ticket.categoryId} name={ticket.categoryName} />
                </div>
              </div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem] sm:leading-snug">
                {ticket.title}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/70 pt-3.5 text-xs text-muted-foreground tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <MapPin size={14} className="shrink-0" aria-hidden="true" />
                {ticket.location.locationName}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock size={14} className="shrink-0" aria-hidden="true" />
                ยืนยันเมื่อ {formatThaiDateTime(ticket.confirmedAt)}
              </span>
            </div>
          </div>

          <div className="flex flex-col border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
            <dl className="grid grid-cols-2 divide-x divide-border border-b border-border">
              <div className="grid content-center gap-1 px-4 py-3.5">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <FileText size={14} className="shrink-0" aria-hidden="true" />
                  รายงานที่ยืนยัน
                </dt>
                <dd className="text-2xl font-semibold text-foreground tabular-nums">
                  {ticket.confirmedReportCount}
                </dd>
              </div>
              <div className="grid content-center gap-1 px-4 py-3.5">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Building2 size={14} className="shrink-0" aria-hidden="true" />
                  หน่วยงานเสร็จสิ้น
                </dt>
                <dd className="text-2xl font-semibold text-foreground tabular-nums">
                  {completedDepartments} / {ticket.departments.length}
                </dd>
              </div>
            </dl>
            <div className="grid gap-2 p-4 [&_button]:w-full">
              <LiveRequestInfo ticket={ticket} disabled={disabled} reload={resource.reload} />
              {active && !disabled && (
                <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
                  <EditTicketMetadataDialog
                    ticket={ticket}
                    categories={data?.categories}
                    onSave={() => {
                      setEditError("");
                      resource.reload();
                    }}
                    onFinal={(message) => {
                      setEditError(message);
                      resource.reload();
                    }}
                  />
                  <Button asChild variant="outline" className="min-h-11 w-full">
                    <Link href={`/reviewer/tickets/merge?source=${ticket.ticketNumber}`}>
                      <GitMerge aria-hidden="true" />
                      รวมกับเคสอื่น
                    </Link>
                  </Button>
                </div>
              )}
              <Button asChild variant="outline" className="w-full justify-center">
                <Link href={`/tickets/${ticket.ticketNumber}`}>
                  เปิดรายละเอียดสาธารณะ
                  <ExternalLink aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </header>

      {editError && <ErrorNotice message={editError} />}
      {!active && (
        <Alert role="status" data-tone="success">
          <CheckCircle2 aria-hidden="true" />
          <AlertTitle>เรื่องนี้อยู่ในสถานะสิ้นสุดแล้ว</AlertTitle>
          <AlertDescription>
            การจัดการหน่วยงานที่รับผิดชอบถูกล็อกแล้ว
            {ticket.resolvedAt ? ` · แก้ไขเสร็จเมื่อ ${formatThaiDateTime(ticket.resolvedAt)}` : ""}
          </AlertDescription>
        </Alert>
      )}
      <TicketLifecycle status={ticket.status} />

      {active && master.result.status === "error" && (
        <ReviewerError message={reviewerErrorMessage(master.result.error)} retry={master.reload} />
      )}
      {active && master.result.status === "loading" && (
        <Skeleton role="status" aria-label="กำลังโหลดข้อมูลอ้างอิง" className="h-24 rounded-lg" />
      )}
      {active && data && (
        <TicketReevaluationPanel
          key={`${ticket.pendingReevaluation?.id ?? ticket.id}:${ticket.pendingReevaluation?.status ?? "none"}:${ticket.reevaluationRevision}`}
          ticket={ticket}
          departments={data.departments}
          disabled={disabled}
          reload={resource.reload}
        />
      )}

      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="grid min-w-0 content-start gap-5">
          {ticket.resolutionSummary && (
            <section className="grid gap-2 rounded-lg border border-[var(--color-success-border)] border-l-4 border-l-[var(--color-success)] bg-[var(--color-success-bg)]/45 p-4 sm:p-5">
              <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                <CheckCircle2
                  size={18}
                  className="shrink-0 text-[var(--color-success)]"
                  aria-hidden="true"
                />
                สรุปผลการแก้ไข
              </h2>
              <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">
                {ticket.resolutionSummary}
              </p>
            </section>
          )}

          <section className="campus-panel grid min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
              <h2 className="text-base font-semibold text-foreground">รายละเอียดปัญหาและพิกัด</h2>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {ticket.location.lat.toFixed(5)}, {ticket.location.lng.toFixed(5)}
              </span>
            </div>
            <div className="grid gap-4 p-4 sm:p-5">
              <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">
                {ticket.summary}
              </p>
              <div className="grid gap-2.5 border-t border-border pt-4">
                <p className="flex items-start gap-1.5 text-sm font-medium text-foreground [overflow-wrap:anywhere]">
                  <MapPin
                    size={15}
                    className="mt-0.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>{locationText}</span>
                </p>
                <CampusMap point={reviewerLocation(ticket.location)} />
              </div>
            </div>
          </section>

          <section className="campus-panel grid min-w-0 content-start overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
              <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                <FileText size={16} className="shrink-0 text-primary" aria-hidden="true" />
                รายงานที่ยืนยันแล้ว
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" data-tone="neutral" className="tabular-nums">
                  {ticket.reports.length} รายงาน
                </Badge>
                {active && ticket.reports.length >= 2 && (
                  <Button asChild variant="outline" size="sm" className="min-h-11">
                    <Link href={`/reviewer/tickets/${ticket.ticketNumber}/split`}>
                      <GitBranch data-icon="inline-start" aria-hidden="true" />
                      แยกเป็นเรื่องใหม่
                    </Link>
                  </Button>
                )}
              </div>
            </div>
            <div className="grid min-w-0 divide-y divide-border">
              {ticket.reports.map((report, index) => {
                const reportLocation = [report.location.locationName, report.location.detailNote]
                  .map((part) => part?.trim())
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <article key={report.id} className="grid min-w-0 gap-3 p-4 sm:p-5">
                    <ConfirmedReportMetadata report={report} />
                    <div className="grid min-w-0 gap-1.5">
                      <h3 className="text-[15px] font-semibold leading-snug text-foreground wrap-anywhere sm:text-base">
                        {report.aiGeneratedTitle ?? report.title}
                      </h3>
                      {reportLocation && (
                        <p className="inline-flex items-start gap-1.5 text-xs font-medium leading-relaxed text-muted-foreground wrap-anywhere">
                          <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                          <span>{reportLocation}</span>
                        </p>
                      )}
                      <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/95 wrap-anywhere">
                        {report.description}
                      </p>
                    </div>
                    {report.images.length > 0 && (
                      <div className="grid gap-2">
                        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground tabular-nums">
                          <ImageIcon className="size-3.5 shrink-0" aria-hidden="true" />
                          ภาพหลักฐาน ({report.images.length} ภาพ)
                        </p>
                        <EvidenceGallery images={reviewerImages(report.images)} />
                      </div>
                    )}
                    {active && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
                        <p className="text-xs text-muted-foreground tabular-nums">
                          รายงานที่ {index + 1} / {ticket.reports.length}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <MoveReportDialog
                            ticket={ticket}
                            report={report}
                            onMoved={resource.reload}
                          />
                          <DetachRejectReportDialog
                            ticket={ticket}
                            report={report}
                            onDetached={resource.reload}
                          />
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        </div>

        <div className="grid min-w-0 content-start gap-5">
          {active && data ? (
            <DepartmentManager
              key={ticket.departments.map(({ departmentId }) => departmentId).join(",")}
              assignments={ticket.departments}
              departments={data.departments}
              disabled={disabled}
              onFinal={resource.reload}
              save={async (ids) => {
                const result = await updateTicketDepartments(ticket.id, ids);
                resource.reload();
                return { resolved: result.status === "RESOLVED" };
              }}
            />
          ) : (
            <DepartmentAssignmentProgress departments={ticket.departments} />
          )}

          <LivePrivateThread ticketId={ticket.id} status={ticket.status} />

          <section className="campus-panel grid min-w-0 overflow-hidden">
            <div className="border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
              <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                <History size={16} className="shrink-0 text-primary" aria-hidden="true" />
                ประวัติการดำเนินงาน
              </h2>
            </div>
            <div className="p-4 sm:p-5">
              {ticket.publicActivities.length === 0 ? (
                <p className="text-sm text-muted-foreground">ยังไม่มีประวัติการดำเนินงาน</p>
              ) : (
                <ol className="grid divide-y divide-border">
                  {ticket.publicActivities.map((event) => (
                    <li
                      key={event.id}
                      className="grid min-w-0 gap-1.5 py-3 text-sm first:pt-0 last:pb-0"
                    >
                      <p className="font-medium text-foreground [overflow-wrap:anywhere]">
                        {event.summary}
                      </p>
                      {event.type === "DEPARTMENT_COMPLETION_REVERTED" && (
                        <Badge variant="outline" data-tone="warning">
                          ยกเลิกการยืนยันเสร็จสิ้น
                        </Badge>
                      )}
                      {event.newStatus && (
                        <p className="justify-self-start rounded-sm border border-border bg-muted/50 px-2 py-0.5 text-xs font-medium text-foreground">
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
            </div>
          </section>
        </div>
      </div>
    </PageFrame>
  );
}
