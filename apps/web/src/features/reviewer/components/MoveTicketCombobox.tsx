"use client";

import { useCallback, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronsUpDown, MapPin, Search, X } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { listReviewerTickets, type ReviewerTicketSummary } from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { reviewerErrorMessage } from "../liveReviewer";

export function eligibleMoveTarget(ticket: ReviewerTicketSummary, sourceID: string) {
  return ticket.id !== sourceID && isActiveTicket(ticket.status) && !ticket.isSelfReported;
}

export function MoveTicketLabel({ ticket }: { ticket: ReviewerTicketSummary }) {
  return (
    <>
      <span className="font-mono font-semibold tabular-nums" translate="no">
        {ticket.ticketNumber}
      </span>
      {" - "}
      {ticket.title}
    </>
  );
}

export function MoveTicketMetadata({
  ticket,
  showBadges = true,
}: {
  ticket: ReviewerTicketSummary;
  showBadges?: boolean;
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      {showBadges && (
        <>
          <StatusBadge status={ticket.status} />
          <SeverityBadge level={ticket.severity} />
        </>
      )}
      {ticket.location.locationName && (
        <span className="inline-flex min-w-0 items-start gap-1 wrap-anywhere">
          <MapPin aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {ticket.location.locationName}
        </span>
      )}
      <span className="tabular-nums">{ticket.confirmedReportCount} รายงาน</span>
    </span>
  );
}

const label = "เลือกเรื่องปลายทาง";
const placeholder = "เลือกเรื่องปลายทาง (เลขเรื่อง - ชื่อเรื่อง)…";
const searchPlaceholder = "ค้นหาเลขเรื่องหรือชื่อเรื่อง";

export function MoveTicketCombobox({
  id,
  labelId,
  describedBy,
  sourceID,
  selected,
  onChange,
  disabled,
}: {
  id?: string;
  labelId?: string;
  describedBy?: string;
  sourceID: string;
  selected: ReviewerTicketSummary | undefined;
  onChange: (ticket: ReviewerTicketSummary) => void;
  disabled: boolean;
}) {
  const listboxId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const tabbingOut = useRef(false);
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState<string>();
  const [page, setPage] = useState(1);
  const q = useDebouncedValue(query.trim());
  const waiting = q !== query.trim();
  const load = useCallback(
    (signal: AbortSignal) => listReviewerTickets({ q, page, pageSize: 25 }, signal),
    [q, page],
  );
  const isOpen = open && !disabled;
  const resource = useApiResource(load, isOpen && !waiting);
  const valueId = `${listboxId}-value`;
  const data = resource.result.status === "ready" ? resource.result.value : undefined;
  const matches = data?.items.filter((ticket) => eligibleMoveTarget(ticket, sourceID)) ?? [];
  const value = selected?.id;

  function updateSearch(next: string) {
    setQuery(next);
    setPage(1);
    setHighlighted(undefined);
  }

  if (disabled && open) {
    setOpen(false);
    updateSearch("");
  }

  function changePage(next: number) {
    setPage(next);
    setHighlighted(undefined);
    search.current?.focus();
  }

  const activeIndex = matches.findIndex((option) => option.id === highlighted);
  const optionId = (index: number) => `${listboxId}-${matches[index].id}`;

  function changeOpen(next: boolean) {
    if (next && (disabled || isOpen)) return;
    setOpen(next);
    if (next) {
      resource.reload();
      setPortalContainer(
        trigger.current?.closest<HTMLElement>('[data-slot="dialog-content"]') ?? null,
      );
    } else {
      updateSearch("");
    }
    setHighlighted(next ? selected?.id : undefined);
  }

  function choose(next: ReviewerTicketSummary) {
    if (disabled) return;
    changeOpen(false);
    onChange(next);
  }

  function highlight(index: number) {
    setHighlighted(matches[index]?.id);
    if (matches[index]) {
      document.getElementById(optionId(index))?.scrollIntoView?.({ block: "nearest" });
    }
  }

  function handleSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    const last = matches.length - 1;
    switch (event.key) {
      case "ArrowDown":
        if (!matches.length) return;
        highlight(Math.min(last, activeIndex + 1));
        break;
      case "ArrowUp":
        if (!matches.length) return;
        highlight(activeIndex < 0 ? last : Math.max(0, activeIndex - 1));
        break;
      case "Enter": {
        const option = matches[activeIndex] ?? (matches.length === 1 ? matches[0] : undefined);
        if (option) choose(option);
        break;
      }
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    <Popover open={isOpen} onOpenChange={changeOpen}>
      <PopoverTrigger
        ref={trigger}
        id={id}
        aria-labelledby={labelId ? `${labelId} ${valueId}` : valueId}
        aria-describedby={describedBy}
        aria-haspopup="listbox"
        aria-controls={isOpen ? listboxId : undefined}
        disabled={disabled}
        data-placeholder={!selected || undefined}
        className="campus-control-surface flex min-h-11 w-full min-w-0 items-center justify-between gap-1.5 px-3 text-sm outline-none enabled:hover:bg-muted/40 aria-expanded:enabled:border-foreground/55 aria-expanded:enabled:bg-muted/50 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed data-placeholder:text-muted-foreground"
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          changeOpen(true);
        }}
      >
        <span
          id={valueId}
          className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 py-1 text-start leading-relaxed wrap-anywhere"
        >
          {selected ? (
            <>
              <span className="rounded border border-border bg-muted/35 px-1.5 font-mono text-xs font-semibold tabular-nums">
                {selected.ticketNumber}
              </span>{" "}
              <span>- {selected.title}</span>
            </>
          ) : (
            <>
              <Search aria-hidden="true" className="size-4 shrink-0" />
              {placeholder}
            </>
          )}
        </span>
        <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      {isOpen && (
        <PopoverContent
          role="presentation"
          portalContainer={portalContainer}
          align="start"
          className="max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) min-w-[min(14rem,var(--radix-popover-content-available-width))] max-w-(--radix-popover-content-available-width) gap-0 border border-border bg-card p-0 shadow-(--shadow-popover) ring-0 motion-reduce:animate-none"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            search.current?.focus();
            if (activeIndex >= 0) {
              document
                .getElementById(optionId(activeIndex))
                ?.scrollIntoView?.({ block: "nearest" });
            }
          }}
          onCloseAutoFocus={(event) => {
            if (tabbingOut.current) event.preventDefault();
            tabbingOut.current = false;
          }}
          onKeyDownCapture={(event) => {
            if (event.key !== "Tab") return;
            const controls = Array.from(
              event.currentTarget.querySelectorAll<HTMLElement>(
                "input:not(:disabled), button:not(:disabled)",
              ),
            );
            const edge = event.shiftKey ? controls[0] : controls.at(-1);
            if (event.target !== edge) return;
            // Let native Tab continue from the trigger instead of looping within the popover.
            event.stopPropagation();
            tabbingOut.current = true;
            trigger.current?.focus();
            changeOpen(false);
          }}
        >
          <div className="relative flex shrink-0 items-center gap-1 border-b border-border p-1.5">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-4 size-4 text-muted-foreground"
            />
            <Input
              ref={search}
              role="combobox"
              aria-label={searchPlaceholder}
              aria-expanded="true"
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
              className="min-h-11 pl-8"
              placeholder={searchPlaceholder}
              disabled={disabled}
              autoComplete="off"
              value={query}
              onChange={(event) => updateSearch(event.target.value)}
              onKeyDown={handleSearchKey}
            />
            {query && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0"
                aria-label="ล้างคำค้น"
                disabled={disabled}
                onClick={() => {
                  updateSearch("");
                  search.current?.focus();
                }}
              >
                <X aria-hidden="true" />
              </Button>
            )}
          </div>
          <div
            id={listboxId}
            role="listbox"
            tabIndex={-1}
            aria-busy={resource.result.status === "loading"}
            aria-label={label}
            className="min-h-0 max-h-64 overflow-y-auto p-1"
          >
            {resource.result.status === "loading" && (
              <Skeleton aria-hidden="true" className="m-1 h-20" />
            )}
            {matches.map((option, index) => (
              <div
                id={optionId(index)}
                key={option.id}
                role="option"
                tabIndex={-1}
                aria-selected={option.id === value}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-md border border-transparent px-2.5 py-2 hover:bg-(--color-brand-soft)/55 aria-selected:border-(--color-brand-border) leading-relaxed wrap-anywhere",
                  index === activeIndex && "bg-(--color-brand-soft)/55 text-foreground",
                )}
                onPointerMove={(event) => {
                  if (event.pointerType === "mouse") setHighlighted(option.id);
                }}
                onClick={() => choose(option)}
              >
                <span className="grid min-w-0 gap-1">
                  <span className="font-medium">
                    <MoveTicketLabel ticket={option} />
                  </span>
                  <MoveTicketMetadata ticket={option} />
                </span>
                {option.id === value && (
                  <Check aria-hidden="true" className="size-4 shrink-0 text-primary" />
                )}
              </div>
            ))}
          </div>
          {resource.result.status === "loading" && (
            <span role="status" className="sr-only">
              กำลังค้นหาเรื่อง
            </span>
          )}
          {resource.result.status === "error" && (
            <div role="alert" className="grid gap-2 px-3 pb-3">
              <p>{reviewerErrorMessage(resource.result.error)}</p>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-fit"
                disabled={disabled}
                onClick={() => {
                  resource.reload();
                  search.current?.focus();
                }}
              >
                ลองอีกครั้ง
              </Button>
            </div>
          )}
          {data && !matches.length && (
            <p role="status" className="px-3 pb-3 text-sm leading-relaxed text-muted-foreground">
              {page === 1 && data.pagination.totalPages <= 1
                ? "ไม่พบเรื่องที่เปิดอยู่ตรงกับการค้นหา"
                : "ไม่มีเรื่องปลายทางอื่นในหน้านี้ ลองเปลี่ยนหน้าหรือระบุคำค้นหาเพิ่มเติม"}
            </p>
          )}
          {data && (page > 1 || data.pagination.totalPages > page) && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-2.5 py-2">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={disabled || page === 1}
                onClick={() => changePage(page - 1)}
              >
                ก่อนหน้า
              </Button>
              <span className="text-xs tabular-nums" role="status">
                หน้า {page} / {data.pagination.totalPages}
              </span>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={disabled || page >= data.pagination.totalPages}
                onClick={() => changePage(page + 1)}
              >
                ถัดไป
              </Button>
            </div>
          )}
        </PopoverContent>
      )}
    </Popover>
  );
}
