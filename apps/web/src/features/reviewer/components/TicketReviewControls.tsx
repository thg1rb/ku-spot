"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorNotice, namedOptions } from "@/components/shared/Controls";
import { MultiChoice } from "@/components/shared/FormControls";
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
import { reviewerErrorIs, reviewerErrorMessage } from "../liveReviewer";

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
  const [ids, setIds] = useState(assignments.map(({ departmentId }) => departmentId));
  const [warning, setWarning] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const available = departments.filter(
    (item) => item.isActive || assignments.some(({ departmentId }) => departmentId === item.id),
  );
  const options = namedOptions([
    ...available,
    ...assignments
      .filter(({ departmentId }) => !available.some(({ id }) => id === departmentId))
      .map(({ departmentId, name }) => ({ id: departmentId, name: name ?? departmentId })),
  ]);

  const unchanged = sameDepartmentSelection(
    ids,
    assignments.map(({ departmentId }) => departmentId),
  );
  async function submit() {
    if (disabled || unchanged || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const { error, resolved } = await save(ids);
      if (error) setError(error);
      else
        toast.success(
          resolved ? "อัปเดตหน่วยงานแล้ว และระบบปิดเรื่องเป็นแก้ไขเสร็จแล้ว" : "อัปเดตหน่วยงานที่รับผิดชอบแล้ว",
        );
    } catch (cause) {
      if (reviewerErrorIs(cause, "TICKET_IS_FINAL")) onFinal?.();
      setError(reviewerErrorMessage(cause));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="campus-panel grid overflow-hidden">
      <div className="border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold text-foreground">จัดการหน่วยงาน</h2>
      </div>
      <div className="grid gap-3 p-4 sm:p-5">
        <MultiChoice
          legend="หน่วยงานที่รับผิดชอบ"
          options={options}
          selected={ids}
          onChange={setIds}
          disabled={disabled || busy}
        />
        {error && <ErrorNotice message={error} />}
        <Button
          className="justify-self-start"
          disabled={disabled || busy || unchanged}
          onClick={() => {
            if (!ids.length) setError("กรุณาเลือกอย่างน้อยหนึ่งหน่วยงาน");
            else if (
              ids.every((id) =>
                assignments.some((item) => item.departmentId === id && item.isCompleted),
              )
            )
              setWarning(true);
            else void submit();
          }}
        >
          บันทึกหน่วยงานที่รับผิดชอบ
        </Button>
      </div>
      <AlertDialog open={warning} onOpenChange={setWarning}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>ระบบจะแก้ไขเสร็จสิ้นโดยอัตโนมัติ</AlertDialogTitle>
            <AlertDialogDescription>
              หน่วยงานที่เหลือทั้งหมดดำเนินการเสร็จแล้ว ระบบจะเปลี่ยนสถานะเป็นแก้ไขเสร็จแล้วทันที
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>กลับ</AlertDialogCancel>
            <AlertDialogAction onClick={() => void submit()}>ยืนยันการเปลี่ยนหน่วยงาน</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
