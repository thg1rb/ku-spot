"use client";

import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import { ArrowDownRight } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { PageFrame } from "@/components/shared/Controls";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getDepartmentAnalytics,
  type AnalyticsPeriod,
  type DepartmentAnalytics,
} from "@/lib/api/analytics";
import { useApiResource } from "@/lib/api/useApiResource";
import { formatDuration } from "@/lib/format";
import { DepartmentAccess } from "../liveDepartment";
import { DepartmentAnalyticsCharts } from "./DepartmentAnalyticsCharts";
import {
  analyticsSelectClass,
  defaultTicketFilters,
  DepartmentAnalyticsTable,
  type TicketFilters,
} from "./DepartmentAnalyticsTable";
import { DepartmentOverviewHeader } from "./DepartmentOverviewHeader";
import { DepartmentServiceQuality } from "./DepartmentServiceQuality";

const periods = {
  all: "ทั้งหมด",
  "7d": "7 วันที่ผ่านมา",
  "30d": "30 วันที่ผ่านมา",
} as const;

const number = new Intl.NumberFormat("th-TH-u-nu-latn");

function DepartmentAnalyticsLoading() {
  return (
    <div role="status" className="grid gap-5">
      <span className="sr-only">กำลังโหลดสถิติผลการดำเนินงาน…</span>
      <Skeleton className="h-48 w-full rounded-lg" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-24 rounded-lg" />
        ))}
      </div>
      <Skeleton className="h-36 w-full rounded-lg" />
      <Skeleton className="h-80 w-full rounded-lg" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-72 w-full rounded-lg" />
        <Skeleton className="h-72 w-full rounded-lg" />
      </div>
    </div>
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
  const [period, setPeriod] = useState<AnalyticsPeriod>("all");
  const [filters, setFilters] = useState(defaultTicketFilters);
  const tableHeading = useRef<HTMLHeadingElement>(null);
  const load = useCallback(
    (signal: AbortSignal) => getDepartmentAnalytics(period, signal),
    [period],
  );
  const { result, reload, previousValue, isRefreshing } = useApiResource(load);
  const data = result.status === "ready" ? result.value : previousValue;

  function inspect(scope: TicketFilters["scope"]) {
    setFilters({ ...defaultTicketFilters, scope });
    tableHeading.current?.focus();
  }

  return (
    <PageFrame wide>
      <BackButton href="/department" label="กลับรายการงานของหน่วยงาน" />
      {!data && result.status === "loading" ? (
        <DepartmentAnalyticsLoading />
      ) : (
        <>
          <DepartmentOverviewHeader
            data={data}
            refreshing={isRefreshing}
            controls={
              <PeriodSelector
                period={period}
                changePeriod={setPeriod}
                refreshing={isRefreshing}
                stalePeriod={result.status === "error" ? data?.period : undefined}
              />
            }
          />
          {result.status === "error" && (
            <div className="[&_[data-slot=button]]:min-h-11">
              <LoadErrorState resource="analytics" error={result.error} reload={reload} />
            </div>
          )}
          {data && (
            <div
              aria-busy={isRefreshing}
              className="grid min-w-0 gap-5 transition-opacity aria-busy:opacity-90 motion-reduce:transition-none"
            >
              <Workload summary={data.summary} onInspect={inspect} />
              {!data.summary.ticketCount && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-4">
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    ไม่มีเรื่องที่ยืนยันในช่วงเวลานี้
                  </p>
                  {period === "all" ? (
                    <Button asChild variant="outline" className="min-h-11">
                      <Link href="/department">ดูรายการงาน</Link>
                    </Button>
                  ) : (
                    <Button variant="outline" className="min-h-11" onClick={() => setPeriod("all")}>
                      ดูข้อมูลทั้งหมด
                    </Button>
                  )}
                </div>
              )}
              <TimeMetrics metrics={data.timeMetrics} />
              <DepartmentAnalyticsCharts data={data} />
              <DepartmentServiceQuality satisfaction={data.satisfaction} />
              <DepartmentAnalyticsTable
                tickets={data.tickets}
                filters={filters}
                onChange={setFilters}
                headingRef={tableHeading}
              />
            </div>
          )}
        </>
      )}
    </PageFrame>
  );
}

function PeriodSelector({
  period,
  changePeriod,
  refreshing,
  stalePeriod,
}: {
  period: AnalyticsPeriod;
  changePeriod: (period: AnalyticsPeriod) => void;
  refreshing: boolean;
  stalePeriod?: AnalyticsPeriod;
}) {
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
      <label className="grid w-full gap-1 text-xs font-medium text-muted-foreground sm:w-48">
        ช่วงเวลาที่ยืนยันเรื่อง
        <select
          className={analyticsSelectClass}
          value={period}
          onChange={(event) => changePeriod(event.target.value as AnalyticsPeriod)}
        >
          {Object.entries(periods).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p
        role="status"
        className={
          refreshing || stalePeriod ? "text-sm leading-relaxed text-muted-foreground" : "sr-only"
        }
      >
        {refreshing && "กำลังอัปเดตสถิติ…"}
        {stalePeriod && `กำลังแสดงข้อมูลช่วง ${periods[stalePeriod]}`}
      </p>
    </div>
  );
}

function Workload({
  summary,
  onInspect,
}: {
  summary: DepartmentAnalytics["summary"];
  onInspect: (scope: TicketFilters["scope"]) => void;
}) {
  const kpis = [
    { label: "เรื่องที่รับผิดชอบ", value: summary.ticketCount, scope: "all" },
    { label: "รอหน่วยงานดำเนินการ", value: summary.pendingMyDepartmentCount, scope: "pending" },
    { label: "รอหน่วยงานร่วม", value: summary.waitingOtherDepartmentsCount, scope: "waiting" },
    { label: "แก้ไขเสร็จแล้ว", value: summary.resolvedCount, scope: "resolved" },
    { label: "รายงานที่ยืนยัน", value: summary.reportCount },
    { label: "ผู้ได้รับผลกระทบ", value: summary.affectedUserCount },
  ] as const;

  return (
    <section aria-labelledby="department-workload" className="grid gap-3">
      <h2 id="department-workload" className="text-lg font-semibold">
        ปริมาณงาน
      </h2>
      <p id="department-workload-drilldown-hint" className="sr-only">
        กรองและเลื่อนไปยังตารางรายการเรื่องที่รับผิดชอบด้านล่าง
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {kpis.map((item) => {
          const content = (
            <>
              <span className="text-sm leading-relaxed font-medium text-muted-foreground">
                {item.label}
              </span>{" "}
              <span className="flex items-center justify-between gap-2 font-mono text-2xl font-semibold tabular-nums">
                {number.format(item.value)}
                {"scope" in item && (
                  <ArrowDownRight size={16} aria-hidden="true" className="shrink-0 text-primary" />
                )}
              </span>
            </>
          );
          const panelClass =
            "grid min-w-0 content-between gap-2 rounded-lg border border-border bg-card p-3 text-left sm:p-4";
          return "scope" in item ? (
            <button
              type="button"
              key={item.label}
              aria-describedby="department-workload-drilldown-hint"
              title="กรองและไปยังตารางรายการเรื่องที่รับผิดชอบ"
              onClick={() => onInspect(item.scope)}
              className={`${panelClass} cursor-pointer hover:border-primary hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring`}
            >
              {content}
            </button>
          ) : (
            <div key={item.label} className={panelClass}>
              {content}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function TimeMetrics({ metrics }: { metrics: DepartmentAnalytics["timeMetrics"] }) {
  const rows = [
    ["เวลาแก้ไขเฉลี่ย", "ตั้งแต่ยืนยันเรื่องจนแก้ไขเสร็จ", metrics.avgResolutionTimeMs],
    ["อายุเรื่องที่เปิดอยู่เฉลี่ย", "ตั้งแต่ยืนยันเรื่องจนถึงปัจจุบัน", metrics.avgAgingMs],
    ["เวลารวมตั้งแต่แจ้งถึงแก้ไข", "ตั้งแต่ส่งรายงานแรกที่ยืนยันจนแก้ไขเสร็จ", metrics.avgTotalLeadTimeMs],
    [
      "เวลาปิดงานของหน่วยงานเฉลี่ย",
      "ตั้งแต่ยืนยันเรื่องจนหน่วยงานนี้ปิดงาน",
      metrics.avgDepartmentCompletionTimeMs,
    ],
  ] as const;

  return (
    <section className="campus-panel overflow-hidden" aria-labelledby="department-time-metrics">
      <h2
        id="department-time-metrics"
        className="border-b border-border px-4 py-3 text-lg font-semibold sm:px-5"
      >
        ระยะเวลาดำเนินงาน
      </h2>
      <dl className="grid gap-px bg-border sm:grid-cols-2 xl:grid-cols-4">
        {rows.map(([label, description, value]) => (
          <div key={label} className="grid content-start gap-1 bg-card p-4 sm:px-5">
            <dt className="text-sm font-medium leading-relaxed">{label}</dt>
            <dd className="grid gap-1">
              <span className="text-xl font-semibold tabular-nums">{formatDuration(value)}</span>
              <span className="text-xs leading-relaxed text-muted-foreground">{description}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
