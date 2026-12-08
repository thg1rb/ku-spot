import {
  DepartmentHeaderMetric,
  DepartmentHeaderName,
  DepartmentSummaryHeader,
} from "../components/DepartmentSummaryHeader";
import type { AnalyticsSatisfaction } from "@/types/domain";
import { Clock, ThumbsUp } from "lucide-react";
import { type DepartmentAnalytics } from "@/lib/api/analytics";
import { formatSatisfactionSample } from "@/lib/domain/analytics";
import { formatDuration } from "@/lib/format";

export function DepartmentOverviewHeader({
  departmentName,
  resolvedRate,
  stats,
  satisfaction,
}: {
  departmentName: string;
  resolvedRate: number;
  stats: DepartmentAnalytics["summary"] & { avgResolutionTimeMs: number | null };
  satisfaction: AnalyticsSatisfaction;
}) {
  return (
    <DepartmentSummaryHeader
      compact
      sidebar={
        <dl className="grid grid-rows-[auto_1fr] border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
          <div className="grid gap-1.5 px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-xs text-muted-foreground">อัตราแก้ไขเสร็จสิ้น</dt>
              <dd className="text-2xl font-semibold text-foreground tabular-nums">
                {resolvedRate}%
              </dd>
            </div>
            <div aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-border">
              <div
                className="campus-meter h-full rounded-full bg-[var(--color-success)]"
                style={{ width: `${resolvedRate}%` }}
              />
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {stats.resolvedCount} จาก {stats.ticketCount} เรื่อง
            </p>
          </div>
          <div className="grid grid-cols-2 divide-x divide-border border-t border-border">
            <DepartmentHeaderMetric icon={Clock} label="เวลาแก้ไขเฉลี่ย" valueClass="text-base">
              {formatDuration(stats.avgResolutionTimeMs)}
            </DepartmentHeaderMetric>
            <DepartmentHeaderMetric icon={ThumbsUp} label="ความพึงพอใจโดยรวม" valueClass="text-base">
              {formatSatisfactionSample(satisfaction)}
            </DepartmentHeaderMetric>
          </div>
        </dl>
      }
    >
      <div className="grid gap-1.5">
        <DepartmentHeaderName name={departmentName} />
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
          สถิติผลการดำเนินงานหน่วยงาน
        </h1>
        <p className="text-sm text-muted-foreground">
          ภาพรวมปริมาณเรื่อง ความคืบหน้าการแก้ไข และคะแนนประเมินจากผู้แจ้งปัญหา
        </p>
      </div>
    </DepartmentSummaryHeader>
  );
}
