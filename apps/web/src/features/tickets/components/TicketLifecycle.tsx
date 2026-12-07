import { BadgeCheck, Check, CheckCircle2, MessageSquareWarning, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TicketStatus } from "@/types/domain";

const stepByStatus: Record<TicketStatus, number> = {
  CONFIRMED: 0,
  IN_PROGRESS: 1,
  WAITING_INFORMATION: 1,
  RESOLVED: 2,
};

export function TicketLifecycle({ status }: { status: TicketStatus }) {
  const waiting = status === "WAITING_INFORMATION";
  const current = stepByStatus[status];
  const steps = [
    { title: "ยืนยันแล้ว", detail: "ผู้ตรวจสอบยืนยันเรื่อง", Icon: CheckCircle2, tone: "info" },
    {
      title: "กำลังดำเนินการ",
      detail: "หน่วยงานรับผิดชอบดำเนินงาน",
      Icon: Wrench,
      tone: waiting ? "waiting" : "warning",
    },
    { title: "แก้ไขเสร็จแล้ว", detail: "ผลการดำเนินงาน", Icon: BadgeCheck, tone: "success" },
  ];
  return (
    <section className="campus-panel grid gap-4 p-4 sm:p-5" aria-label="ความคืบหน้าของเรื่อง">
      <h2 className="text-base font-semibold">ความคืบหน้าของเรื่อง</h2>
      <ol className="grid w-full md:grid-cols-3">
        {steps.map(({ title, detail, Icon, tone }, index) => {
          const done = index < current;
          const selected = index === current;
          function stepDescription() {
            if (done) return "ผ่านขั้นตอนนี้แล้ว";
            if (selected) return detail;
            return "ขั้นตอนถัดไป";
          }

          function stepTone() {
            if (done) return undefined;
            if (selected) return tone;
            return "neutral";
          }

          return (
            <li
              key={title}
              aria-current={selected ? "step" : undefined}
              className="relative grid min-w-0 grid-cols-[2.5rem_minmax(0,1fr)] items-start gap-x-3 pb-4 last:pb-0 md:grid-cols-1 md:justify-items-center md:gap-2 md:pb-0 md:text-center"
            >
              {index < 2 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute left-[19px] top-[40px] h-[calc(100%-40px)] border-l-2 md:left-1/2 md:top-[19px] md:h-0 md:w-full md:border-t-2 md:border-l-0",
                    done
                      ? "border-solid border-[var(--color-success)]"
                      : "border-dashed border-border-strong",
                  )}
                />
              )}
              <span
                data-tone={stepTone()}
                className={cn(
                  "relative z-10 grid size-10 place-items-center rounded-full border",
                  done || (selected && status === "RESOLVED")
                    ? "!bg-[var(--color-success)] !text-white"
                    : "",
                  selected ? "ring-2 ring-[var(--tone-ink)] ring-offset-2" : "",
                )}
              >
                {done ? (
                  <Check size={18} aria-hidden="true" />
                ) : (
                  <Icon size={18} aria-hidden="true" />
                )}
              </span>
              <div className="grid min-w-0 gap-0.5 pt-1 md:justify-items-center md:px-2 md:pt-0">
                <p className="text-sm font-semibold">{title}</p>
                <p className="text-xs text-muted-foreground">{stepDescription()}</p>
                {selected && waiting && (
                  <span
                    data-tone="waiting"
                    className="mt-2 inline-flex w-fit max-w-full items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium"
                  >
                    <MessageSquareWarning size={14} className="shrink-0" aria-hidden="true" />
                    รอข้อมูลเพิ่มเติม
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
