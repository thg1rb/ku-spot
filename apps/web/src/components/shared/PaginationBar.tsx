"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type PageSize = 25 | 50 | 100;

export function PaginationBar({
  page,
  size,
  total,
  onPage,
  onSize,
  disabled = false,
}: {
  page: number;
  size: PageSize;
  total: number;
  onPage: (page: number) => void;
  onSize: (size: PageSize) => void;
  disabled?: boolean;
}) {
  return (
    <nav
      aria-label="หน้ารายการ"
      className="flex min-w-0 flex-col items-stretch gap-3 border-t border-border pt-4 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
    >
      <span aria-live="polite" className="text-muted-foreground tabular-nums">
        แสดง {total ? (page - 1) * size + 1 : 0}–{Math.min(page * size, total)} จาก {total} รายการ
      </span>
      <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
        <Select
          disabled={disabled}
          value={String(size)}
          onValueChange={(value) =>
            onSize(
              (function pageSize() {
                if (value === "100") return 100;
                if (value === "50") return 50;
                return 25;
              })(),
            )
          }
        >
          <SelectTrigger aria-label="จำนวนรายการต่อหน้า">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {[25, 50, 100].map((count) => (
                <SelectItem key={count} value={String(count)}>
                  {count} รายการ
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={disabled || page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label="หน้าก่อนหน้า"
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={disabled || page * size >= total}
          onClick={() => onPage(page + 1)}
          aria-label="หน้าถัดไป"
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}
