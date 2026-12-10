"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRightLeft, GitMerge } from "lucide-react";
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
import { type ReviewerConfirmedReport, type ReviewerTicketDetail } from "@/lib/api/reviewer";

const headerClass = "shrink-0 rounded-t-lg border-b border-border bg-muted/30 px-5 py-4 sm:px-6";
const bodyClass = "grid min-h-0 flex-1 content-start gap-5 overflow-y-auto px-5 py-4 sm:px-6";
const footerClass =
  "mx-0 mb-0 shrink-0 flex-row flex-wrap justify-end rounded-b-lg border-t border-border bg-muted/30 px-5 py-3.5 sm:px-6";

import { MoveReportPicker } from "./MoveReportPicker";

export function MoveReportDialog({
  ticket,
  report,
  onMoved,
}: {
  ticket: ReviewerTicketDetail;
  report: ReviewerConfirmedReport;
  onMoved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [handoff, setHandoff] = useState(false);
  const [busy, setBusy] = useState(false);
  const useMerge = handoff || ticket.reports.length === 1;

  function close() {
    setOpen(false);
    setHandoff(false);
    if (handoff) onMoved();
  }

  function renderMoveDialog() {
    if (useMerge)
      return (
        <MergeHandoff
          ticketNumber={ticket.ticketNumber}
          reportNumber={report.reportNumber}
          close={close}
        />
      );
    if (open)
      return (
        <MoveReportPicker
          ticket={ticket}
          report={report}
          busy={busy}
          setBusy={setBusy}
          onCancel={close}
          onLast={() => setHandoff(true)}
          onMoved={() => {
            setOpen(false);
            onMoved();
          }}
        />
      );
    return null;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (next) setOpen(true);
        else close();
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label={`ย้ายเรื่อง ${report.reportNumber}`}
          className="min-h-11 shrink-0"
        >
          <ArrowRightLeft data-icon="inline-start" aria-hidden="true" />
          ย้ายเรื่อง
        </Button>
      </DialogTrigger>
      <DialogContent
        className="flex! max-h-[92dvh] w-full! flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl!"
        showCloseButton={!busy}
      >
        {renderMoveDialog()}
      </DialogContent>
    </Dialog>
  );
}

function MergeHandoff({
  ticketNumber,
  reportNumber,
  close,
}: {
  ticketNumber: string;
  reportNumber: string;
  close: () => void;
}) {
  return (
    <>
      <DialogHeader className={headerClass}>
        <p className="flex items-center gap-2 text-xs font-semibold text-primary">
          <GitMerge aria-hidden="true" className="size-4" /> รวมเคส
        </p>
        <DialogTitle className="text-lg font-semibold leading-snug">
          รวมเคสเพื่อย้ายรายงานสุดท้าย
        </DialogTitle>
        <DialogDescription className="leading-relaxed">
          รายงานนี้เป็นรายงานเดียวของเรื่องนี้ หากต้องการย้ายไปรวมกับเรื่องอื่น กรุณาใช้ฟีเจอร์รวมเคส (Merge)
          เพื่อโอนย้ายผู้ได้รับผลกระทบและข้อมูลหน่วยงานอย่างครบถ้วน
        </DialogDescription>
      </DialogHeader>
      <div className={bodyClass}>
        <p className="rounded-lg border border-border bg-muted/25 p-3 leading-relaxed">
          เรื่องต้นทาง <strong className="font-mono tabular-nums">{ticketNumber}</strong>
          {" · "}รายงาน <strong className="font-mono tabular-nums">{reportNumber}</strong>
        </p>
      </div>
      <DialogFooter className={footerClass}>
        <Button type="button" variant="outline" className="min-h-11" onClick={close}>
          ยกเลิก
        </Button>
        <Button asChild className="min-h-11">
          <Link
            onClick={close}
            href={`/reviewer/tickets/merge?source=${encodeURIComponent(ticketNumber)}`}
          >
            ไปหน้ารวมเคส (Merge)
          </Link>
        </Button>
      </DialogFooter>
    </>
  );
}
