"use client";

import { getPublicMasterData } from "@/lib/api/masterdata";
import { useLiveSession } from "@/features/auth/LiveSession";

import Link from "next/link";
import { useCallback, useState, type ReactNode } from "react";
import { Clock, GitMerge, Layers } from "lucide-react";
import { Choice, labelOptions, PageFrame } from "@/components/shared/Controls";
import { allResults, ResultFilters } from "@/components/shared/ResultFilters";
import { severityLabels, ticketStatusLabels } from "@/components/shared/Badges";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { usePagination } from "@/hooks/usePagination";
import { listReviewerQueue, listReviewerTickets } from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import type { AIAnalysisStatus, Severity, TicketStatus } from "@/types/domain";

const ticketStatuses = labelOptions(ticketStatusLabels);
const aiOptions = [
  allResults,
  { value: "NOT_RUN", label: "ยังไม่มีผลวิเคราะห์" },
  { value: "PENDING", label: "รอผลวิเคราะห์" },
  { value: "COMPLETED", label: "วิเคราะห์แล้ว" },
  { value: "FAILED", label: "วิเคราะห์ไม่สำเร็จ" },
];

import { PendingReportResults, TicketResults } from "./ReviewerQueueResults";

function ReviewerQueueHeader({
  counts,
  campusName,
  tabs,
  actions,
}: {
  counts?: {
    pendingCount: number;
    activeTicketCount: number;
  };
  campusName?: string;
  tabs: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid content-between gap-4 p-5 sm:p-6">
          <div className="grid gap-1">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
              คิวตรวจสอบรายงาน
            </h1>
            <p className="text-sm text-muted-foreground">{campusName ?? "มหาวิทยาลัยเกษตรศาสตร์"}</p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {tabs}
            {actions}
          </div>
        </div>
        <dl className="grid divide-y divide-border border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
          <div className="flex items-center justify-between gap-4 px-5 py-4">
            <dt className="flex items-center gap-2 text-sm text-muted-foreground">
              <Clock size={15} className="shrink-0 text-primary" aria-hidden="true" />
              รอตรวจสอบ
            </dt>
            <dd className="text-2xl font-semibold leading-tight text-foreground tabular-nums sm:text-3xl">
              {counts ? counts.pendingCount : "—"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-5 py-4">
            <dt className="flex items-center gap-2 text-sm text-muted-foreground">
              <Layers size={15} className="shrink-0 text-primary" aria-hidden="true" />
              เคสที่กำลังดำเนินการ
            </dt>
            <dd className="text-2xl font-semibold leading-tight text-foreground tabular-nums sm:text-3xl">
              {counts ? counts.activeTicketCount : "—"}
            </dd>
          </div>
        </dl>
      </div>
    </header>
  );
}

export function LiveReviewerQueue() {
  const { session } = useLiveSession();
  const reviewerCampusId = session.user?.reviewerCampusId;
  const master = useApiResource(getPublicMasterData, !!reviewerCampusId);
  const campusName =
    master.result.status === "ready"
      ? master.result.value.campuses?.find(({ id }) => id === reviewerCampusId)?.nameTh
      : undefined;
  const {
    showTickets,
    ticketQuery,
    queueQuery,
    setTicketQuery,
    setQueueQuery,
    status,
    setStatus,
    severity,
    setSeverity,
    ai,
    setAi,
    tab,
    setTab,
    queue,
    queuePageData,
    queueControls,
    tickets,
    ticketsPageData,
    ticketControls,
    counts,
  } = useReviewerQueue();

  return (
    <PageFrame wide>
      <Tabs value={tab} onValueChange={setTab} className="grid min-w-0 gap-5">
        <ReviewerQueueHeader
          counts={counts}
          campusName={campusName}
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
          actions={
            <Button asChild variant="outline" size="sm">
              <Link href="/reviewer/tickets/merge">
                <GitMerge aria-hidden="true" />
                รวมเคสซ้ำซ้อน
              </Link>
            </Button>
          }
        />
        <QueueFilters
          {...{
            showTickets,
            ticketQuery,
            queueQuery,
            setTicketQuery,
            setQueueQuery,
            status,
            setStatus,
            severity,
            setSeverity,
            ai,
            setAi,
          }}
        />
        <PendingReportResults {...{ queue, queuePageData, queueControls }} />
        <TicketResults {...{ tickets, ticketsPageData, ticketControls }} />
      </Tabs>
    </PageFrame>
  );
}

function useReviewerQueue() {
  const [tab, setTab] = useState("pending");
  const [queueQuery, setQueueQuery] = useState("");
  const [ticketQuery, setTicketQuery] = useState("");
  const [ai, setAi] = useState("all");
  const [status, setStatus] = useState("all");
  const [severity, setSeverity] = useState("all");
  const reportSearch = useDebouncedValue(queueQuery.trim());
  const ticketSearch = useDebouncedValue(ticketQuery.trim());
  const {
    requestedPage: queuePage,
    size: queueSize,
    controls: queueControls,
  } = usePagination(JSON.stringify([reportSearch, ai]));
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
            aiStatus: ai === "all" ? undefined : (ai as AIAnalysisStatus | "NOT_RUN"),
          },
          signal,
        ),
      [reportSearch, queuePage, queueSize, ai],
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
  return {
    showTickets,
    ticketQuery,
    queueQuery,
    setTicketQuery,
    setQueueQuery,
    status,
    setStatus,
    severity,
    setSeverity,
    ai,
    setAi,
    tab,
    setTab,
    queue,
    queuePageData,
    queueControls,
    tickets,
    ticketsPageData,
    ticketControls,
    counts,
  };
}

export type QueueModel = ReturnType<typeof useReviewerQueue>;

function QueueFilters({
  showTickets,
  ticketQuery,
  queueQuery,
  setTicketQuery,
  setQueueQuery,
  status,
  setStatus,
  severity,
  setSeverity,
  ai,
  setAi,
}: Pick<
  QueueModel,
  | "showTickets"
  | "ticketQuery"
  | "queueQuery"
  | "setTicketQuery"
  | "setQueueQuery"
  | "status"
  | "setStatus"
  | "severity"
  | "setSeverity"
  | "ai"
  | "setAi"
>) {
  return (
    <ResultFilters
      query={showTickets ? ticketQuery : queueQuery}
      onQuery={showTickets ? setTicketQuery : setQueueQuery}
      label={showTickets ? "ค้นหาเคสปัญหา" : "ค้นหารายงาน"}
      placeholder={showTickets ? "รหัสเคส หัวข้อ สถานที่ หรือชื่อผู้แจ้ง" : "รหัสรายงาน หัวข้อ สถานที่ หรือชื่อผู้แจ้ง"}
      onClear={() => {
        if (showTickets) {
          setTicketQuery("");
          setStatus("all");
          setSeverity("all");
        } else {
          setQueueQuery("");
          setAi("all");
        }
      }}
    >
      {showTickets ? (
        <>
          <div className="w-full shrink-0 sm:w-52">
            <Choice
              label="สถานะเคส"
              value={status}
              options={[{ value: "all", label: "ทั้งหมด (กำลังดำเนินการ)" }, ...ticketStatuses]}
              onChange={setStatus}
            />
          </div>
          <div className="w-full shrink-0 sm:w-44">
            <Choice
              label="ระดับความรุนแรง"
              value={severity}
              options={[allResults, ...labelOptions(severityLabels)]}
              onChange={setSeverity}
            />
          </div>
        </>
      ) : (
        <div className="w-full shrink-0 sm:w-52">
          <Choice label="สถานะ AI" value={ai} options={aiOptions} onChange={setAi} />
        </div>
      )}
    </ResultFilters>
  );
}
