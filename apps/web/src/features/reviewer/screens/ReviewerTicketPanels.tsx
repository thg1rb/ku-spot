"use client";

import { SeverityAssessmentBreakdown } from "@/components/shared/SeverityAssessmentBreakdown";
import { TicketWorkspaceIdentity } from "@/features/tickets/components/TicketWorkspaceIdentity";

import Link from "next/link";
import {
  Building2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  FileText,
  GitMerge,
  GitBranch,
  ImageIcon,
  MapPin,
  Tag,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { EvidenceGallery } from "@/features/reports/components/EvidenceGallery";
import { LiveRequestInfo } from "@/features/tickets/components/TicketStatusActions";
import { getPublicMasterData } from "@/lib/api/masterdata";
import { getReviewerTicket } from "@/lib/api/reviewer";
import { formatThaiDateTime } from "@/lib/format";
import { ConfirmedReportMetadata } from "../components/ConfirmedReportMetadata";
import { DetachRejectReportDialog } from "../components/DetachRejectReportDialog";
import { MoveReportDialog } from "../components/MoveReportDialog";
import { EditTicketMetadataDialog } from "../components/EditTicketMetadataDialog";
import { reviewerImages } from "../liveReviewer";

type Ticket = Awaited<ReturnType<typeof getReviewerTicket>>;
type Data = Awaited<ReturnType<typeof getPublicMasterData>>;

export function ReviewerTicketHeader({
  ticket,
  active,
  disabled,
  data,
  setEditError,
  reload,
}: {
  ticket: Ticket;
  active: boolean;
  disabled: boolean;
  data: Data | undefined;
  setEditError: (message: string) => void;
  reload: () => void;
}) {
  return (
    <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid content-between gap-4 p-5 sm:p-6">
          <TicketWorkspaceIdentity
            ticket={ticket}
            summary={ticket.summary}
            eyebrow={
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                <ClipboardCheck size={14} className="shrink-0" aria-hidden="true" />
                <span>รายละเอียดเรื่อง (ผู้ตรวจสอบ)</span>
              </p>
            }
          />

          <SeverityAssessmentBreakdown
            level={ticket.severity}
            details={ticket.severityAssessment}
          />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/70 pt-3.5 text-xs text-muted-foreground tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <Tag size={14} className="shrink-0" aria-hidden="true" />
              {ticket.categoryName}
            </span>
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

        <ReviewerTicketSidebar {...{ ticket, active, disabled, data, setEditError, reload }} />
      </div>
    </header>
  );
}

function ReviewerTicketSidebar({
  ticket,
  active,
  disabled,
  data,
  setEditError,
  reload,
}: {
  ticket: Ticket;
  active: boolean;
  disabled: boolean;
  data: Data | undefined;
  setEditError: (message: string) => void;
  reload: () => void;
}) {
  const completedDepartments = ticket.departments.filter((item) => item.isCompleted).length;
  return (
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
        <LiveRequestInfo ticket={ticket} disabled={disabled} reload={reload} />
        {active && !disabled && (
          <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
            <EditTicketMetadataDialog
              ticket={ticket}
              categories={data?.categories}
              onSave={() => {
                setEditError("");
                reload();
              }}
              onFinal={(message) => {
                setEditError(message);
                reload();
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
        <Button asChild variant="ghost" className="w-full justify-center text-muted-foreground">
          <Link href={`/tickets/${ticket.ticketNumber}`}>
            เปิดรายละเอียดสาธารณะ
            <ExternalLink aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </div>
  );
}

export function ConfirmedTicketReports({
  ticket,
  active,
  reload,
}: {
  ticket: Ticket;
  active: boolean;
  reload: () => void;
}) {
  return (
    <section className="campus-panel grid min-w-0 content-start overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
          <FileText size={16} className="shrink-0 text-primary" aria-hidden="true" />
          รายงานที่ยืนยันแล้ว
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            {ticket.reports.length} รายงาน
          </span>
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
                    <MoveReportDialog ticket={ticket} report={report} onMoved={reload} />
                    <DetachRejectReportDialog ticket={ticket} report={report} onDetached={reload} />
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
