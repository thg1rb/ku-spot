"use client";

import type { Dispatch, SetStateAction } from "react";

import type { Report } from "@/types/domain";

import type { ReportDetail } from "@/lib/api/reports";

import type { PageSize } from "@/components/shared/PaginationBar";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { ArrowRight, CopyPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Choice, ErrorNotice, labelOptions, PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { reportStatusLabels } from "@/components/shared/Badges";
import { formatThaiDateTime } from "@/lib/format";
import { useCallback, useRef, useState } from "react";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useApiResource } from "@/lib/api/useApiResource";
import { CampusHistoryChoice } from "@/components/shared/CampusChoice";
import { cancelPendingReport, duplicateReportToDraft, listMyReports } from "@/lib/api/reports";
import type { ReportStatus } from "@/types/domain";
import { asReport, reportErrorMessage } from "../liveReport";
import { ReporterAccess, ReportLoadError } from "../components/ReporterAccess";
import { allResults, ResultFilters } from "@/components/shared/ResultFilters";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { usePagination } from "@/hooks/usePagination";
import { ReportListCard } from "../components/ReportListCard";
import { MyReportsHeader } from "./MyReportsHeader";

function MyReportsLoading() {
  return (
    <PageFrame wide>
      <div role="status" className="grid gap-5">
        <span className="sr-only">กำลังโหลดรายงานของฉัน…</span>
        <Skeleton className="h-44 w-full rounded-lg" />
        <Skeleton className="h-20 w-full rounded-lg" />
        <div className="grid gap-3">
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-36 w-full rounded-lg" />
          ))}
        </div>
      </div>
    </PageFrame>
  );
}

function ReportList({ canWrite }: { canWrite: boolean }) {
  const router = useRouter();
  const [campusId, setCampusId] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const debounced = useDebouncedValue(query.trim());
  const pagination = usePagination(JSON.stringify([filter, debounced, campusId]));
  const { requestedPage, size, setPage } = pagination;
  const [cancelling, setCancelling] = useState<string>();
  const cancellingRef = useRef(false);
  const [duplicating, setDuplicating] = useState<string>();
  const duplicatingRef = useRef(false);
  const [error, setError] = useState("");
  const load = useCallback(
    (signal: AbortSignal) =>
      listMyReports(
        {
          campusId: campusId || undefined,
          page: requestedPage,
          pageSize: size,
          q: debounced,
          status: filter === "all" ? undefined : (filter as ReportStatus),
        },
        signal,
      ),
    [requestedPage, size, debounced, filter, campusId],
  );
  const resource = useApiResource(load);
  const response =
    resource.result.status === "ready" ? resource.result.value : resource.previousValue;
  const { duplicate, cancel } = useReportActions({
    duplicatingRef,
    cancellingRef,
    resource,
    setDuplicating,
    setCancelling,
    setError,
    router,
  });
  if (!response) {
    if (resource.result.status === "error")
      return <ReportLoadError error={resource.result.error} reload={resource.reload} />;
    return <MyReportsLoading />;
  }
  if (
    resource.result.status === "ready" &&
    requestedPage > Math.max(1, resource.result.value.pagination.totalPages)
  ) {
    setPage(Math.max(1, resource.result.value.pagination.totalPages));
  }

  const page = {
    items: response.items.map(asReport),
    controls: {
      ...pagination.controls(response.pagination.totalItems, response.pagination.page),
      size: response.pagination.pageSize,
    },
  };
  const counts = response.counts;

  const actionsDisabled = Boolean(cancelling || duplicating || resource.isRefreshing);

  return (
    <PageFrame wide>
      <MyReportsHeader counts={counts} canWrite={canWrite} filter={filter} setFilter={setFilter} />
      <MyReportsFilters
        campusId={campusId}
        setCampusId={setCampusId}
        query={query}
        setQuery={setQuery}
        setFilter={setFilter}
        filter={filter}
      />
      {error && <ErrorNotice message={error} />}
      {resource.isRefreshing && (
        <p role="status" className="text-sm text-muted-foreground">
          กำลังอัปเดตรายงาน…
        </p>
      )}
      {resource.result.status === "error" && (
        <LoadErrorState resource="report" error={resource.result.error} reload={resource.reload} />
      )}
      {page.items.length === 0 && <EmptyState title="ไม่พบรายงานที่ตรงกับตัวกรอง" />}
      <MyReportCards
        page={page}
        canWrite={canWrite}
        actionsDisabled={actionsDisabled}
        cancel={cancel}
        duplicate={duplicate}
        duplicating={duplicating}
      />
      <PaginationBar {...page.controls} disabled={resource.isRefreshing} />
    </PageFrame>
  );
}

function MyReportsFilters({
  campusId,
  setCampusId,
  query,
  setQuery,
  setFilter,
  filter,
}: {
  campusId: string;
  setCampusId: (id: string) => void;
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  setFilter: Dispatch<SetStateAction<string>>;
  filter: string;
}) {
  return (
    <ResultFilters
      label="ค้นหารายงาน"
      placeholder="ค้นหาเลขรายงาน หัวข้อ หรือสถานที่…"
      query={query}
      onQuery={(value) => {
        setQuery(value);
      }}
      onClear={() => {
        setQuery("");
        setFilter("all");
        setCampusId("");
      }}
    >
      <div className="w-full sm:w-52">
        <CampusHistoryChoice value={campusId} onChange={setCampusId} />
      </div>
      <div className="w-full sm:w-52">
        <Choice
          label="สถานะรายงาน"
          value={filter}
          options={[allResults, ...labelOptions(reportStatusLabels)]}
          onChange={(next) => {
            setFilter(next);
          }}
        />
      </div>
    </ResultFilters>
  );
}

function MyReportCards({
  page,
  canWrite,
  actionsDisabled,
  cancel,
  duplicate,
  duplicating,
}: {
  page: {
    items: (Report & Pick<ReportDetail, "ticketNumber">)[];
    controls: {
      size: PageSize;
      page: number;
      total: number;
      onPage: (page: number) => void;
      onSize: (nextSize: PageSize) => void;
    };
  };
  canWrite: boolean;
  actionsDisabled: boolean;
  cancel: (id: string) => Promise<void>;
  duplicate: (id: string) => Promise<void>;
  duplicating: string | undefined;
}) {
  return (
    <ul className="grid gap-3">
      {page.items.map((report) => {
        const linkedTicketNumber =
          report.status === "CONFIRMED" &&
          "ticketNumber" in report &&
          typeof report.ticketNumber === "string"
            ? report.ticketNumber
            : null;
        const aside = (
          <ReportActions
            report={report}
            canWrite={canWrite}
            actionsDisabled={actionsDisabled}
            cancel={cancel}
            duplicate={duplicate}
            duplicating={duplicating}
            linkedTicketNumber={linkedTicketNumber}
          />
        );

        return (
          <ReportListCard key={report.id} report={report} statusAccent aside={aside}>
            {report.campusName && (
              <p className="text-xs font-medium text-muted-foreground">{report.campusName}</p>
            )}
            {report.status === "DRAFT" && canWrite && (
              <p className="text-xs text-muted-foreground">ฉบับร่างเก็บไว้ 30 วันนับจากวันที่สร้าง</p>
            )}
            {report.rejectionReason && (
              <p className="rounded-md border border-[var(--color-danger-border)] border-l-2 border-l-[var(--color-danger)] bg-[var(--color-danger-bg)] px-3 py-2 text-xs whitespace-pre-wrap text-[var(--color-danger)]">
                เหตุผลการปฏิเสธ · {report.rejectionReason}
              </p>
            )}
            {report.status === "CANCELLED" && (
              <p className="text-xs text-muted-foreground">
                ยกเลิกเมื่อ {formatThaiDateTime(report.cancelledAt)} · เก็บประวัติไว้ 30 วัน
              </p>
            )}
          </ReportListCard>
        );
      })}
    </ul>
  );
}

export default function MyReportsScreen() {
  return (
    <ReporterAccess path="/my-reports">
      {(access) => <ReportList key={access.userId} canWrite={access.canWrite} />}
    </ReporterAccess>
  );
}

function ReportActions({
  report,
  canWrite,
  actionsDisabled,
  cancel,
  duplicate,
  duplicating,
  linkedTicketNumber,
}: {
  report: { status: ReportStatus; id: string; reportNumber: string | null };
  canWrite: boolean;
  actionsDisabled: boolean;
  cancel: (id: string) => Promise<void>;
  duplicate: (id: string) => Promise<void>;
  duplicating: string | undefined;
  linkedTicketNumber: string | null;
}) {
  if (report.status === "DRAFT" && canWrite)
    return (
      <Button asChild variant="outline">
        <Link href={`/reports/new?draftId=${report.id}`}>
          แก้ไขต่อ
          <ArrowRight aria-hidden="true" />
        </Link>
      </Button>
    );
  if (report.status === "PENDING_REVIEW" && canWrite)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline">
          <Link href={`/my-reports/${report.reportNumber}/edit`}>แก้ไขรายงาน</Link>
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" disabled={actionsDisabled}>
              ยกเลิกรายงาน
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>ยกเลิกรายงาน {report.reportNumber}</AlertDialogTitle>
              <AlertDialogDescription>
                รายงานจะออกจากคิวตรวจสอบ และเก็บประวัติการยกเลิกไว้ 30 วัน
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>กลับ</AlertDialogCancel>
              <AlertDialogAction disabled={actionsDisabled} onClick={() => void cancel(report.id)}>
                ยืนยันยกเลิกรายงาน
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    );
  if (canWrite && (report.status === "REJECTED" || report.status === "CANCELLED"))
    return (
      <Button
        variant="outline"
        className="min-h-11"
        disabled={actionsDisabled}
        aria-busy={duplicating === report.id}
        onClick={() => void duplicate(report.id)}
      >
        <CopyPlus aria-hidden="true" />
        {duplicating === report.id ? "กำลังคัดลอก…" : "คัดลอกเป็นฉบับร่างใหม่"}
      </Button>
    );
  if (linkedTicketNumber)
    return (
      <Button asChild variant="outline">
        <Link href={`/tickets/${linkedTicketNumber}`}>
          ดูเรื่อง {linkedTicketNumber}
          <ArrowRight aria-hidden="true" />
        </Link>
      </Button>
    );
  return null;
}

function useReportActions({
  duplicatingRef,
  cancellingRef,
  resource,
  setDuplicating,
  setCancelling,
  setError,
  router,
}: {
  duplicatingRef: React.RefObject<boolean>;
  cancellingRef: React.RefObject<boolean>;
  resource: Pick<ReturnType<typeof useApiResource>, "isRefreshing" | "reload">;
  setDuplicating: (value: string | undefined) => void;
  setCancelling: (value: string | undefined) => void;
  setError: (value: string) => void;
  router: ReturnType<typeof useRouter>;
}) {
  async function duplicate(id: string) {
    if (duplicatingRef.current || cancellingRef.current || resource.isRefreshing) return;
    duplicatingRef.current = true;
    setDuplicating(id);
    setError("");
    try {
      const draft = await duplicateReportToDraft(id);
      toast.success("คัดลอกข้อมูลและรูปภาพเป็นฉบับร่างใหม่แล้ว");
      router.push(`/reports/new?draftId=${draft.id}`);
    } catch (cause) {
      setError(reportErrorMessage(cause));
      setDuplicating(undefined);
      duplicatingRef.current = false;
    }
  }

  async function cancel(id: string) {
    if (cancellingRef.current || duplicatingRef.current || resource.isRefreshing) return;
    setError("");
    setCancelling(id);
    cancellingRef.current = true;
    try {
      await cancelPendingReport(id);
      resource.reload();
      toast.success("ยกเลิกรายงานแล้ว");
    } catch (cause) {
      setError(reportErrorMessage(cause));
      resource.reload();
    } finally {
      setCancelling(undefined);
      cancellingRef.current = false;
    }
  }
  return { duplicate, cancel };
}
