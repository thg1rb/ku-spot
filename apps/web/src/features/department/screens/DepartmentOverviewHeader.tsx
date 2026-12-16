import type { ReactNode } from "react";
import type { DepartmentAnalytics } from "@/lib/api/analytics";
import {
  DepartmentHeaderName,
  DepartmentSummaryHeader,
} from "../components/DepartmentSummaryHeader";

export function DepartmentOverviewHeader({
  data,
  refreshing,
  controls,
}: {
  data?: DepartmentAnalytics;
  refreshing: boolean;
  controls: ReactNode;
}) {
  const total = data?.summary.ticketCount ?? 0;
  const completed = data?.tickets.filter((ticket) => ticket.myDepartmentCompleted).length ?? 0;
  const rates = [
    { label: "อัตราปิดงานหน่วยงาน", count: completed },
    { label: "อัตราแก้ไขเสร็จสิ้น", count: data?.summary.resolvedCount ?? 0 },
  ];

  return (
    <DepartmentSummaryHeader
      compact
      sidebar={
        <dl
          aria-busy={refreshing}
          className="grid grid-cols-2 divide-x divide-border border-t bg-muted transition-opacity aria-busy:opacity-90 motion-reduce:transition-none lg:border-t-0 lg:border-l"
        >
          {rates.map(({ label, count }) => (
            <div key={label} className="grid content-center gap-2 p-4 sm:p-5">
              <dt className="text-sm leading-relaxed text-muted-foreground">{label}</dt>
              <dd className="grid gap-1">
                <strong className="font-mono text-2xl font-semibold text-primary tabular-nums">
                  {total ? `${Math.round((count / total) * 100)}%` : "—"}
                </strong>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {count} จาก {total} เรื่อง
                </span>
              </dd>
            </div>
          ))}
        </dl>
      }
    >
      <DepartmentHeaderName name={data?.departmentName} />
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[1.75rem]">
          สถิติผลการดำเนินงาน
        </h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          ติดตามงานค้าง ระยะเวลาแก้ไข และคุณภาพบริการจากผลประเมินของผู้แจ้ง
        </p>
      </div>
      {controls}
    </DepartmentSummaryHeader>
  );
}
