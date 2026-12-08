import Link from "next/link";
import { Ban, CheckCircle2, Clock, FileEdit, FileText, Plus, Slash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { listMyReports } from "@/lib/api/reports";
import type { ReportStatus } from "@/types/domain";

export function MyReportsHeader({
  counts,
  canWrite,
  filter,
  setFilter,
}: {
  counts: Awaited<ReturnType<typeof listMyReports>>["counts"];
  canWrite: boolean;
  filter: string;
  setFilter: (value: string) => void;
}) {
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

  const { shareTotal, segments } = reportStatusDistribution(counts);
  return (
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

      <MyReportsStatusNavigation stats={stats} filter={filter} setFilter={setFilter} />
    </header>
  );
}

function MyReportsStatusNavigation({
  stats,
  filter,
  setFilter,
}: {
  stats: {
    key: "all" | ReportStatus;
    label: string;
    value: number;
    icon: typeof FileText;
    dot: string;
  }[];
  filter: string;
  setFilter: (value: string) => void;
}) {
  return (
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
  );
}

function reportStatusDistribution(counts: Awaited<ReturnType<typeof listMyReports>>["counts"]) {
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

  return { shareTotal, segments };
}
