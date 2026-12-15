"use client";

import { trimUnicodeWhitespace } from "@/lib/domain/text";
import { useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Ban, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  detachAndRejectReviewerReport,
  type ReviewerConfirmedReport,
  type ReviewerTicketDetail,
} from "@/lib/api/reviewer";
import { reviewerErrorIs, reviewerErrorMessage } from "../liveReviewer";

const reasonLimit = 1000;
const quickReasons = [
  "มีข้อมูลส่วนบุคคล (PII) / นอกขอบเขต",
  "ข้อมูลหรือภาพไม่ชัดเจนเพียงพอ",
  "รายงานซ้ำหรือไม่ใช่ปัญหาจริง",
];

type DetachRejectProps = {
  ticket: Pick<ReviewerTicketDetail, "id" | "ticketNumber" | "status" | "reports">;
  report: Pick<ReviewerConfirmedReport, "id" | "reportNumber">;
  onDetached: () => void;
};

export function DetachRejectReportDialog({ ticket, report, onDetached }: DetachRejectProps) {
  const dialog = useDetachRejectDialog({ ticket, report, onDetached });
  const { open, busy, voidMode, escalated, showWorkWarning, submit, reasonField } = dialog;
  return (
    <Dialog open={open} onOpenChange={dialog.changeOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`ถอนและปฏิเสธ ${report.reportNumber}`}
          className="min-h-11 text-destructive hover:bg-[var(--color-danger-bg)] hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <Ban data-icon="inline-start" aria-hidden="true" />
          ถอนและปฏิเสธ
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>ถอนและปฏิเสธรายงาน {report.reportNumber}</DialogTitle>
          <DialogDescription>ระบุเหตุผลที่จะส่งให้ผู้แจ้งทางอีเมล</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <DetachConsequences
            {...{ voidMode, escalated, showWorkWarning }}
            ticketNumber={ticket.ticketNumber}
          />
          <DetachReasonField {...reasonField} />
          {voidMode && (
            <label className="flex min-h-11 cursor-pointer items-start gap-2 py-2 text-sm leading-relaxed">
              <input
                type="checkbox"
                className="mt-1 size-4 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                checked={dialog.acknowledged}
                onChange={(event) => dialog.setAcknowledged(event.target.checked)}
                disabled={busy}
              />
              ฉันเข้าใจว่าเรื่องนี้จะถูกลบออกจากระบบถาวรและไม่สามารถกู้คืนได้
            </label>
          )}
          {dialog.error && (
            <Alert data-tone="danger" variant="destructive">
              <AlertDescription>{dialog.error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={dialog.dismiss}
            >
              ยกเลิก
            </Button>
            <Button
              type="submit"
              variant="destructive"
              className="min-h-11"
              disabled={busy || !dialog.canSubmit}
            >
              {voidMode ? "ยืนยันลบเรื่องและปฏิเสธรายงาน" : "ยืนยันถอนและปฏิเสธรายงาน"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DetachConsequences({
  voidMode,
  escalated,
  showWorkWarning,
  ticketNumber,
}: {
  voidMode: boolean;
  escalated: boolean;
  showWorkWarning: boolean;
  ticketNumber: string;
}) {
  return voidMode ? (
    <div className="grid gap-2">
      {escalated && (
        <p role="status" className="text-sm leading-relaxed">
          รายงานอื่นถูกนำออกแล้ว กรุณาตรวจสอบผลของการลบเรื่องและยืนยันอีกครั้ง
        </p>
      )}
      <Alert data-tone="danger" variant="destructive">
        <TriangleAlert aria-hidden="true" />
        <AlertTitle>
          คำเตือน: รายงานนี้เป็นใบเดียวของเรื่อง — การยืนยันจะลบเรื่อง {ticketNumber} ออกจากระบบถาวร
        </AlertTitle>
      </Alert>
      {showWorkWarning && (
        <Alert data-tone="danger" variant="destructive">
          <AlertTitle>ข้อมูลการดำเนินงานจะถูกลบถาวร</AlertTitle>
          <AlertDescription>
            รวมถึงงานของหน่วยงานที่รับผิดชอบ ประวัติการดำเนินงาน ภาพหลักฐาน และข้อความสนทนาส่วนตัวของเรื่องนี้
          </AlertDescription>
        </Alert>
      )}
    </div>
  ) : (
    <ul className="list-disc space-y-1 rounded-md bg-muted/35 py-3 pr-3 pl-7 text-sm leading-relaxed">
      <li>รายงานจะถูกปฏิเสธและซ่อนจากมุมมองภายในมหาวิทยาลัยทันที ภาพจะเปิดได้เฉพาะผู้แจ้งและผู้ตรวจสอบ</li>
      <li>ผู้แจ้งจะได้รับอีเมล และเสียสิทธิ์สนทนาส่วนตัวหากไม่มีรายงานอื่นในเรื่องนี้</li>
      <li>เรื่องยังดำเนินต่อ และ AI จะประเมินรายงานที่เหลืออีกครั้ง</li>
    </ul>
  );
}

function DetachReasonField({
  reasonId,
  voidMode,
  busy,
  reason,
  setReason,
  count,
  invalidReason,
}: {
  reasonId: string;
  voidMode: boolean;
  busy: boolean;
  reason: string;
  setReason: (value: string) => void;
  count: number;
  invalidReason: boolean;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={reasonId}>เหตุผลที่ปฏิเสธ</Label>
      {!voidMode && (
        <div className="flex flex-wrap gap-2">
          {quickReasons.map((quickReason) => (
            <Button
              key={quickReason}
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 rounded-full"
              disabled={busy}
              onClick={() => setReason(quickReason)}
            >
              {quickReason}
            </Button>
          ))}
        </div>
      )}
      <Textarea
        id={reasonId}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        required
        disabled={busy}
        aria-invalid={invalidReason}
        aria-describedby={`${reasonId}-count`}
        className="min-h-24 leading-relaxed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      />
      <p
        id={`${reasonId}-count`}
        className={invalidReason ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
      >
        {count}/{reasonLimit} ตัวอักษร
      </p>
    </div>
  );
}

function useDetachRejectDialog({ ticket, report, onDetached }: DetachRejectProps) {
  const router = useRouter();
  const reasonId = useId();
  const writing = useRef(false);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [escalated, setEscalated] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const voidMode = ticket.reports.length === 1 || escalated;
  const showWorkWarning =
    escalated || ticket.status === "IN_PROGRESS" || ticket.status === "WAITING_INFORMATION";
  const trimmedReason = trimUnicodeWhitespace(reason);
  const count = Array.from(trimmedReason).length;
  const invalidReason = count > reasonLimit || trimmedReason.includes("\0");
  const canSubmit = count > 0 && !invalidReason && (!voidMode || acknowledged);

  function reset() {
    setOpen(false);
    setReason("");
    setEscalated(false);
    setAcknowledged(false);
    setError("");
  }

  function dismiss() {
    reset();
    if (escalated) onDetached();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await detachAndRejectReviewerReport(ticket.id, report.id, {
        reason: trimmedReason,
        confirmVoidTicket: voidMode && acknowledged,
      });
      reset();
      if (result.ticketVoided) {
        toast.success("ลบเรื่องและปฏิเสธรายงานแล้ว");
        router.replace("/reviewer");
      } else {
        toast.success("ถอนและปฏิเสธรายงานแล้ว");
        onDetached();
      }
    } catch (cause) {
      if (reviewerErrorIs(cause, "CONFIRM_VOID_REQUIRED")) {
        setEscalated(true);
        setAcknowledged(false);
      } else if (
        ["NOT_FOUND", "TICKET_IS_FINAL", "SEPARATION_OF_DUTIES_VIOLATION"].some((code) =>
          reviewerErrorIs(cause, code),
        )
      ) {
        reset();
        toast.error(reviewerErrorMessage(cause));
        onDetached();
      } else if (reviewerErrorIs(cause, "SERVICE_UNAVAILABLE")) {
        setError("ระบบไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่อีกครั้ง");
      } else {
        setError(reviewerErrorMessage(cause));
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function changeOpen(next: boolean) {
    if (writing.current) return;
    if (next) setOpen(true);
    else dismiss();
  }

  return {
    open,
    busy,
    voidMode,
    escalated,
    showWorkWarning,
    submit,
    changeOpen,
    reasonField: { reasonId, voidMode, busy, reason, setReason, count, invalidReason },
    acknowledged,
    setAcknowledged,
    error,
    dismiss,
    canSubmit,
  };
}
