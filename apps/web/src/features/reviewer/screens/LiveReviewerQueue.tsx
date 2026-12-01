"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useState } from "react";
import { ClipboardCheck, LockKeyhole } from "lucide-react";
import { CampusHeading } from "@/components/shared/CampusHeading";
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

function TicketRow({ ticket }: { ticket: ReviewerTicketSummary }) {
  return (
    <li className="campus-panel grid min-w-0 gap-3 p-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
      {ticket.thumbnailUrl && (
        <div className="relative aspect-video overflow-hidden rounded-lg bg-muted sm:aspect-[4/3]">
          <Image
            src={ticket.thumbnailUrl}
            alt=""
            unoptimized
            fill
            sizes="(min-width: 640px) 144px, 100vw"
            className="object-cover"
          />
        </div>
      )}
      <div className="grid min-w-0 content-start gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm text-muted-foreground tabular-nums" translate="no">
            {ticket.ticketNumber}
          </span>
          <StatusBadge status={ticket.status} />
          <SeverityBadge level={ticket.severity} />
          {ticket.isSelfReported && (
            <Badge variant="outline">
              <LockKeyhole aria-hidden="true" /> เรื่องที่คุณแจ้ง
            </Badge>
          )}
          {ticket.pendingReevaluation?.status === "COMPLETED" && (
            <Badge variant="outline" data-tone="indigo">
              รอทบทวน AI
            </Badge>
          )}
        </div>
        <h2 className="font-semibold">{ticket.title}</h2>
        <p className="line-clamp-2 text-sm">{ticket.summary}</p>
        <p className="text-sm text-muted-foreground">
          {ticket.location.locationName} · {ticket.confirmedReportCount} รายงาน ·{" "}
          {formatThaiDateTime(ticket.confirmedAt)}
        </p>
        {!!ticket.departments.length && (
          <ul className="flex flex-wrap gap-2">
            {ticket.departments.map((dept) => (
              <li key={dept.departmentId}>
                <Badge variant="outline">
                  {dept.name}
                  {dept.isCompleted ? " · เสร็จแล้ว" : ""}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        <Button asChild variant="outline" className="justify-self-start">
          <Link href={`/reviewer/tickets/${ticket.ticketNumber}`}>
            เปิดเรื่อง {ticket.ticketNumber}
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
      <CampusHeading
        title="คิวตรวจสอบรายงาน"
        icon={ClipboardCheck}
        stats={
          counts && [
            { label: "รอตรวจสอบ", value: counts.pendingCount },
            { label: "เรื่องที่เปิดอยู่", value: counts.activeTicketCount },
            { label: "รายงานที่ตรวจสอบได้", value: counts.reviewableCount },
          ]
        }
      />
      <ResultFilters
        query={showTickets ? ticketQuery : queueQuery}
        onQuery={showTickets ? setTicketQuery : setQueueQuery}
        label={showTickets ? "ค้นหาเรื่อง" : "ค้นหารายงาน"}
        placeholder={
          showTickets ? "เลขเรื่อง หัวข้อ สถานที่ หรือชื่อผู้แจ้ง" : "เลขรายงาน หัวข้อ สถานที่ หรือชื่อผู้แจ้ง"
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
              label="สถานะเรื่อง"
              value={status}
              options={[{ value: "all", label: "ทั้งหมด (เรื่องที่เปิดอยู่)" }, ...ticketStatuses]}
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
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="มุมมองคิวตรวจสอบ">
          <TabsTrigger value="pending" count={counts?.pendingCount}>
            รอตรวจสอบ
          </TabsTrigger>
          <TabsTrigger value="tickets" count={counts?.activeTicketCount}>
            เรื่อง
          </TabsTrigger>
        </TabsList>
        <TabsContent value="pending" className="grid gap-4">
          {queue.result.status === "loading" && !queuePageData && (
            <Skeleton role="status" aria-label="กำลังโหลดรายงาน" className="h-24" />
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
                                ? "indigo"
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
                          <span className="font-mono tabular-nums">
                            {report.requestedTargetTicketNumber}
                          </span>
                        </Badge>
                      )}
                    </>
                  }
                >
                  <Button asChild variant="outline" className="justify-self-start">
                    <Link href={`/reviewer/reports/${report.reportNumber}`}>
                      เปิดรายงาน {report.reportNumber}
                    </Link>
                  </Button>
                </ReportListCard>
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
            <Skeleton role="status" aria-label="กำลังโหลดเรื่อง" className="h-24" />
          )}
          {tickets.result.status === "error" && (
            <ReviewerError
              message={reviewerErrorMessage(tickets.result.error)}
              retry={tickets.reload}
            />
          )}
          {tickets.result.status === "ready" && ticketsPageData?.items.length === 0 && (
            <EmptyState title="ไม่พบเรื่องที่ตรงกับตัวกรอง" />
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
