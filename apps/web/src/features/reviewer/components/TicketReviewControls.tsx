"use client";

import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Building2, Pencil, X } from "lucide-react";
import { ErrorNotice } from "@/components/shared/Controls";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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

import { DepartmentDropdown, type DepartmentOption } from "./DepartmentDropdown";

import { DepartmentAssignments, DepartmentStatus } from "./DepartmentAssignments";

import { useDepartmentEditorFocus } from "./useDepartmentEditorFocus";

type DepartmentManagerProps = {
  assignments: (TicketDepartmentAssignment & { name?: string })[];
  departments: Department[];
  disabled: boolean;
  save: (ids: string[]) => Promise<{ error?: string; resolved?: boolean }>;
  onFinal?: () => void;
};

export function DepartmentManager({
  assignments,
  departments,
  disabled,
  save,
  onFinal,
}: DepartmentManagerProps) {
  const editor = useDepartmentEditor({ assignments, departments, disabled, save, onFinal });
  const {
    titleId,
    editButton,
    inEditMode,
    ids,
    busy,
    originalIds,
    setIds,
    setError,
    setEditing,
    warning,
    setWarning,
    writing,
    saveButton,
    submit,
    options,
  } = editor;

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
        <DepartmentEditor {...{ editor, assignments, disabled }} />
      ) : (
        <DepartmentAssignments {...{ assignments, options, disabled }} />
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

function useDepartmentEditor({
  assignments,
  departments,
  disabled,
  save,
  onFinal,
}: DepartmentManagerProps) {
  const titleId = useId();
  const [editing, setEditing] = useState(false);
  const { editButton, saveButton, pickerButton } = useDepartmentEditorFocus(editing && !disabled);
  const [ids, setIds] = useState<string[]>([]);
  const [warning, setWarning] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const {
    assigned,
    originalIds,
    options,
    selected,
    chosen,
    unchanged,
    added,
    removed,
    willAutoResolve,
  } = departmentSelection(assignments, departments, ids);
  const inEditMode = editing && !disabled;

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
  return {
    titleId,
    editButton,
    inEditMode,
    ids,
    busy,
    originalIds,
    setIds,
    setError,
    setEditing,
    warning,
    setWarning,
    writing,
    saveButton,
    submit,
    options,
    pickerButton,
    selected,
    toggle,
    chosen,
    assigned,
    unchanged,
    added,
    removed,
    willAutoResolve,
    error,
    endEdit,
  };
}

function DepartmentEditor({
  editor,
  assignments,
  disabled,
}: {
  editor: ReturnType<typeof useDepartmentEditor>;
  assignments: DepartmentManagerProps["assignments"];
  disabled: boolean;
}) {
  const {
    pickerButton,
    options,
    selected,
    busy,
    toggle,
    chosen,
    assigned,
    unchanged,
    added,
    removed,
    willAutoResolve,
    error,
    endEdit,
    saveButton,
    ids,
    setError,
    setWarning,
    submit,
  } = editor;
  return (
    <div className="grid min-w-0 gap-3 p-4 sm:p-5">
      <DepartmentDropdown
        triggerRef={pickerButton}
        options={[...options.values()]}
        selected={selected}
        completed={
          new Set(assignments.filter((item) => item.isCompleted).map((item) => item.departmentId))
        }
        disabled={busy}
        onChange={toggle}
      />
      <SelectedAssignmentList
        {...{ chosen, assigned, busy }}
        remove={(id) => {
          toggle(id, false);
          pickerButton.current?.focus();
        }}
      />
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
  );
}

function departmentSelection(
  assignments: DepartmentManagerProps["assignments"],
  departments: DepartmentManagerProps["departments"],
  ids: string[],
) {
  const assigned = new Map(assignments.map((item) => [item.departmentId, item]));
  const originalIds = [...assigned.keys()];
  const options = new Map<string, DepartmentOption>(
    departments
      .filter((item) => item.isActive || assigned.has(item.id))
      .map((item) => [item.id, item]),
  );
  for (const assignment of assignments) {
    const { departmentId, name } = assignment;
    if (!options.has(departmentId)) {
      options.set(departmentId, { id: departmentId, name: name ?? departmentId, isActive: false });
    }
  }
  const selected = new Set(ids);
  const chosen = ids.flatMap((id) => options.get(id) ?? []);
  const unchanged = sameDepartmentSelection(ids, [...assigned.keys()]);
  const willAutoResolve =
    !unchanged && ids.length > 0 && ids.every((id) => assigned.get(id)?.isCompleted);
  return {
    assigned,
    originalIds,
    options,
    selected,
    chosen,
    unchanged,
    added: ids.filter((id) => !assigned.has(id)).length,
    removed: originalIds.filter((id) => !selected.has(id)).length,
    willAutoResolve,
  };
}

function SelectedAssignmentList({
  chosen,
  assigned,
  busy,
  remove,
}: Pick<ReturnType<typeof departmentSelection>, "chosen" | "assigned"> & {
  busy: boolean;
  remove: (id: string) => void;
}) {
  return (
    <>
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
                onClick={() => remove(item.id)}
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
    </>
  );
}
