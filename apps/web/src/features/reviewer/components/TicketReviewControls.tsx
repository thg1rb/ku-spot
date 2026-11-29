"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorNotice, namedOptions } from "@/components/shared/Controls";
import { MultiChoice, TextField } from "@/components/shared/FormControls";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { CampusMapPicker } from "@/features/map";
import type {
  CampusLocation,
  Department,
  Report,
  TicketDepartmentAssignment,
} from "@/types/domain";
import { sameDepartmentSelection } from "@/lib/domain/validation";
import { exceedsLength, reviewerErrorIs, reviewerErrorMessage } from "../liveReviewer";

type SaveResult = Promise<string | undefined>;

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
    <section className="campus-panel grid gap-3 p-4">
      <h2 className="font-semibold">จัดการหน่วยงาน</h2>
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

type CorrectionFields = Pick<Report, "description" | "location">;

export function CorrectReport({
  report,
  locations,
  disabled,
  save,
  description = "แก้ไขชื่อ รายละเอียด หรือจุดที่พบปัญหา",
  onFinal,
  successMessage = "บันทึกรายงานที่แก้ไขแล้ว",
}: {
  report: Pick<Report, "reportNumber" | "title" | "aiGeneratedTitle"> & CorrectionFields;
  locations: CampusLocation[];
  disabled: boolean;
  save: (title: string, fields: CorrectionFields) => SaveResult;
  description?: string;
  successMessage?: string;
  onFinal?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(report.aiGeneratedTitle ?? report.title);
  const [details, setDetails] = useState(report.description);
  const [location, setLocation] = useState(report.location);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);

  function changeOpen(next: boolean) {
    if (writing.current) return;
    setOpen(next);
    setTitle(report.aiGeneratedTitle ?? report.title);
    setDetails(report.description);
    setLocation(report.location);
    setError("");
  }

  async function submit() {
    if (disabled || writing.current) return;
    if (!title.trim() || !details.trim() || !location) {
      setError("กรุณากรอกชื่อ รายละเอียด และสถานที่");
      return;
    }
    if (exceedsLength(title, 200) || exceedsLength(details, 5000)) {
      setError("ชื่อรายงานต้องไม่เกิน 200 ตัวอักษร และรายละเอียดต้องไม่เกิน 5,000 ตัวอักษร");
      return;
    }
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const message = await save(title, { description: details, location });
      if (message) setError(message);
      else {
        setOpen(false);
        toast.success(successMessage);
      }
    } catch (cause) {
      if (reviewerErrorIs(cause, "TICKET_IS_FINAL")) onFinal?.();
      setError(reviewerErrorMessage(cause));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button disabled={disabled} variant="outline">
          แก้ไข {report.reportNumber}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>แก้ไขรายงาน {report.reportNumber}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <FieldGroup className="gap-3">
          <TextField label="ชื่อรายงาน" value={title} onChange={setTitle} required disabled={busy} />
          <TextField
            label="รายละเอียดปัญหา"
            value={details}
            onChange={setDetails}
            multiline
            required
            disabled={busy}
          />
          <div inert={busy}>
            <CampusMapPicker
              locations={locations}
              value={location}
              onChange={(value) => {
                if (!writing.current) setLocation(value);
              }}
            />
          </div>
        </FieldGroup>
        {error && <ErrorNotice message={error} />}
        <DialogFooter>
          <Button disabled={disabled || busy} onClick={() => void submit()}>
            บันทึกรายงานที่แก้ไข
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
