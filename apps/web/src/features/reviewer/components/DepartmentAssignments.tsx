"use client";

import { CheckCircle2, Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatThaiDateTime } from "@/lib/format";
import type { TicketDepartmentAssignment } from "@/types/domain";

import { type DepartmentOption } from "./DepartmentDropdown";

export function DepartmentStatus({ assignment }: { assignment?: TicketDepartmentAssignment }) {
  if (!assignment)
    return (
      <Badge variant="outline" data-tone="info">
        เพิ่มใหม่
      </Badge>
    );
  const Icon = assignment.isCompleted ? CheckCircle2 : Clock;
  return (
    <span
      className={
        assignment.isCompleted
          ? "inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-success)]"
          : "inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
      }
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {assignment.isCompleted ? "เสร็จสิ้นแล้ว" : "กำลังดำเนินการ"}
    </span>
  );
}

export function DepartmentAssignments({
  assignments,
  options,
  disabled,
}: {
  assignments: (TicketDepartmentAssignment & { name?: string })[];
  options: Map<string, DepartmentOption>;
  disabled: boolean;
}) {
  return (
    <div className="grid min-w-0 gap-3 p-4 sm:p-5">
      <ul className="grid min-w-0 divide-y divide-border">
        {assignments.map((item) => (
          <li key={item.departmentId} className="grid min-w-0 gap-1 py-2 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-sm font-medium leading-relaxed wrap-anywhere">
                {item.name ?? options.get(item.departmentId)?.name ?? item.departmentId}
              </span>
              <DepartmentStatus assignment={item} />
            </div>
            {item.completedAt && (
              <time
                dateTime={item.completedAt}
                className="text-xs text-muted-foreground tabular-nums"
              >
                {formatThaiDateTime(item.completedAt)}
              </time>
            )}
            {item.completionNote && (
              <p className="text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere text-muted-foreground">
                {item.completionNote}
              </p>
            )}
          </li>
        ))}
      </ul>
      {!disabled && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          กด “แก้ไขหน่วยงาน” เพื่อเพิ่มหรือนำหน่วยงานที่รับผิดชอบออก (ต้องมีอย่างน้อย 1 หน่วยงาน)
        </p>
      )}
    </div>
  );
}
