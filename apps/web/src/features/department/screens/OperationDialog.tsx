import type { Dispatch, SetStateAction } from "react";
import { useId, useState } from "react";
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
import { ImageUploader } from "@/features/reports";
import { ApiError } from "@/lib/api/client";
import {
  completeDepartmentWork,
  recordDepartmentAction,
  type DepartmentTicket,
} from "@/lib/api/department";
import { uploadActivityImage } from "@/lib/api/media";
import type { ReportImage } from "@/types/domain";
import { departmentError } from "../liveDepartment";

export function OperationDialog({
  ticket,
  complete,
  disabled,
  onUpdated,
  onConflict,
}: {
  ticket: DepartmentTicket;
  complete: boolean;
  disabled: boolean;
  onUpdated: (ticket: DepartmentTicket) => void;
  onConflict: () => void;
}) {
  const { refresh } = useLiveSession();
  const action = useActionFeedback();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [evidence, setEvidence] = useState<ReportImage[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const noteHint = useId();
  const length = [...note].length;
  const tooLong = length > 2000;
  const heading = complete ? "ยืนยันเสร็จสิ้นในส่วนของหน่วยงาน" : "บันทึกการดำเนินงาน";

  function close() {
    setOpen(false);
    setNote("");
    setEvidence([]);
    setUploading(false);
    setError("");
  }

  async function submit() {
    try {
      const evidenceImageIds = evidence.map((image) => image.id);
      if (complete) {
        const updated = await completeDepartmentWork(ticket.id, {
          note: note.trim(),
          evidenceImageIds,
        });
        toast.success(updated.autoResolved ? "แก้ไขเรื่องเสร็จแล้ว" : "ยืนยันการเสร็จสิ้นของหน่วยงานแล้ว");
        onUpdated(updated);
      } else {
        const updated = await recordDepartmentAction(ticket.id, {
          summary: note.trim(),
          evidenceImageIds,
        });
        toast.success("บันทึกการดำเนินงานแล้ว");
        onUpdated(updated.ticket);
      }
      close();
    } catch (failure) {
      setError(departmentError(failure));
      if (
        failure instanceof ApiError &&
        failure.status === 401 &&
        failure.code === "UNAUTHENTICATED"
      ) {
        await refresh();
      } else if (failure instanceof ApiError && failure.status === 409) {
        toast.error(departmentError(failure));
        onConflict();
      }
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (value) setOpen(true);
        else if (!action.pending && !uploading) close();
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={disabled} variant={complete ? "default" : "outline"}>
          {heading}
        </Button>
      </DialogTrigger>
      <OperationDialogContent
        uploading={uploading}
        action={action}
        heading={heading}
        complete={complete}
        ticket={ticket}
        note={note}
        setNote={setNote}
        tooLong={tooLong}
        noteHint={noteHint}
        length={length}
        evidence={evidence}
        setEvidence={setEvidence}
        setUploading={setUploading}
        error={error}
        submit={submit}
      />
    </Dialog>
  );
}

function OperationDialogContent({
  uploading,
  action,
  heading,
  complete,
  ticket,
  note,
  setNote,
  tooLong,
  noteHint,
  length,
  evidence,
  setEvidence,
  setUploading,
  error,
  submit,
}: {
  uploading: boolean;
  action: {
    pending: boolean;
    run: <T>(
      action: () => T | Promise<T>,
      finish: (result: T) => void,
      announce?: boolean,
    ) => Promise<void>;
  };
  heading: "ยืนยันเสร็จสิ้นในส่วนของหน่วยงาน" | "บันทึกการดำเนินงาน";
  complete: boolean;
  ticket: DepartmentTicket;
  note: string;
  setNote: Dispatch<SetStateAction<string>>;
  tooLong: boolean;
  noteHint: string;
  length: number;
  evidence: ReportImage[];
  setEvidence: Dispatch<SetStateAction<ReportImage[]>>;
  setUploading: Dispatch<SetStateAction<boolean>>;
  error: string;
  submit: () => Promise<void>;
}) {
  return (
    <DialogContent
      className="max-h-[85dvh] overflow-y-auto"
      showCloseButton={!uploading && !action.pending}
    >
      <DialogHeader>
        <DialogTitle>{heading}</DialogTitle>
        <DialogDescription>
          {complete && ticket.isLastIncompleteDepartment
            ? "เมื่อยืนยัน หน่วยงานที่รับผิดชอบจะเสร็จสิ้นครบและระบบจะเปลี่ยนสถานะเป็นแก้ไขเสร็จแล้วทันที"
            : "ข้อมูลการดำเนินงานและภาพหลักฐานจะแสดงในไทม์ไลน์สาธารณะ"}
        </DialogDescription>
      </DialogHeader>
      <TextField
        label={complete ? "สรุปการดำเนินงาน (ถ้ามี)" : "รายละเอียดการดำเนินงาน"}
        value={note}
        onChange={setNote}
        required={!complete}
        invalid={tooLong}
        describedBy={noteHint}
        multiline
      />
      <div id={noteHint} className="text-sm text-muted-foreground">
        <p aria-live="polite" className="tabular-nums">
          {length} / 2000
        </p>
        {tooLong && (
          <p role="alert" className="text-destructive">
            กรอกได้ไม่เกิน 2,000 ตัวอักษร
          </p>
        )}
      </div>
      <ImageUploader
        images={evidence}
        onChange={setEvidence}
        optional
        upload={uploadActivityImage}
        onBusyChange={setUploading}
        disabled={action.pending}
      />
      {error && <ErrorNotice message={error} />}
      <DialogFooter>
        <Button
          disabled={action.pending || uploading || (!complete && !note.trim()) || tooLong}
          onClick={() => void action.run(submit, () => undefined)}
        >
          <ActionLabel pending={action.pending}>
            {complete ? "ยืนยันเสร็จสิ้น" : "บันทึกการดำเนินงาน"}
          </ActionLabel>
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
