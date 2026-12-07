"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  CopyPlus,
  FileEdit,
  FileText,
  Plus,
  Slash,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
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
import { cancelPendingReport, duplicateReportToDraft, listMyReports } from "@/lib/api/reports";
import type { ReportStatus } from "@/types/domain";
import { asReport, reportErrorMessage } from "../liveReport";
import { ReporterAccess, ReportLoadError } from "../components/ReporterAccess";
import { allResults, ResultFilters } from "@/components/shared/ResultFilters";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { usePagination } from "@/hooks/usePagination";
import { ReportListCard } from "../components/ReportListCard";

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
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const debounced = useDebouncedValue(query.trim());
  const pagination = usePagination(JSON.stringify([filter, debounced]));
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
          page: requestedPage,
          pageSize: size,
          q: debounced,
          status: filter === "all" ? undefined : (filter as ReportStatus),
        },
        signal,
      ),
    [requestedPage, size, debounced, filter],
  );
  const resource = useApiResource(load);
  const response =
    resource.result.status === "ready" ? resource.result.value : resource.previousValue;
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

  const actionsDisabled = !!cancelling || !!duplicating || resource.isRefreshing;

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
  const stats: {
    key: "all" | ReportStatus;
    label: string;
    value: number;
    icon: typeof FileText;
    dot: string;
  }[] = [
    { key: "all", label: "ทั้งหมด", value: counts.total, icon: FileText, dot: "bg-primary" },
    {
      key: "PENDING_REVIEW",
      label: "รอตรวจสอบ",
      value: counts.pendingReview,
      icon: Clock,
      dot: "bg-[var(--color-warning)]",
    },
    {
      key: "CONFIRMED",
      label: "ยืนยันแล้ว",
      value: counts.confirmed,
      icon: CheckCircle2,
      dot: "bg-[var(--color-success)]",
    },
    {
      key: "DRAFT",
      label: "ฉบับร่าง",
      value: counts.draft,
      icon: FileEdit,
      dot: "bg-[var(--color-border-strong)]",
    },

    {
      key: "REJECTED" as const,
      label: "ปฏิเสธ",
      value: counts.rejected,
      icon: Ban,
      dot: "bg-[var(--color-danger)]",
    },
    {
      key: "CANCELLED" as const,
      label: "ยกเลิก",
      value: counts.cancelled,
      icon: Slash,
      dot: "bg-muted-foreground/40",
    },
  ];

  const shareTotal = Math.max(
    1,
    counts.confirmed + counts.pendingReview + counts.draft + counts.rejected + counts.cancelled,
  );
  const segments = [
    { key: "confirmed", count: counts.confirmed, color: "bg-[var(--color-success)]" },
    { key: "pending", count: counts.pendingReview, color: "bg-[var(--color-warning)]" },
    { key: "draft", count: counts.draft, color: "bg-[var(--color-border-strong)]" },
    { key: "rejected", count: counts.rejected, color: "bg-[var(--color-danger)]" },
    { key: "cancelled", count: counts.cancelled, color: "bg-muted-foreground/30" },
  ].filter((segment) => segment.count > 0);

  return (
    <PageFrame wide>
      <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
        <div className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
          <div className="grid min-w-0 gap-1.5">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
              รายงานของฉัน
            </h1>
            <p className="text-sm text-muted-foreground">มหาวิทยาลัยเกษตรศาสตร์ วิทยาเขตบางเขน</p>
            {counts.total > 0 && (
              <div
                aria-hidden="true"
                className="mt-1.5 flex h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted"
              >
                {segments.map((segment) => (
                  <span
                    key={segment.key}
                    className={segment.color}
                    style={{ width: `${(segment.count / shareTotal) * 100}%` }}
                  />
                ))}
              </div>
            )}
          </div>
          {canWrite && (
            <Button asChild>
              <Link href="/reports/new">
                <Plus aria-hidden="true" /> แจ้งปัญหา
              </Link>
            </Button>
          )}
        </div>

        <nav
          aria-label="กรองตามสถานะจากสรุป"
          className={cn(
            "grid grid-cols-2 divide-x divide-y divide-border border-t border-border bg-muted/35 sm:grid-cols-3",
            "lg:grid-cols-6 lg:divide-y-0",
          )}
        >
          {stats.map(({ key, label, value, icon: Icon, dot }) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(active && key !== "all" ? "all" : key)}
                className={cn(
                  "flex min-h-14 cursor-pointer items-center justify-between gap-2 px-4 py-3 text-left transition-colors sm:grid sm:gap-1 focus-visible:outline-[1.5px] focus-visible:-outline-offset-2 focus-visible:outline-primary",
                  active
                    ? "border-t-2 border-t-primary bg-card text-foreground"
                    : "text-muted-foreground hover:bg-card/60 hover:text-foreground",
                )}
              >
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <span className={cn("size-2 shrink-0 rounded-full", dot)} aria-hidden="true" />
                  <Icon size={13} className="shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </span>
                <span className="text-xl font-semibold text-foreground tabular-nums">{value}</span>
              </button>
            );
          })}
        </nav>
      </header>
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
        }}
      >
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
      <PaginationBar {...page.controls} disabled={resource.isRefreshing} />
    </PageFrame>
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
