"use client";

import type { Dispatch, SetStateAction } from "react";

import { useId, useState } from "react";
import { RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { ErrorNotice } from "@/components/shared/Controls";
import { TextField } from "@/components/shared/FormControls";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useLiveSession } from "@/features/auth/LiveSession";
import { ApiError } from "@/lib/api/client";
import { undoDepartmentCompletion, type DepartmentTicket } from "@/lib/api/department";
import { departmentError } from "../liveDepartment";

export function UndoCompletionDialog({
  ticket,
  onUpdated,
  onConflict,
}: {
  ticket: DepartmentTicket;
  onUpdated: (ticket: DepartmentTicket) => void;
  onConflict: () => void;
}) {
  const { refresh } = useLiveSession();
  const action = useActionFeedback();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const reasonHint = useId();
  const trimmed = reason.trim();
  const length = [...trimmed].length;
  const tooLong = length > 2000;
  const hasNull = trimmed.includes("\0");
  const waiting = ticket.status === "WAITING_INFORMATION";

  function close() {
    setOpen(false);
    setReason("");
    setError("");
  }

  async function submit() {
    setError("");
    try {
      const updated = await undoDepartmentCompletion(ticket.id, { reason: trimmed });
      toast.success("ยกเลิกการยืนยันเสร็จสิ้นของหน่วยงานแล้ว");
      onUpdated(updated);
      close();
    } catch (failure) {
      const message =
        failure instanceof ApiError && failure.status === 422 && failure.code === "VALIDATION_ERROR"
          ? "กรุณาระบุเหตุผลไม่เกิน 2,000 ตัวอักษร และไม่มีอักขระที่ไม่สามารถบันทึกได้"
          : departmentError(failure);
      setError(message);
      if (
        failure instanceof ApiError &&
        failure.status === 401 &&
        failure.code === "UNAUTHENTICATED"
      ) {
        await refresh();
      } else if (
        failure instanceof ApiError &&
        failure.status === 409 &&
        (failure.code === "TICKET_IS_FINAL" || failure.code === "NOT_COMPLETED")
      ) {
        toast.error(message);
        onConflict();
      }
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (value) setOpen(true);
        else if (!action.pending) close();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <RotateCcw aria-hidden="true" />
          {waiting ? "ยกเลิกการยืนยันเสร็จสิ้น" : "ย้อนสถานะเป็นกำลังดำเนินการ"}
        </Button>
      </DialogTrigger>
      <UndoCompletionContent
        action={action}
        waiting={waiting}
        reason={reason}
        setReason={setReason}
        tooLong={tooLong}
        hasNull={hasNull}
        reasonHint={reasonHint}
        length={length}
        error={error}
        trimmed={trimmed}
        submit={submit}
      />
    </Dialog>
  );
}

function UndoCompletionContent({
  action,
  waiting,
  reason,
  setReason,
  tooLong,
  hasNull,
  reasonHint,
  length,
  error,
  trimmed,
  submit,
}: {
  action: {
    pending: boolean;
    run: <T>(
      action: () => T | Promise<T>,
      finish: (result: T) => void,
      announce?: boolean,
    ) => Promise<void>;
  };
  waiting: boolean;
  reason: string;
  setReason: Dispatch<SetStateAction<string>>;
  tooLong: boolean;
  hasNull: boolean;
  reasonHint: string;
  length: number;
  error: string;
  trimmed: string;
  submit: () => Promise<void>;
}) {
  return (
    <DialogContent className="max-h-[85dvh] overflow-y-auto" showCloseButton={!action.pending}>
      <DialogHeader>
        <DialogTitle>ยกเลิกการยืนยันเสร็จสิ้นในส่วนของหน่วยงาน</DialogTitle>
        <DialogDescription>
          {waiting
            ? "เมื่อยืนยัน สถานะงานของหน่วยงานคุณจะกลับเป็นรอดำเนินการต่อ โดยสถานะรวมของเรื่องยังคงเป็นรอข้อมูลเพิ่มเติม และเหตุผลที่ระบุจะแสดงในไทม์ไลน์สาธารณะ (กรุณาไม่ระบุข้อมูลส่วนบุคคล)"
            : "เมื่อยืนยัน สถานะงานของหน่วยงานคุณจะกลับเป็นรอดำเนินการต่อ และเหตุผลที่ระบุจะแสดงในไทม์ไลน์สาธารณะ (กรุณาไม่ระบุข้อมูลส่วนบุคคล)"}
        </DialogDescription>
      </DialogHeader>
      <TextField
        label="เหตุผลในการยกเลิกการยืนยันเสร็จสิ้น"
        value={reason}
        onChange={setReason}
        required
        invalid={tooLong || hasNull}
        describedBy={reasonHint}
        multiline
        disabled={action.pending}
      />
      <div id={reasonHint} className="text-sm text-muted-foreground">
        <p aria-live="polite" className="tabular-nums">
          {length} / 2000
        </p>
        {tooLong && (
          <p role="alert" className="text-destructive">
            กรอกได้ไม่เกิน 2,000 ตัวอักษร
          </p>
        )}
        {hasNull && (
          <p role="alert" className="text-destructive">
            เหตุผลมีอักขระที่ไม่สามารถบันทึกได้
          </p>
        )}
      </div>
      {error && <ErrorNotice message={error} />}
      <DialogFooter>
        <Button
          disabled={action.pending || !trimmed || tooLong || hasNull}
          onClick={() => void action.run(submit, () => undefined)}
        >
          <ActionLabel pending={action.pending}>ยืนยันการยกเลิก</ActionLabel>
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
