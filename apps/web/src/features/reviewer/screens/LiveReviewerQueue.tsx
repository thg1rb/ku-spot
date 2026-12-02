"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useState, type ReactNode } from "react";
import { ArrowRight, ClipboardCheck, Clock, ImageIcon, Layers, LockKeyhole } from "lucide-react";
import { Choice, labelOptions, PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { allResults, ResultFilters } from "@/components/shared/ResultFilters";
import {
  SeverityBadge,
  severityLabels,
  StatusBadge,
  ticketStatusLabels,
} from "@/components/shared/Badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ReportListCard } from "@/features/reports/components/ReportListCard";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { usePagination } from "@/hooks/usePagination";
import {
  listReviewerQueue,
  listReviewerTickets,
  type ReviewerTicketSummary,
} from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { formatThaiDateTime } from "@/lib/format";
import type { AIAnalysisStatus, Severity, TicketStatus } from "@/types/domain";
import {
  ReviewerError,
  reviewerErrorMessage,
  reviewerImages,
  reviewerLocation,
} from "../liveReviewer";

const ticketStatuses = labelOptions(ticketStatusLabels);
const aiOptions = [
  allResults,
  { value: "NOT_RUN", label: "ยังไม่มีผลวิเคราะห์" },
  { value: "PENDING", label: "รอผลวิเคราะห์" },
  { value: "COMPLETED", label: "วิเคราะห์แล้ว" },
  { value: "FAILED", label: "วิเคราะห์ไม่สำเร็จ" },
];

export function ReviewerQueueHeader({
  counts,
  tabs,
}: {
  counts?: {
    pendingCount: number;
    activeTicketCount: number;
    reviewableCount: number;
  };
  tabs: ReactNode;
}) {
  return (
    <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid content-between gap-4 p-5 sm:p-6">
          <div className="grid gap-1">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
              คิวตรวจสอบรายงาน
            </h1>
            <p className="text-sm text-muted-foreground">
              ศูนย์กลางการตรวจสอบ · มหาวิทยาลัยเกษตรศาสตร์ วิทยาเขตบางเขน
            </p>
          </div>
          <div>{tabs}</div>
        </div>
        <dl className="grid grid-rows-[auto_1fr] border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
          <div className="flex items-baseline justify-between gap-3 px-4 py-3.5 sm:grid sm:gap-1">
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Clock size={14} className="shrink-0" aria-hidden="true" />
              รอตรวจสอบ
            </dt>
            <dd className="text-3xl font-semibold leading-tight text-foreground tabular-nums">
              {counts ? counts.pendingCount : "—"}
            </dd>
          </div>
          <div className="grid grid-cols-2 divide-x divide-border border-t border-border">
            <div className="grid content-center gap-1 px-4 py-3">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ClipboardCheck size={14} className="shrink-0" aria-hidden="true" />
                รายงานที่ตรวจสอบได้
              </dt>
              <dd className="text-xl font-semibold text-foreground tabular-nums">
                {counts ? counts.reviewableCount : "—"}
              </dd>
            </div>
            <div className="grid content-center gap-1 px-4 py-3">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Layers size={14} className="shrink-0" aria-hidden="true" />
                เคสที่กำลังดำเนินการ
              </dt>
              <dd className="text-xl font-semibold text-foreground tabular-nums">
                {counts ? counts.activeTicketCount : "—"}
              </dd>
            </div>
          </div>
        </dl>
      </div>
    </header>
  );
}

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
          {ticket.isSelfReported && (
            <Badge variant="outline">
              <LockKeyhole aria-hidden="true" /> เคสที่คุณแจ้ง
            </Badge>
          )}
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

export function LiveReviewerQueue() {
  const [tab, setTab] = useState("pending");
  const [queueQuery, setQueueQuery] = useState("");
  const [ticketQuery, setTicketQuery] = useState("");
  const [ai, setAi] = useState("all");
  const [reviewability, setReviewability] = useState("all");
  const [status, setStatus] = useState("all");
  const [severity, setSeverity] = useState("all");
  const reportSearch = useDebouncedValue(queueQuery.trim());
  const ticketSearch = useDebouncedValue(ticketQuery.trim());
  const {
    requestedPage: queuePage,
    size: queueSize,
    controls: queueControls,
  } = usePagination(JSON.stringify([reportSearch, ai, reviewability]));
  const {
    requestedPage: ticketPage,
    size: ticketSize,
    controls: ticketControls,
  } = usePagination(JSON.stringify([ticketSearch, status, severity]));
  const showTickets = tab === "tickets";
  const queue = useApiResource(
    useCallback(
      (signal: AbortSignal) =>
        listReviewerQueue(
          {
            q: reportSearch,
            page: queuePage,
            pageSize: queueSize,
            reviewability:
              reviewability === "all" ? undefined : (reviewability as "allowed" | "blocked"),
            aiStatus: ai === "all" ? undefined : (ai as AIAnalysisStatus | "NOT_RUN"),
          },
          signal,
        ),
      [reportSearch, queuePage, queueSize, ai, reviewability],
    ),
  );
  const tickets = useApiResource(
    useCallback(
      (signal: AbortSignal) =>
        listReviewerTickets(
          {
            q: ticketSearch,
            page: ticketPage,
            pageSize: ticketSize,
            status: status === "all" ? undefined : (status as TicketStatus),
            severity: severity === "all" ? undefined : (severity as Severity),
          },
          signal,
        ),
      [ticketSearch, ticketPage, ticketSize, status, severity],
    ),
    showTickets,
  );
  const queuePageData = queue.result.status === "ready" ? queue.result.value : queue.previousValue;
  const ticketsPageData =
    tickets.result.status === "ready" ? tickets.result.value : tickets.previousValue;
  const counts = queuePageData?.counts;

  return (
    <PageFrame wide>
      <Tabs value={tab} onValueChange={setTab} className="grid min-w-0 gap-5">
        <ReviewerQueueHeader
          counts={counts}
          tabs={
            <TabsList aria-label="มุมมองคิวตรวจสอบ">
              <TabsTrigger value="pending" count={counts?.pendingCount}>
                รอตรวจสอบ
              </TabsTrigger>
              <TabsTrigger value="tickets" count={counts?.activeTicketCount}>
                เคสปัญหา
              </TabsTrigger>
            </TabsList>
          }
        />
        <ResultFilters
          query={showTickets ? ticketQuery : queueQuery}
          onQuery={showTickets ? setTicketQuery : setQueueQuery}
          label={showTickets ? "ค้นหาเคสปัญหา" : "ค้นหารายงาน"}
          placeholder={
            showTickets ? "รหัสเคส หัวข้อ สถานที่ หรือชื่อผู้แจ้ง" : "รหัสรายงาน หัวข้อ สถานที่ หรือชื่อผู้แจ้ง"
          }
          onClear={() => {
            if (showTickets) {
              setTicketQuery("");
              setStatus("all");
              setSeverity("all");
            } else {
              setQueueQuery("");
              setAi("all");
              setReviewability("all");
            }
          }}
        >
          {showTickets ? (
            <>
              <Choice
                label="สถานะเคส"
                value={status}
                options={[{ value: "all", label: "ทั้งหมด (กำลังดำเนินการ)" }, ...ticketStatuses]}
                onChange={setStatus}
              />
              <Choice
                label="ระดับความรุนแรง"
                value={severity}
                options={[allResults, ...labelOptions(severityLabels)]}
                onChange={setSeverity}
              />
            </>
          ) : (
            <>
              <Choice label="สถานะ AI" value={ai} options={aiOptions} onChange={setAi} />
              <Choice
                label="สิทธิ์ตรวจสอบ"
                value={reviewability}
                options={[
                  allResults,
                  { value: "allowed", label: "ตรวจสอบได้" },
                  { value: "blocked", label: "รายงานของคุณ" },
                ]}
                onChange={setReviewability}
              />
            </>
          )}
        </ResultFilters>
        <TabsContent value="pending" className="grid gap-4">
          {queue.result.status === "loading" && !queuePageData && (
            <ReviewerListSkeleton label="กำลังโหลดรายงาน" />
          )}
          {queue.result.status === "error" && (
            <ReviewerError
              message={reviewerErrorMessage(queue.result.error)}
              retry={queue.reload}
            />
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
                            data-tone={
                              report.latestAiRun.status === "COMPLETED"
                                ? "success"
                                : report.latestAiRun.status === "FAILED"
                                  ? "warning"
                                  : "info"
                            }
                          >
                            {report.latestAiRun.status === "COMPLETED"
                              ? "AI วิเคราะห์แล้ว"
                              : report.latestAiRun.status === "FAILED"
                                ? "AI วิเคราะห์ไม่สำเร็จ"
                                : "AI กำลังวิเคราะห์"}
                          </Badge>
                        )}
                      {report.isSelfReported && (
                        <Badge variant="outline">
                          <LockKeyhole aria-hidden="true" /> รายงานของคุณ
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
                    <Button asChild variant={report.isSelfReported ? "outline" : "default"}>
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
      </Tabs>
    </PageFrame>
  );
}
