"use client";

import { useId } from "react";
import {
  BadgeCheck,
  Building2,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileMinus2,
  FilePlus2,
  History,
  Cpu,
  UserCheck,
  MessageSquareWarning,
  Pencil,
  RefreshCw,
  RotateCcw,
  Wrench,
} from "lucide-react";
import { ticketStatusLabels } from "@/components/shared/Badges";
import { roleLabels } from "@/features/auth/roleLabels";
import { cn } from "@/lib/utils";
import { EvidenceGallery } from "@/features/reports";
import { asReportImage, type PublicActivity } from "@/lib/api/publicTickets";
import { formatThaiDateTime } from "@/lib/format";
import type { PublicActivityEvent, PublicActivityType, TicketStatus } from "@/types/domain";

const statusTones: Record<TicketStatus, string> = {
  CONFIRMED: "info",
  IN_PROGRESS: "warning",
  WAITING_INFORMATION: "waiting",
  RESOLVED: "success",
};

const eventStyles = {
  TICKET_CONFIRMED: { Icon: CheckCircle2, tone: "info", label: "ยืนยันเรื่อง" },
  TICKET_UPDATED: { Icon: Pencil, tone: "info", label: "แก้ไขข้อมูลเรื่อง" },
  REPORT_ATTACHED: { Icon: FilePlus2, tone: "indigo", label: "แนบรายงานเพิ่ม" },
  REPORT_DETACHED: { Icon: FileMinus2, tone: "indigo", label: "แยกรายงานออก" },
  STATUS_CHANGED: { Icon: RefreshCw, tone: "info", label: "เปลี่ยนสถานะ" },
  DEPARTMENT_ADDED: { Icon: Building2, tone: "violet", label: "เพิ่มหน่วยงาน" },
  DEPARTMENT_REMOVED: { Icon: Building2, tone: "neutral", label: "นำหน่วยงานออก" },
  DEPARTMENT_ACTION: { Icon: ClipboardCheck, tone: "teal", label: "บันทึกการดำเนินงาน" },
  DEPARTMENT_COMPLETED: { Icon: CheckCheck, tone: "success", label: "หน่วยงานเสร็จสิ้น" },
  DEPARTMENT_COMPLETION_REVERTED: {
    Icon: RotateCcw,
    tone: "warning",
    label: "ยกเลิกการยืนยันเสร็จสิ้น",
  },
  AUTO_RESOLVED: { Icon: BadgeCheck, tone: "success", label: "แก้ไขเสร็จสิ้นอัตโนมัติ" },
} satisfies Record<PublicActivityType, { Icon: typeof Clock; tone: string; label: string }>;

function activityStyle(event: Pick<PublicActivityEvent, "type" | "newStatus">) {
  if (event.type === "STATUS_CHANGED") {
    if (event.newStatus === "WAITING_INFORMATION")
      return { Icon: MessageSquareWarning, tone: "waiting", label: "ขอข้อมูลเพิ่มเติม" };
    if (event.newStatus === "IN_PROGRESS")
      return { Icon: Wrench, tone: "warning", label: "เริ่ม/กลับมาดำเนินการ" };
  }
  return eventStyles[event.type];
}

export function PublicActivityTimeline({
  events,
  title = "ไทม์ไลน์การดำเนินงาน (สาธารณะ)",
  emptyMessage = "ยังไม่มีประวัติการดำเนินงาน",
  showRoleWithDepartment = false,
}: {
  events: PublicActivity[];
  title?: string;
  emptyMessage?: string;
  showRoleWithDepartment?: boolean;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="campus-panel grid min-w-0 overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
        <h2
          id={headingId}
          className="flex items-center gap-2 text-base leading-relaxed font-semibold"
        >
          <History size={16} className="shrink-0 text-primary" aria-hidden="true" />
          {title}
        </h2>
        <span className="text-xs font-medium text-muted-foreground tabular-nums">
          {events.length} รายการ
        </span>
      </header>
      <div className="min-w-0 p-4 sm:p-5">
        {events.length === 0 ? (
          <p className="rounded-md border border-dashed border-border bg-muted/25 px-4 py-6 text-center text-sm leading-relaxed text-muted-foreground">
            {emptyMessage}
          </p>
        ) : (
          <ol className="grid">
            {events.map((item) => (
              <TimelineEntry
                key={item.id}
                item={item}
                showRoleWithDepartment={showRoleWithDepartment}
              />
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

const activityActorIcons: Partial<Record<PublicActivity["actorRole"], typeof UserCheck>> = {
  SYSTEM: Cpu,
  DEPARTMENT_STAFF: Building2,
};

function TimelineEntry({
  item,
  showRoleWithDepartment,
}: {
  item: PublicActivity;
  showRoleWithDepartment: boolean;
}) {
  const { Icon, tone, label } = activityStyle(item);
  const resolved = item.type === "AUTO_RESOLVED" || item.newStatus === "RESOLVED";
  const evidence = item.evidenceImages ?? [];
  return (
    <li className="group relative grid min-w-0 grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-3 pb-5 last:pb-0">
      <span
        className="absolute bottom-0 left-[13px] top-7 border-l border-border group-last:hidden"
        aria-hidden="true"
      />
      <span
        data-tone={resolved ? "success" : tone}
        className={cn(
          "relative z-10 mt-0.5 grid size-7 place-items-center rounded-full border",
          resolved && "bg-[var(--color-success)]! text-white!",
        )}
      >
        <Icon size={14} aria-hidden="true" />
      </span>
      <div className="grid min-w-0 gap-1 pb-4 group-not-last:border-b group-not-last:border-border/60">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span
            data-tone={resolved ? "success" : tone}
            className="bg-transparent! text-xs font-semibold"
          >
            {label}
          </span>
          <time
            dateTime={item.createdAt}
            className="inline-flex items-center gap-1 text-[11px] leading-relaxed text-muted-foreground tabular-nums"
          >
            <Clock size={11} className="shrink-0" aria-hidden="true" />
            {formatThaiDateTime(item.createdAt)}
          </time>
        </div>
        {item.newStatus && (
          <p
            role="group"
            aria-label="การเปลี่ยนสถานะ"
            className="flex flex-wrap items-center gap-1 text-xs"
          >
            {item.oldStatus && (
              <>
                <span
                  data-tone={statusTones[item.oldStatus]}
                  className="bg-transparent! font-medium"
                >
                  {ticketStatusLabels[item.oldStatus]}
                </span>
                <span className="text-muted-foreground" aria-hidden="true">
                  →
                </span>
              </>
            )}
            <span data-tone={statusTones[item.newStatus]} className="bg-transparent! font-medium">
              {ticketStatusLabels[item.newStatus]}
            </span>
          </p>
        )}
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground [overflow-wrap:anywhere]">
          {item.summary}
        </p>
        <ActivityAttribution item={item} showRoleWithDepartment={showRoleWithDepartment} />
        {evidence.length > 0 && (
          <div className="mt-1.5 grid min-w-0 gap-1.5">
            <p className="text-xs leading-relaxed font-medium text-muted-foreground tabular-nums">
              หลักฐานประกอบ ({evidence.length} ภาพ)
            </p>
            <EvidenceGallery images={evidence.map(asReportImage)} />
          </div>
        )}
      </div>
    </li>
  );
}

function ActivityAttribution({
  item,
  showRoleWithDepartment,
}: {
  item: PublicActivity;
  showRoleWithDepartment: boolean;
}) {
  const role = item.actorRole === "SYSTEM" ? "ระบบ" : roleLabels[item.actorRole];
  const RoleIcon = activityActorIcons[item.actorRole] ?? UserCheck;
  return (
    <footer className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
      {(showRoleWithDepartment || !item.departmentName) && (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <RoleIcon size={14} className="shrink-0" aria-hidden="true" />
          {role}
        </span>
      )}
      {item.departmentName && (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Building2 size={14} className="shrink-0" aria-hidden="true" />
          {item.departmentName}
        </span>
      )}
    </footer>
  );
}
