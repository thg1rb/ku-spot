"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ReviewTargetPagination({
  safePage,
  totalPages,
  pageStart,
  pageEnd,
  totalItems,
  disabled,
  goToPage,
}: {
  safePage: number;
  totalPages: number;
  pageStart: number;
  pageEnd: number;
  totalItems: number;
  disabled: boolean;
  goToPage: (page: number) => void;
}) {
  return (
    <nav
      aria-label="หน้ารายการ"
      className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5"
    >
      <p className="text-xs text-muted-foreground tabular-nums">
        หน้า {safePage} / {totalPages} · แสดง {pageStart}–{pageEnd} จาก {totalItems} เรื่อง
      </p>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 gap-1"
          aria-label="หน้าก่อนหน้า"
          disabled={disabled || safePage <= 1}
          onClick={() => goToPage(safePage - 1)}
        >
          <ChevronLeft aria-hidden="true" />
          ก่อนหน้า
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 gap-1"
          aria-label="หน้าถัดไป"
          disabled={disabled || safePage >= totalPages}
          onClick={() => goToPage(safePage + 1)}
        >
          ถัดไป
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}
