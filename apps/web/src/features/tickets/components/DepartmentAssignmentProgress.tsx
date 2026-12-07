"use client";

import { Building2, CheckCircle2, Clock } from "lucide-react";
import { ProgressMeter } from "@/components/shared/ProgressMeter";
import { formatThaiDateTime } from "@/lib/format";
import type { TicketDepartmentAssignment } from "@/types/domain";

export function DepartmentAssignmentProgress({
  departments,
}: {
  departments: (Pick<
    TicketDepartmentAssignment,
    "departmentId" | "isCompleted" | "completedAt" | "completionNote"
  > & { name: string })[];
}) {
  const total = departments.length;
  const count = departments.filter((item) => item.isCompleted).length;
  return (
    <section className="campus-panel grid gap-3 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Building2 size={18} className="shrink-0 text-primary" aria-hidden="true" /> หน่วยงานที่รับผิดชอบ
      </h2>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        เสร็จแล้ว{" "}
        <strong className="font-semibold tabular-nums text-primary">
          {count} / {total}
        </strong>{" "}
        หน่วยงาน
      </p>
      <ProgressMeter label="หน่วยงานที่ดำเนินการเสร็จแล้ว" value={count} max={total} />
      <ul className="grid gap-2">
        {departments.map((item) => {
          const Icon = item.isCompleted ? CheckCircle2 : Clock;
          return (
            <li
              key={item.departmentId}
              data-tone={item.isCompleted ? "success" : "warning"}
              className="flex items-start gap-3 rounded-md border p-3"
            >
              <Icon size={19} className="mt-1 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <strong className="text-sm">{item.name}</strong>
                <p className="text-xs">
                  {item.isCompleted
                    ? `เสร็จสิ้นแล้ว · ${formatThaiDateTime(item.completedAt)}`
                    : "รอดำเนินการให้เสร็จสิ้น"}
                </p>
                {item.completionNote && (
                  <p className="whitespace-pre-wrap text-sm">{item.completionNote}</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
