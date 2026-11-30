"use client";

import type { RefObject } from "react";
import { Ban, CheckCircle2, FilePlus2, GitMerge } from "lucide-react";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Severity, TicketStatus } from "@/types/domain";

export const commonRejectionReasons = [
  "อยู่นอกขอบเขตระบบ",
  "ข้อมูลไม่เพียงพอไม่สามารถดำเนินการได้",
  "มีข้อมูลส่วนบุคคลหรือข้อมูลอ่อนไหว",
] as const;

export function DecisionTabsList({
  disabled,
  newTabRef,
}: {
  disabled: boolean;
  newTabRef?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <TabsList
      variant="line"
      aria-label="ผลการตรวจสอบ"
      className="grid h-auto w-full grid-cols-1 gap-2 p-0 sm:grid-cols-3"
    >
      <TabsTrigger
        ref={newTabRef}
        value="new"
        disabled={disabled}
        className="min-h-17 w-full flex-col items-start justify-start gap-1 rounded-xl border border-border bg-muted/30 px-3 py-2.5 text-left text-foreground hover:bg-muted/60 data-[state=active]:enabled:border-primary! data-[state=active]:enabled:bg-(--color-brand-soft)! data-[state=active]:enabled:text-primary! data-[state=active]:enabled:ring-1 data-[state=active]:enabled:ring-primary"
      >
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <FilePlus2 aria-hidden="true" className="size-4 shrink-0" />
          เปิดเรื่องใหม่
        </span>
        <span aria-hidden="true" className="text-xs font-normal text-muted-foreground">
          สร้าง Ticket ใหม่จากรายงานนี้
        </span>
      </TabsTrigger>

      <TabsTrigger
        value="existing"
        disabled={disabled}
        className="min-h-17 w-full flex-col items-start justify-start gap-1 rounded-xl border border-border bg-muted/30 px-3 py-2.5 text-left text-foreground hover:bg-muted/60 data-[state=active]:enabled:border-primary! data-[state=active]:enabled:bg-(--color-brand-soft)! data-[state=active]:enabled:text-primary! data-[state=active]:enabled:ring-1 data-[state=active]:enabled:ring-primary"
      >
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <GitMerge aria-hidden="true" className="size-4 shrink-0" />
          เพิ่มในเรื่องเดิม
        </span>
        <span aria-hidden="true" className="text-xs font-normal text-muted-foreground">
          ผูกเข้า Ticket ที่เปิดอยู่
        </span>
      </TabsTrigger>

      <TabsTrigger
        value="reject"
        disabled={disabled}
        className="min-h-17 w-full flex-col items-start justify-start gap-1 rounded-xl border border-border bg-muted/30 px-3 py-2.5 text-left text-foreground hover:bg-muted/60 data-[state=active]:enabled:border-(--color-danger)! data-[state=active]:enabled:bg-(--color-danger-bg)! data-[state=active]:enabled:text-(--color-danger)! data-[state=active]:enabled:ring-1 data-[state=active]:enabled:ring-(--color-danger)"
      >
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <Ban aria-hidden="true" className="size-4 shrink-0" />
          ปฏิเสธ
        </span>
        <span aria-hidden="true" className="text-xs font-normal text-muted-foreground">
          ไม่รับรายงานเข้าสู่ระบบ
        </span>
      </TabsTrigger>
    </TabsList>
  );
}

export function SelectedTicketSummaryBanner({
  ticketNumber,
  title,
  status,
  severity,
  categoryName,
  departmentNames,
}: {
  ticketNumber: string;
  title: string;
  status: TicketStatus;
  severity: Severity;
  categoryName: string;
  departmentNames?: string[];
}) {
  return (
    <div className="grid min-w-0 gap-1.5 rounded-xl border border-(--color-brand-border) bg-(--color-brand-soft) p-3 text-sm">
      <div className="flex flex-wrap items-center gap-1.5">
        <CheckCircle2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="font-medium text-primary">เรื่องที่เลือก</span>
        <span className="font-mono font-semibold tabular-nums" translate="no">
          {ticketNumber}
        </span>
        <StatusBadge status={status} />
        <SeverityBadge level={severity} />
      </div>
      <p className="font-semibold text-foreground wrap-anywhere">{title}</p>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Badge variant="outline" data-tone="neutral">
          {categoryName}
        </Badge>
        {departmentNames && departmentNames.length > 0 && (
          <span className="wrap-anywhere">{departmentNames.join(" · ")}</span>
        )}
      </div>
    </div>
  );
}

export function RejectionReasonPresets({
  value,
  disabled,
  onSelect,
}: {
  value: string;
  disabled: boolean;
  onSelect: (reason: string) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <p className="text-xs font-medium text-muted-foreground">เลือกเหตุผลที่ใช้บ่อย</p>
      <div className="flex flex-wrap gap-2">
        {commonRejectionReasons.map((preset) => {
          const active = value === preset;
          return (
            <Button
              key={preset}
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              aria-pressed={active}
              className={
                active
                  ? "border-(--color-danger) bg-(--color-danger-bg) text-(--color-danger) text-start"
                  : "text-start"
              }
              onClick={() => onSelect(preset)}
            >
              {preset}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
