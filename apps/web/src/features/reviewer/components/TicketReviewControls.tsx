"use client";

import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Building2, CheckCircle2, ChevronsUpDown, Clock, Pencil, Search, X } from "lucide-react";
import { cn } from "cn";
import { ErrorNotice } from "@/components/shared/Controls";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { formatThaiDateTime } from "@/lib/format";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { Department, TicketDepartmentAssignment } from "@/types/domain";
import { sameDepartmentSelection } from "@/lib/domain/validation";
import { reviewerErrorIs, reviewerErrorMessage, ticketConflictCodes } from "../liveReviewer";

export function DepartmentManager({
  assignments,
  departments,
  disabled,
  save,
  onFinal,
}: {
  assignments: (TicketDepartmentAssignment & { name?: string })[];
  departments: Department[];
  disabled: boolean;
  save: (ids: string[]) => Promise<{ error?: string; resolved?: boolean }>;
  onFinal?: () => void;
}) {
  const titleId = useId();
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const pickerButton = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [warning, setWarning] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const assigned = new Map(assignments.map((item) => [item.departmentId, item]));
  const originalIds = [...assigned.keys()];
  const available: DepartmentOption[] = departments.filter(
    (item) => item.isActive || assigned.has(item.id),
  );
  const options = new Map(available.map((item) => [item.id, item]));
  for (const assignment of assignments) {
    const { departmentId, name } = assignment;
    if (!options.has(departmentId)) {
      options.set(departmentId, { id: departmentId, name: name ?? departmentId, isActive: false });
    }
  }
  const selected = new Set(ids);
  const chosen = ids.map((id) => options.get(id)).filter((item) => item !== undefined);
  const unchanged = sameDepartmentSelection(ids, originalIds);
  const added = ids.filter((id) => !assigned.has(id)).length;
  const removed = originalIds.filter((id) => !selected.has(id)).length;
  const willAutoResolve =
    !unchanged && ids.length > 0 && ids.every((id) => assigned.get(id)?.isCompleted);
  const inEditMode = editing && !disabled;

  useEffect(() => {
    if (inEditMode) pickerButton.current?.focus();
    else if (wasEditing.current) editButton.current?.focus();
    wasEditing.current = inEditMode;
  }, [inEditMode]);

  if (disabled && editing) endEdit();

  function endEdit() {
    setEditing(false);
    setWarning(false);
    setIds(originalIds);
    setError("");
  }

  function toggle(id: string, checked: boolean) {
    if (disabled || writing.current) return;
    setError("");
    setIds((current) =>
      checked ? [...new Set([...current, id])] : current.filter((value) => value !== id),
    );
  }

  async function submit() {
    if (disabled || unchanged || !ids.length || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const { error, resolved } = await save(ids);
      if (error) setError(error);
      else {
        endEdit();
        toast.success(
          resolved ? "อัปเดตหน่วยงานแล้ว และระบบปิดเรื่องเป็นแก้ไขเสร็จแล้ว" : "อัปเดตหน่วยงานที่รับผิดชอบแล้ว",
        );
      }
    } catch (cause) {
      if (ticketConflictCodes.some((code) => reviewerErrorIs(cause, code))) {
        toast.error(reviewerErrorMessage(cause));
        endEdit();
        onFinal?.();
      } else {
        setError(reviewerErrorMessage(cause));
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={titleId} className="campus-panel grid min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2
            id={titleId}
            className="flex items-center gap-2 text-base font-semibold text-foreground"
          >
            <Building2 aria-hidden="true" className="size-4 shrink-0 text-primary" />
            จัดการหน่วยงาน
          </h2>
          <Badge variant="outline" className="tabular-nums">
            {inEditMode ? ids.length : assignments.length} หน่วยงาน
          </Badge>
        </div>
        {inEditMode ? (
          <Badge variant="outline" data-tone="info">
            กำลังแก้ไข
          </Badge>
        ) : (
          <Button
            type="button"
            variant="outline"
            ref={editButton}
            size="sm"
            className="min-h-11"
            disabled={disabled || busy}
            onClick={() => {
              setIds(originalIds);
              setError("");
              setEditing(true);
            }}
          >
            <Pencil aria-hidden="true" /> แก้ไขหน่วยงาน
          </Button>
        )}
      </div>
      {inEditMode ? (
        <div className="grid min-w-0 gap-3 p-4 sm:p-5">
          <DepartmentDropdown
            triggerRef={pickerButton}
            options={[...options.values()]}
            selected={selected}
            completed={
              new Set(
                assignments.filter((item) => item.isCompleted).map((item) => item.departmentId),
              )
            }
            disabled={busy}
            onChange={toggle}
          />
          <p className="text-sm font-semibold tabular-nums">หน่วยงานที่เลือก ({chosen.length})</p>
          {chosen.length ? (
            <ul aria-label="หน่วยงานที่เลือก" className="grid min-w-0 gap-1.5">
              {chosen.map((item) => (
                <li
                  key={item.id}
                  className="flex min-w-0 items-center justify-between gap-1 rounded-md border border-border px-2.5 py-0.5"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="text-sm leading-relaxed wrap-anywhere">{item.name}</span>
                    <DepartmentStatus assignment={assigned.get(item.id)} />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0"
                    disabled={busy}
                    aria-label={`นำ ${item.name} ออก`}
                    onClick={() => {
                      toggle(item.id, false);
                      pickerButton.current?.focus();
                    }}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p
              role="status"
              className="rounded-md border border-dashed border-destructive/50 bg-(--color-danger-bg)/30 p-3 text-sm leading-relaxed text-destructive"
            >
              กรุณาเลือกหน่วยงานอย่างน้อย 1 แห่ง
            </p>
          )}
          {!unchanged && (
            <p className="text-xs leading-relaxed text-muted-foreground tabular-nums">
              เพิ่ม {added} หน่วยงาน · นำออก {removed} หน่วยงาน
            </p>
          )}
          {willAutoResolve && (
            <Alert role="status" data-tone="warning">
              <AlertDescription>
                หน่วยงานที่เหลือทั้งหมดดำเนินการเสร็จแล้ว หากบันทึก ระบบจะปิดเรื่องเป็นแก้ไขเสร็จสิ้นทันที
              </AlertDescription>
            </Alert>
          )}
          {error && <ErrorNotice message={error} />}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/70 pt-3">
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={endEdit}
            >
              ยกเลิก
            </Button>
            <Button
              ref={saveButton}
              type="button"
              className="min-h-11"
              disabled={disabled || busy || unchanged}
              onClick={() => {
                if (!ids.length) setError("กรุณาเลือกอย่างน้อยหนึ่งหน่วยงาน");
                else if (willAutoResolve) setWarning(true);
                else void submit();
              }}
            >
              บันทึกหน่วยงานที่รับผิดชอบ
            </Button>
          </div>
        </div>
      ) : (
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
      )}
      <AlertDialog open={warning && inEditMode} onOpenChange={setWarning}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!writing.current) saveButton.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>ระบบจะแก้ไขเสร็จสิ้นโดยอัตโนมัติ</AlertDialogTitle>
            <AlertDialogDescription>
              หน่วยงานที่เหลือทั้งหมดดำเนินการเสร็จแล้ว ระบบจะเปลี่ยนสถานะเป็นแก้ไขเสร็จแล้วทันที
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>กลับ</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={() => void submit()}>
              ยืนยันการเปลี่ยนหน่วยงาน
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

type DepartmentOption = Pick<Department, "id" | "name" | "isActive">;

function DepartmentStatus({ assignment }: { assignment?: TicketDepartmentAssignment }) {
  if (!assignment)
    return (
      <Badge variant="outline" data-tone="info">
        เพิ่มใหม่
      </Badge>
    );
  const Icon = assignment.isCompleted ? CheckCircle2 : Clock;
  return (
    <Badge variant="outline" data-tone={assignment.isCompleted ? "success" : "neutral"}>
      <Icon aria-hidden="true" />
      {assignment.isCompleted ? "เสร็จสิ้นแล้ว" : "กำลังดำเนินการ"}
    </Badge>
  );
}

function DepartmentDropdown({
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
        </PopoverContent>
      </Popover>
    </Field>
  );
}
