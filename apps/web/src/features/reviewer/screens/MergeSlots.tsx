"use client";

import { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import { ArrowRight, ExternalLink, MapPin, X } from "lucide-react";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { EmptyState } from "@/components/shared/EmptyState";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { usePagination } from "@/hooks/usePagination";
import { listReviewerTickets, type ReviewerTicketSummary } from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { formatThaiDateTime } from "@/lib/format";
import { ReviewerError, reviewerErrorMessage } from "../liveReviewer";

import type { useMergeWorkspace } from "./useMergeWorkspace";
import type { MergeRole } from "./useMergeSlots";

function SelectedSlotCard({
  role,
  ticket,
  activeSlot,
  onActivate,
  onClear,
}: {
  role: MergeRole;
  ticket?: ReviewerTicketSummary;
  activeSlot: boolean;
  onActivate: () => void;
  onClear: () => void;
}) {
  const isSource = role === "source";
  const heading = isSource ? "เคสต้นทาง (จะถูกลบ)" : "เคสปลายทาง (เคสหลักที่จะคงอยู่)";
  const hint = isSource
    ? "รายงานที่ยืนยันแล้วและผู้ได้รับผลกระทบทั้งหมดจะถูกย้ายไปยังเคสปลายทาง แล้วลบเคสนี้"
    : "เคสนี้จะรับรายงานจากต้นทางและอัปเดตข้อมูลตามแบบฟอร์มด้านขวา";

  return (
    <section
      aria-label={heading}
      className={`grid min-w-0 gap-2.5 rounded-lg border bg-card p-4 ${
        activeSlot ? "border-primary ring-1 ring-primary/25" : "border-border"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <h2 className="text-sm font-semibold text-foreground">{heading}</h2>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        <div className="flex items-center gap-1.5">
          {ticket && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`ล้าง${heading}`}
              onClick={onClear}
            >
              <X aria-hidden="true" />
              ล้าง
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant={activeSlot ? "default" : "outline"}
            onClick={onActivate}
          >
            {activeSlot ? "กำลังเลือกช่องนี้" : "เปลี่ยนเคส"}
          </Button>
        </div>
      </div>

      {ticket ? (
        <div className="grid min-w-0 gap-2 rounded-md border border-border bg-muted/35 p-3 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="font-mono text-xs font-semibold text-foreground tabular-nums"
              translate="no"
            >
              {ticket.ticketNumber}
            </span>
            <StatusBadge status={ticket.status} />
            <SeverityBadge level={ticket.severity} />
          </div>
          <p className="text-sm font-semibold text-foreground">{ticket.title}</p>
          <p className="line-clamp-2 text-xs text-muted-foreground">{ticket.summary}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span>{ticket.categoryName}</span>
            <span className="inline-flex items-center gap-1">
              <MapPin size={12} aria-hidden="true" />
              {ticket.location.locationName}
            </span>
            <span>{ticket.confirmedReportCount} รายงาน</span>
            <Link
              href={`/reviewer/tickets/${ticket.ticketNumber}`}
              className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
            >
              เปิดดูเคส
              <ExternalLink size={12} aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : (
        <div className="rounded-md border border-dashed border-border/80 bg-muted/20 p-4 text-center text-xs text-muted-foreground">
          {activeSlot
            ? "เลือกเคสที่เปิดอยู่จากรายการด้านล่างเพื่อกำหนดให้ช่องนี้"
            : `กด "เปลี่ยนเคส" แล้วเลือกเคสจากรายการด้านล่าง`}
        </div>
      )}
    </section>
  );
}

function MergeTicketPicker({
  activeSlot,
  source,
  target,
  refreshKey,
  onPick,
}: {
  activeSlot: MergeRole;
  source?: ReviewerTicketSummary;
  target?: ReviewerTicketSummary;
  refreshKey: number;
  onPick: (ticket: ReviewerTicketSummary) => void;
}) {
  const { searchId, search, setSearch, resource, pageData, controls, loading, empty } =
    useMergeTicketPicker(refreshKey);
  return (
    <section aria-label="เลือกเคสที่เปิดอยู่" className="campus-panel grid min-w-0 gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <h2 className="text-sm font-semibold text-foreground">
            เลือกเคสสำหรับ{activeSlot === "source" ? "เคสต้นทาง" : "เคสปลายทาง"}
          </h2>
          <p className="text-xs text-muted-foreground">
            แสดงเฉพาะเคสที่เปิดอยู่และคุณไม่ได้เป็นผู้แจ้งตามหลัก Separation of Duties
          </p>
        </div>
        {pageData && (
          <Badge variant="outline" data-tone="neutral" className="tabular-nums">
            {pageData.pagination.totalItems} เคส
          </Badge>
        )}
      </div>

      <div className="grid gap-1.5">
        <label htmlFor={searchId} className="text-xs font-medium text-foreground">
          ค้นหาเคสที่เปิดอยู่
        </label>
        <Input
          id={searchId}
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="ค้นหาเลขเคส หัวข้อ สถานที่ หรือชื่อผู้แจ้ง…"
        />
      </div>

      {loading && (
        <Skeleton role="status" aria-label="กำลังโหลดเคสที่เปิดอยู่" className="h-32 rounded-md" />
      )}
      {resource.result.status === "error" && (
        <ReviewerError
          message={reviewerErrorMessage(resource.result.error)}
          retry={resource.reload}
        />
      )}
      {empty && <EmptyState title="ไม่พบเคสที่เปิดอยู่ตามคำค้น" />}

      {!!pageData?.items.length && (
        <ul className="grid max-h-[28rem] gap-2 overflow-y-auto overscroll-contain pr-1 [scrollbar-gutter:stable]">
          {pageData.items.map((item) => (
            <MergePickerItem
              key={item.id}
              {...{ item, activeSlot, onPick }}
              isSource={source?.id === item.id}
              isTarget={target?.id === item.id}
            />
          ))}
        </ul>
      )}

      {pageData && pageData.pagination.totalPages > 1 && (
        <PaginationBar
          disabled={resource.isRefreshing}
          {...controls(pageData.pagination.totalItems, pageData.pagination.page)}
        />
      )}
    </section>
  );
}

export function MergeSlots({
  source,
  target,
  activeSlot,
  setManualSlot,
  clearSlot,
  refreshKey,
  pickTicket,
}: ReturnType<typeof useMergeWorkspace>["slots"]) {
  return (
    <div className="grid min-w-0 gap-4">
      <SelectedSlotCard
        role="source"
        ticket={source}
        activeSlot={activeSlot === "source"}
        onActivate={() => setManualSlot("source")}
        onClear={() => clearSlot("source")}
      />

      <div className="flex items-center justify-center text-muted-foreground" aria-hidden="true">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs">
          <span>ต้นทาง</span>
          <ArrowRight size={13} />
          <span>ปลายทาง</span>
        </div>
      </div>

      <SelectedSlotCard
        role="target"
        ticket={target}
        activeSlot={activeSlot === "target"}
        onActivate={() => setManualSlot("target")}
        onClear={() => clearSlot("target")}
      />

      <MergeTicketPicker
        activeSlot={activeSlot}
        source={source}
        target={target}
        refreshKey={refreshKey}
        onPick={pickTicket}
      />
    </div>
  );
}

function MergePickerItem({
  item,
  activeSlot,
  isSource,
  isTarget,
  onPick,
}: {
  item: ReviewerTicketSummary;
  activeSlot: MergeRole;
  isSource: boolean;
  isTarget: boolean;
  onPick: (ticket: ReviewerTicketSummary) => void;
}) {
  const sameAsOther = activeSlot === "source" ? isTarget : isSource;
  const selectedCurrent = activeSlot === "source" ? isSource : isTarget;

  return (
    <li
      className={`grid gap-2 rounded-md border p-3 ${
        selectedCurrent ? "border-primary bg-[var(--color-brand-soft)]/35" : "border-border bg-card"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="font-mono text-xs font-medium text-muted-foreground tabular-nums"
              translate="no"
            >
              {item.ticketNumber}
            </span>
            <StatusBadge status={item.status} />
            <SeverityBadge level={item.severity} />
            {isSource && <Badge variant="outline">ต้นทาง</Badge>}
            {isTarget && <Badge variant="outline">ปลายทาง</Badge>}
          </div>
          <p className="text-sm font-medium text-foreground">{item.title}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {item.location.locationName} · {item.confirmedReportCount} รายงาน ·{" "}
            {formatThaiDateTime(item.confirmedAt)}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant={selectedCurrent ? "default" : "outline"}
          disabled={sameAsOther || !isActiveTicket(item.status) || item.isSelfReported}
          onClick={() => onPick(item)}
        >
          {slotActionLabel(selectedCurrent, sameAsOther, activeSlot)}
        </Button>
      </div>
    </li>
  );
}
function slotActionLabel(selectedCurrent: boolean, sameAsOther: boolean, activeSlot: MergeRole) {
  if (selectedCurrent) return "เลือกอยู่";
  if (sameAsOther) {
    if (activeSlot === "source") return "ถูกใช้เป็นปลายทาง";
    return "ถูกใช้เป็นต้นทาง";
  }
  if (activeSlot === "source") return "ตั้งเป็นต้นทาง";
  return "ตั้งเป็นปลายทาง";
}

function useMergeTicketPicker(refreshKey: number) {
  const searchId = useId();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim());
  const { requestedPage, size, controls } = usePagination(JSON.stringify([q, refreshKey]));
  const load = useCallback(
    (signal: AbortSignal) =>
      listReviewerTickets({ q, page: requestedPage, pageSize: size }, signal),
    [q, requestedPage, size],
  );
  const resource = useApiResource(load);
  const { reload } = resource;
  useEffect(() => {
    if (refreshKey > 0) reload();
  }, [refreshKey, reload]);
  const pageData =
    resource.result.status === "ready" ? resource.result.value : resource.previousValue;

  return {
    searchId,
    search,
    setSearch,
    resource,
    pageData,
    controls,
    loading: resource.result.status === "loading" && !pageData,
    empty: resource.result.status === "ready" && pageData?.items.length === 0,
  };
}
