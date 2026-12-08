"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ImageIcon } from "lucide-react";
import { EmptyState } from "@/components/shared/EmptyState";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TabsContent } from "@/components/ui/tabs";
import { ReportListCard } from "@/features/reports/components/ReportListCard";
import { type ReviewerTicketSummary } from "@/lib/api/reviewer";
import { formatThaiDateTime } from "@/lib/format";
import {
  ReviewerError,
  reviewerErrorMessage,
  reviewerImages,
  reviewerLocation,
} from "../liveReviewer";

import type { QueueModel } from "./LiveReviewerQueue";

function ReviewerListSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="grid gap-3">
      <span className="sr-only">{label}</span>
      {Array.from({ length: 3 }, (_, index) => (
        <Skeleton key={index} className="h-36 w-full rounded-lg" />
      ))}
    </div>
  );
}

function TicketRow({ ticket }: { ticket: ReviewerTicketSummary }) {
  return (
    <li className="campus-panel campus-result grid min-w-0 gap-4 p-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:p-4 lg:grid-cols-[10rem_minmax(0,1fr)_auto] lg:items-center">
      <div className="relative grid aspect-[16/9] w-full place-items-center overflow-hidden rounded-md border border-border bg-muted text-muted-foreground sm:aspect-[4/3]">
        {ticket.thumbnailUrl ? (
          <Image
            src={ticket.thumbnailUrl}
            alt=""
            unoptimized
            fill
            sizes="(min-width: 1024px) 160px, (min-width: 640px) 144px, 100vw"
            className="object-cover"
          />
        ) : (
          <ImageIcon size={22} className="text-muted-foreground/40" aria-hidden="true" />
        )}
      </div>
      <div className="grid min-w-0 content-start gap-2 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground tabular-nums" translate="no">
            {ticket.ticketNumber}
          </span>
          <StatusBadge status={ticket.status} />
          <SeverityBadge level={ticket.severity} />
          {ticket.pendingReevaluation?.status === "COMPLETED" && (
            <Badge variant="outline" data-tone="info">
              รอทบทวน AI
            </Badge>
          )}
        </div>
        <h2 className="line-clamp-2 text-[15px] font-semibold leading-snug text-foreground">
          {ticket.title}
        </h2>
        <p className="line-clamp-2 text-sm text-muted-foreground">{ticket.summary}</p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {ticket.location.locationName} · {ticket.confirmedReportCount} รายงาน ·{" "}
          {formatThaiDateTime(ticket.confirmedAt)}
        </p>
        {!!ticket.departments.length && (
          <ul className="flex flex-wrap gap-1.5">
            {ticket.departments.map((dept) => (
              <li key={dept.departmentId}>
                <Badge
                  variant="secondary"
                  className="rounded-sm border border-border bg-muted px-2 py-0.5 text-muted-foreground"
                >
                  {dept.name}
                  {dept.isCompleted ? " · เสร็จแล้ว" : ""}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex shrink-0 items-center lg:justify-end">
        <Button asChild variant="outline">
          <Link href={`/reviewer/tickets/${ticket.ticketNumber}`}>
            จัดการเคส {ticket.ticketNumber}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      </div>
    </li>
  );
}

export function PendingReportResults({
  queue,
  queuePageData,
  queueControls,
}: Pick<QueueModel, "queue" | "queuePageData" | "queueControls">) {
  return (
    <TabsContent value="pending" className="grid gap-4">
      {queue.result.status === "loading" && !queuePageData && (
        <ReviewerListSkeleton label="กำลังโหลดรายงาน" />
      )}
      {queue.result.status === "error" && (
        <ReviewerError message={reviewerErrorMessage(queue.result.error)} retry={queue.reload} />
      )}
      {queue.result.status === "ready" && queuePageData?.items.length === 0 && (
        <EmptyState title="ไม่พบรายงานรอตรวจสอบที่ตรงกับตัวกรอง" />
      )}
      {!!queuePageData?.items.length && (
        <ul className="grid gap-3">
          {queuePageData.items.map((report) => (
            <ReportListCard
              key={report.id}
              report={{
                ...report,
                status: "PENDING_REVIEW",
                images: reviewerImages(report.images),
                location: reviewerLocation(report.location),
              }}
              username={report.reporterUsername}
              submitted
              badges={
                <>
                  {report.latestAiRun &&
                    !report.latestAiRun.isOutdated &&
                    report.latestAiRun.reportVersion === report.version && (
                      <Badge
                        variant="outline"
                        data-tone={(function analysisTone() {
                          if (report.latestAiRun.status === "COMPLETED") return "success";
                          if (report.latestAiRun.status === "FAILED") return "warning";
                          return "info";
                        })()}
                      >
                        {(function analysisLabel() {
                          if (report.latestAiRun.status === "COMPLETED") return "AI วิเคราะห์แล้ว";
                          if (report.latestAiRun.status === "FAILED") return "AI วิเคราะห์ไม่สำเร็จ";
                          return "AI กำลังวิเคราะห์";
                        })()}
                      </Badge>
                    )}
                  {report.requestedTargetTicketNumber && (
                    <Badge variant="outline">
                      ผู้แจ้งระบุ{" "}
                      <span className="tabular-nums">{report.requestedTargetTicketNumber}</span>
                    </Badge>
                  )}
                </>
              }
              aside={
                <Button asChild variant="default">
                  <Link href={`/reviewer/reports/${report.reportNumber}`}>
                    เปิดรายงาน {report.reportNumber}
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              }
            />
          ))}
        </ul>
      )}
      {queuePageData && (
        <PaginationBar
          disabled={queue.isRefreshing}
          {...queueControls(queuePageData.pagination.totalItems, queuePageData.pagination.page)}
        />
      )}
    </TabsContent>
  );
}

export function TicketResults({
  tickets,
  ticketsPageData,
  ticketControls,
}: Pick<QueueModel, "tickets" | "ticketsPageData" | "ticketControls">) {
  return (
    <TabsContent value="tickets" className="grid gap-4">
      {tickets.result.status === "loading" && !ticketsPageData && (
        <ReviewerListSkeleton label="กำลังโหลดเคสปัญหา" />
      )}
      {tickets.result.status === "error" && (
        <ReviewerError
          message={reviewerErrorMessage(tickets.result.error)}
          retry={tickets.reload}
        />
      )}
      {tickets.result.status === "ready" && ticketsPageData?.items.length === 0 && (
        <EmptyState title="ไม่พบเคสปัญหาที่ตรงกับตัวกรอง" />
      )}
      {!!ticketsPageData?.items.length && (
        <ul className="grid gap-3">
          {ticketsPageData.items.map((ticket) => (
            <TicketRow key={ticket.id} ticket={ticket} />
          ))}
        </ul>
      )}
      {ticketsPageData && (
        <PaginationBar
          disabled={tickets.isRefreshing}
          {...ticketControls(
            ticketsPageData.pagination.totalItems,
            ticketsPageData.pagination.page,
          )}
        />
      )}
    </TabsContent>
  );
}
