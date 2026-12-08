"use client";

import type { Severity, TicketStatus } from "@/types/domain";

import type { AnalyticsSatisfaction } from "@/types/domain";

import { useState } from "react";
import { CheckCircle2, Clock, FileText, Layers, Users } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { severityLabels, ticketStatusLabels } from "@/components/shared/Badges";
import { PageFrame } from "@/components/shared/Controls";
import { matchesSearch } from "@/components/shared/ResultFilters";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { FeedbackScores } from "@/features/tickets/components/TicketFeedbackPanel";
import { getDepartmentAnalytics, type DepartmentAnalytics } from "@/lib/api/analytics";
import { useApiResource } from "@/lib/api/useApiResource";
import { DissatisfactionReasons } from "@/components/shared/DissatisfactionReasons";
import { isActiveTicket } from "@/lib/domain/permissions";
import { cn } from "@/lib/utils";
import { DepartmentAccess } from "../liveDepartment";
import { DepartmentOverviewHeader } from "./DepartmentOverviewHeader";
import { DepartmentAnalyticsTable } from "./DepartmentAnalyticsTable";

function DepartmentAnalyticsLoading() {
  return (
    <PageFrame wide>
      <div role="status" className="grid gap-5">
        <span className="sr-only">กำลังโหลดสถิติผลการดำเนินงาน…</span>
        <Skeleton className="h-11 w-44 rounded-md" />
        <Skeleton className="h-36 w-full rounded-lg" />
        <Skeleton className="h-24 w-full rounded-lg" />
        <div className="grid gap-5 lg:grid-cols-2">
          <Skeleton className="h-72 w-full rounded-lg" />
          <Skeleton className="h-72 w-full rounded-lg" />
        </div>
        <Skeleton className="h-64 w-full rounded-lg" />
      </div>
    </PageFrame>
  );
}

export default function DepartmentAnalyticsScreen() {
  return (
    <DepartmentAccess path="/department/analytics">
      <LiveDepartmentAnalytics />
    </DepartmentAccess>
  );
}

function LiveDepartmentAnalytics() {
  const { result, reload } = useApiResource(getDepartmentAnalytics);
  if (result.status === "loading") return <DepartmentAnalyticsLoading />;
  if (result.status === "error")
    return (
      <PageFrame wide>
        <LoadErrorState resource="analytics" error={result.error} reload={reload} />
      </PageFrame>
    );
  return <DepartmentOverview data={result.value} />;
}

const statusOrder = [
  { key: "CONFIRMED", label: ticketStatusLabels.CONFIRMED, bar: "bg-[var(--chart-confirmed)]" },
  {
    key: "IN_PROGRESS",
    label: ticketStatusLabels.IN_PROGRESS,
    bar: "bg-[var(--chart-in-progress)]",
  },
  {
    key: "WAITING_INFORMATION",
    label: ticketStatusLabels.WAITING_INFORMATION,
    bar: "bg-[var(--chart-waiting)]",
  },
  { key: "RESOLVED", label: ticketStatusLabels.RESOLVED, bar: "bg-[var(--chart-resolved)]" },
] as const;

const severityOrder = [
  { key: "CRITICAL", label: severityLabels.CRITICAL, bar: "bg-[var(--chart-danger)]" },
  { key: "HIGH", label: severityLabels.HIGH, bar: "bg-[var(--chart-waiting)]" },
  { key: "MEDIUM", label: severityLabels.MEDIUM, bar: "bg-[var(--chart-medium)]" },
  { key: "LOW", label: severityLabels.LOW, bar: "bg-[var(--chart-low)]" },
] as const;

function DepartmentOverview({ data }: { data: DepartmentAnalytics }) {
  const { departmentName, summary: stats, satisfaction, tickets } = data;
  const [scope, setScope] = useState<"all" | "active" | "resolved">("all");
  const [query, setQuery] = useState("");

  const resolvedRate =
    stats.ticketCount > 0 ? Math.round((stats.resolvedCount / stats.ticketCount) * 100) : 0;

  const filteredTickets = tickets.filter((item) => {
    function matchesScope() {
      if (scope === "all") return true;
      if (scope === "active") return isActiveTicket(item.status);
      return item.status === "RESOLVED";
    }

    const scopeMatch = matchesScope();
    return scopeMatch && matchesSearch(query, item.ticketNumber, item.title);
  });

  const kpis = [
    { label: "เรื่องที่รับผิดชอบ", value: stats.ticketCount, icon: Layers },
    { label: "เรื่องที่เปิดอยู่", value: stats.activeCount, icon: Clock },
    { label: "แก้ไขเสร็จแล้ว", value: stats.resolvedCount, icon: CheckCircle2 },
    { label: "รายงานที่ยืนยันแล้ว", value: stats.reportCount, icon: FileText },
    { label: "ผู้ได้รับผลกระทบ", value: stats.affectedUserCount, icon: Users },
  ];

  const ticketTotal = Math.max(1, tickets.length);

  return (
    <PageFrame wide>
      <BackButton
        href="/department"
        label="กลับรายการงานของหน่วยงาน"
        breadcrumb={{ parent: "งานหน่วยงาน", current: "สถิติผลการดำเนินงาน" }}
      />

      <DepartmentOverviewHeader
        departmentName={departmentName}
        resolvedRate={resolvedRate}
        stats={stats}
        satisfaction={satisfaction}
      />

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3 lg:grid-cols-5">
        {kpis.map(({ label, value, icon: Icon }) => (
          <div key={label} className="grid content-between gap-1.5 bg-card px-4 py-3.5">
            <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Icon size={14} className="shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </dt>
            <dd className="text-2xl font-semibold text-foreground tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <DepartmentBreakdowns
        tickets={tickets}
        ticketTotal={ticketTotal}
        satisfaction={satisfaction}
      />

      <DissatisfactionReasons reasons={satisfaction.dissatisfactionReasons} />

      <DepartmentAnalyticsTable
        filteredTickets={filteredTickets}
        tickets={tickets}
        scope={scope}
        setScope={setScope}
        query={query}
        setQuery={setQuery}
      />
    </PageFrame>
  );
}

function DepartmentBreakdowns({
  tickets,
  ticketTotal,
  satisfaction,
}: {
  tickets: {
    id: string;
    ticketNumber: string;
    title: string;
    status: TicketStatus;
    severity: Severity;
    confirmedReportCount: number;
    confirmedAt: string;
    resolvedAt: string | null;
  }[];
  ticketTotal: number;
  satisfaction: AnalyticsSatisfaction;
}) {
  function renderDistribution<Key extends string>(
    order: ReadonlyArray<{ key: Key; label: string; bar: string }>,
    countFor: (key: Key) => number,
  ) {
    return order.map(({ key, label, bar }) => (
      <DepartmentDistributionBar
        key={key}
        label={label}
        bar={bar}
        count={countFor(key)}
        ticketTotal={ticketTotal}
        hasTickets={tickets.length > 0}
      />
    ));
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="campus-panel grid min-w-0 content-start overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
          <h2 className="text-base font-semibold text-foreground">สัดส่วนสถานะและความรุนแรง</h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            ทั้งหมด {tickets.length} เรื่อง
          </span>
        </div>
        <div className="grid gap-5 p-4 sm:p-5">
          <div className="grid gap-2.5">
            <h3 className="text-xs font-medium text-muted-foreground">แยกตามสถานะเรื่อง</h3>
            {renderDistribution(
              statusOrder,
              (key) => tickets.filter((ticket) => ticket.status === key).length,
            )}
          </div>

          <div className="grid gap-2.5 border-t border-border pt-4">
            <h3 className="text-xs font-medium text-muted-foreground">แยกตามระดับความรุนแรง</h3>
            {renderDistribution(
              severityOrder,
              (key) => tickets.filter((ticket) => ticket.severity === key).length,
            )}
          </div>
        </div>
      </section>

      <section className="campus-panel grid min-w-0 content-start overflow-hidden">
        <div className="border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
          <h2 className="text-base font-semibold text-foreground">ผลการประเมินแยกตามด้าน</h2>
        </div>
        <div className="grid gap-3 p-4 sm:p-5">
          <FeedbackScores summary={satisfaction} />
        </div>
      </section>
    </div>
  );
}

function DepartmentDistributionBar({
  label,
  bar,
  count,
  ticketTotal,
  hasTickets,
}: {
  label: string;
  bar: string;
  count: number;
  ticketTotal: number;
  hasTickets: boolean;
}) {
  const percent = hasTickets ? Math.round((count / ticketTotal) * 100) : 0;
  return (
    <div className="grid gap-1 text-xs">
      <div className="flex items-center justify-between gap-2 tabular-nums">
        <span className="font-medium text-foreground">{label}</span>
        <span className="text-muted-foreground">
          {count} เรื่อง ({percent}%)
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div
          className={cn("campus-meter h-full rounded-full", bar)}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
