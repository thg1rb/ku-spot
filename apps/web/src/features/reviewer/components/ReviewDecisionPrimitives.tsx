"use client";

import type { RefObject } from "react";
import {
  Ban,
  CheckCircle2,
  Clock,
  FilePlus2,
  GitMerge,
  ImageIcon,
  MapPin,
  User,
} from "lucide-react";
import { ReportStatusBadge, SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { IncidentMap } from "@/features/map/components/IncidentMap";
import { EvidenceGallery } from "@/features/reports/components/EvidenceGallery";
import { formatThaiDateTime } from "@/lib/format";
import type { ReportImage, ReportStatus, Severity, TicketStatus } from "@/types/domain";

type DossierLocation = {
  lat: number;
  lng: number;
  locationName: string;
  detailNote?: string | null;
};

export function ReviewerReportHeader({
  reportNumber,
  status,
  version,
  title,
  reporterUsername,
  submittedAt,
  imageCount,
  locationName,
}: {
  reportNumber: string;
  status: ReportStatus;
  version: number;
  title: string;
  reporterUsername?: string | null;
  submittedAt?: string | null;
  imageCount: number;
  locationName?: string | null;
}) {
  return (
    <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="grid content-between gap-3 p-5 sm:p-6">
          <div className="grid min-w-0 gap-2 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="rounded-sm border border-border bg-muted px-2 py-0.5 font-mono text-xs font-semibold tracking-tight text-foreground tabular-nums"
                translate="no"
              >
                {reportNumber}
              </span>
              <ReportStatusBadge status={status} />
              <span className="text-xs text-muted-foreground tabular-nums">เวอร์ชัน {version}</span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
              ตรวจสอบรายงาน
            </h1>
            <p className="text-sm font-medium text-muted-foreground">{title}</p>
          </div>
        </div>
        <dl className="grid grid-rows-[auto_1fr] border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3 text-xs text-muted-foreground">
            {reporterUsername && (
              <div className="flex items-center gap-1.5 font-medium text-foreground">
                <User size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                <span translate="no">@{reporterUsername}</span>
              </div>
            )}
            {submittedAt && (
              <div className="flex items-center gap-1.5 tabular-nums">
                <Clock size={14} className="shrink-0" aria-hidden="true" />
                <span>ส่ง {formatThaiDateTime(submittedAt)}</span>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 divide-x divide-border border-t border-border">
            <div className="grid content-center gap-1 px-4 py-3">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ImageIcon size={14} className="shrink-0" aria-hidden="true" />
                หลักฐานภาพ
              </dt>
              <dd className="text-base font-semibold text-foreground tabular-nums">
                {imageCount} ภาพ
              </dd>
            </div>
            <div className="grid min-w-0 content-center gap-1 px-4 py-3">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <MapPin size={14} className="shrink-0" aria-hidden="true" />
                สถานที่
              </dt>
              <dd
                className="truncate text-sm font-semibold text-foreground"
                title={locationName ?? undefined}
              >
                {locationName || "ไม่ระบุ"}
              </dd>
            </div>
          </div>
        </dl>
      </div>
    </header>
  );
}

const commonRejectionReasons = [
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
      className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-lg border border-border bg-muted/45 p-1.5 sm:grid-cols-3"
    >
      <TabsTrigger
        ref={newTabRef}
        value="new"
        disabled={disabled}
        className="min-h-14 w-full flex-col items-start justify-center gap-0.5 rounded-md border border-transparent px-3 py-2 text-left text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground data-[state=active]:enabled:border-border! data-[state=active]:enabled:border-t-2! data-[state=active]:enabled:border-t-primary! data-[state=active]:enabled:bg-card! data-[state=active]:enabled:text-foreground!"
      >
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <FilePlus2 aria-hidden="true" className="size-4 shrink-0 text-primary" />
          เปิดเรื่องใหม่
        </span>
        <span aria-hidden="true" className="text-xs font-normal text-muted-foreground">
          สร้างเคสใหม่จากรายงานนี้
        </span>
      </TabsTrigger>

      <TabsTrigger
        value="existing"
        disabled={disabled}
        className="min-h-14 w-full flex-col items-start justify-center gap-0.5 rounded-md border border-transparent px-3 py-2 text-left text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground data-[state=active]:enabled:border-border! data-[state=active]:enabled:border-t-2! data-[state=active]:enabled:border-t-primary! data-[state=active]:enabled:bg-card! data-[state=active]:enabled:text-foreground!"
      >
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <GitMerge aria-hidden="true" className="size-4 shrink-0 text-primary" />
          เพิ่มในเรื่องเดิม
        </span>
        <span aria-hidden="true" className="text-xs font-normal text-muted-foreground">
          ผูกเข้าเคสที่กำลังดำเนินการ
        </span>
      </TabsTrigger>

      <TabsTrigger
        value="reject"
        disabled={disabled}
        className="min-h-14 w-full flex-col items-start justify-center gap-0.5 rounded-md border border-transparent px-3 py-2 text-left text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground data-[state=active]:enabled:border-(--color-danger-border)! data-[state=active]:enabled:border-t-2! data-[state=active]:enabled:border-t-(--color-danger)! data-[state=active]:enabled:bg-(--color-danger-bg)! data-[state=active]:enabled:text-(--color-danger)!"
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
    <div className="grid min-w-0 gap-1.5 rounded-lg border border-border border-l-4 border-l-primary bg-muted/35 p-3.5 text-sm">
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

export function ReportEvidenceDossier({
  title,
  reporterUsername,
  submittedAt,
  updatedAt,
  requestedTargetTicketNumber,
  description,
  images,
  location,
  campusId,
}: {
  title: string;
  reporterUsername?: string | null;
  submittedAt?: string | null;
  updatedAt?: string | null;
  requestedTargetTicketNumber?: string | null;
  description: string;
  images: ReportImage[];
  campusId?: string;
  location?: DossierLocation | null;
}) {
  return (
    <section className="campus-panel grid min-w-0 content-start overflow-hidden">
      <div className="border-b border-border bg-muted/35 px-4 py-3.5 sm:px-5">
        <p className="text-xs font-medium text-muted-foreground">รายละเอียดรายงานจากผู้แจ้ง</p>
        <h2 className="mt-1 text-lg font-semibold leading-snug text-foreground wrap-anywhere">
          {title}
        </h2>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
          {reporterUsername && <span translate="no">@{reporterUsername}</span>}
          {submittedAt && (
            <>
              {reporterUsername && <span aria-hidden="true">·</span>}
              <span>ส่ง {formatThaiDateTime(submittedAt)}</span>
            </>
          )}
          {updatedAt && (
            <>
              <span aria-hidden="true">·</span>
              <span>อัปเดต {formatThaiDateTime(updatedAt)}</span>
            </>
          )}
        </p>
      </div>

      {requestedTargetTicketNumber && (
        <p className="border-b border-border bg-(--color-info-bg)/55 px-4 py-2.5 text-xs text-foreground sm:px-5">
          ผู้แจ้งเริ่มจากเรื่อง{" "}
          <span className="font-mono font-semibold tabular-nums" translate="no">
            {requestedTargetTicketNumber}
          </span>
        </p>
      )}

      <div className="px-4 py-4 sm:px-5">
        <p className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground">
          {description}
        </p>
      </div>

      {images.length > 0 && (
        <div className="grid gap-2.5 border-t border-border px-4 py-4 sm:px-5">
          <h3 className="text-xs font-medium text-muted-foreground">ภาพหลักฐาน ({images.length})</h3>
          <EvidenceGallery images={images} />
        </div>
      )}

      {location && (
        <div className="grid gap-2.5 border-t border-border px-4 py-4 sm:px-5">
          <p className="flex items-start gap-1.5 text-sm font-medium text-foreground">
            <MapPin
              size={15}
              className="mt-0.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span>{[location.locationName, location.detailNote].filter(Boolean).join(" · ")}</span>
          </p>
          <IncidentMap campusId={campusId} point={location} />
        </div>
      )}
    </section>
  );
}
