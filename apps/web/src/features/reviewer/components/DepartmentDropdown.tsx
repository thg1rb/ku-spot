"use client";

import { useId, useRef, useState, type RefObject } from "react";
import { ChevronsUpDown, Search, X } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import type { Department } from "@/types/domain";

export type DepartmentOption = Pick<Department, "id" | "name" | "isActive">;

export function DepartmentDropdown({
  triggerRef,
  options,
  selected,
  completed,
  disabled,
  onChange,
}: {
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  options: DepartmentOption[];
  selected: Set<string>;
  completed: Set<string>;
  disabled: boolean;
  onChange: (id: string, checked: boolean) => void;
}) {
  const id = useId();
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const isOpen = open && !disabled;
  if (disabled && open) {
    setOpen(false);
    setQuery("");
  }
  const term = query.trim().toLowerCase();
  const matches = options.filter((item) => item.name.toLowerCase().includes(term));

  return (
    <Field className="min-w-0 gap-1.5" data-disabled={disabled}>
      <FieldLabel id={`${id}-label`} htmlFor={id}>
        เพิ่มหรือเลือกหน่วยงานที่รับผิดชอบ
      </FieldLabel>
      <Popover
        open={isOpen}
        onOpenChange={(next) => {
          if (next && disabled) return;
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        <PopoverTrigger asChild>
          <Button
            id={id}
            ref={triggerRef}
            type="button"
            variant="outline"
            disabled={disabled}
            aria-labelledby={`${id}-label ${id}-count`}
            className="campus-control-surface min-h-11 w-full min-w-0 justify-between text-start"
          >
            <Search aria-hidden="true" className="shrink-0" />
            <span id={`${id}-count`} className="flex-1 leading-relaxed wrap-anywhere tabular-nums">
              ค้นหาและเลือกหน่วยงาน (เลือกแล้ว {selected.size} หน่วยงาน)
            </span>
            <ChevronsUpDown aria-hidden="true" className="shrink-0" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-labelledby={`${id}-title`}
          className="max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) max-w-(--radix-popover-content-available-width) gap-0 border border-border p-0 shadow-(--shadow-popover) ring-0"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            search.current?.focus();
          }}
        >
          <PopoverTitle id={`${id}-title`} className="sr-only">
            เลือกหน่วยงาน
          </PopoverTitle>
          <DepartmentSearch {...{ search, disabled, query, setQuery }} />
          <DepartmentChoices {...{ matches, selected, completed, id, disabled, onChange }} />
        </PopoverContent>
      </Popover>
    </Field>
  );
}

function DepartmentChoices({
  matches,
  selected,
  completed,
  id,
  disabled,
  onChange,
}: {
  matches: DepartmentOption[];
  selected: Set<string>;
  completed: Set<string>;
  id: string;
  disabled: boolean;
  onChange: (id: string, checked: boolean) => void;
}) {
  return (
    <div className="grid min-h-0 max-h-60 content-start gap-1 overflow-y-auto p-1.5">
      {matches.map((item) => {
        const checked = selected.has(item.id);
        const nameId = `${id}-${item.id}-name`;
        const isCompleted = completed.has(item.id);
        const hasStatus = isCompleted || !item.isActive;
        return (
          <Label
            key={item.id}
            className={cn(
              "flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm",
              checked
                ? "border-(--color-brand-border) bg-(--color-brand-soft)/30"
                : "border-transparent hover:bg-muted/50",
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <Checkbox
                checked={checked}
                disabled={disabled}
                aria-labelledby={nameId}
                aria-describedby={hasStatus ? `${nameId}-status` : undefined}
                className="shrink-0"
                onCheckedChange={(value) => onChange(item.id, value === true)}
              />
              <span id={nameId} className="leading-relaxed wrap-anywhere">
                {item.name}
              </span>
            </span>
            {hasStatus && (
              <span id={`${nameId}-status`} className="flex flex-wrap justify-end gap-1">
                {isCompleted && (
                  <Badge variant="outline" data-tone="success">
                    เสร็จสิ้นแล้ว
                  </Badge>
                )}
                {!item.isActive && (
                  <Badge variant="outline" data-tone="neutral">
                    ปิดใช้งาน
                  </Badge>
                )}
              </span>
            )}
          </Label>
        );
      })}
      {!matches.length && (
        <p role="status" className="p-2 leading-relaxed text-muted-foreground">
          ไม่พบหน่วยงานที่ตรงกับคำค้น
        </p>
      )}
    </div>
  );
}

function DepartmentSearch({
  search,
  disabled,
  query,
  setQuery,
}: {
  search: RefObject<HTMLInputElement | null>;
  disabled: boolean;
  query: string;
  setQuery: (query: string) => void;
}) {
  return (
    <div className="relative flex shrink-0 items-center gap-1 border-b border-border p-2">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-4 size-4 text-muted-foreground"
      />
      <Input
        ref={search}
        type="search"
        disabled={disabled}
        aria-label="ค้นหาชื่อหน่วยงาน"
        placeholder="ค้นหาชื่อหน่วยงาน…"
        autoComplete="off"
        className="min-h-11 pl-8 [&::-webkit-search-cancel-button]:hidden"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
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
            setQuery("");
            search.current?.focus();
          }}
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
