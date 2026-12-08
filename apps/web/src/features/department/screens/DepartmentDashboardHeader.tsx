import {
  DepartmentHeaderMetric,
  DepartmentHeaderName,
  DepartmentSummaryHeader,
} from "../components/DepartmentSummaryHeader";
import { type ReactNode } from "react";
import Link from "next/link";
import { BarChart3, CheckCircle2, Filter, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { type DepartmentTickets } from "@/lib/api/department";

export function DepartmentDashboardHeader({
  summary,
  filteredTotal,
  tabs,
}: {
  summary?: DepartmentTickets["summary"];
  filteredTotal?: number;
  tabs: ReactNode;
}) {
  return (
    <DepartmentSummaryHeader
      sidebar={
        <dl className="grid grid-rows-[auto_1fr] border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
          <div className="flex items-baseline justify-between gap-3 px-4 py-3.5 sm:grid sm:gap-1">
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Layers size={14} className="shrink-0" aria-hidden="true" />
              เรื่องที่เปิดอยู่
            </dt>
            <dd className="text-3xl font-semibold leading-tight text-foreground tabular-nums">
              {summary ? summary.activeCount : <Skeleton className="h-8 w-12" />}
            </dd>
          </div>
          <div className="grid grid-cols-2 divide-x divide-border border-t border-border">
            <DepartmentHeaderMetric icon={CheckCircle2} label="แก้ไขเสร็จแล้ว" valueClass="text-xl">
              {summary ? summary.resolvedCount : <Skeleton className="h-6 w-10" />}
            </DepartmentHeaderMetric>
            <DepartmentHeaderMetric icon={Filter} label="เรื่องตามตัวกรอง" valueClass="text-xl">
              {(function renderTicketCount() {
                if (summary) {
                  if (filteredTotal !== undefined) return filteredTotal;
                  return "—";
                }
                return <Skeleton className="h-6 w-10" />;
              })()}
            </DepartmentHeaderMetric>
          </div>
        </dl>
      }
    >
      <div className="grid gap-1.5">
        <DepartmentHeaderName name={summary?.departmentName} />
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
          รายการงานของหน่วยงาน
        </h1>
        <p className="text-sm text-muted-foreground">
          ติดตาม ดำเนินการ และอัปเดตผลแก้ไขเคสที่ได้รับมอบหมาย
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {tabs}
        <Button asChild variant="outline" size="sm">
          <Link href="/department/analytics">
            <BarChart3 aria-hidden="true" />
            สถิติหน่วยงาน
          </Link>
        </Button>
      </div>
    </DepartmentSummaryHeader>
  );
}
