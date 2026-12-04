"use client";

import { useCallback, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft } from "lucide-react";
import { toast } from "sonner";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import {
  listReviewerTickets,
  moveReviewerReport,
  type ReviewerConfirmedReport,
  type ReviewerTicketDetail,
  type ReviewerTicketSummary,
} from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { reviewerErrorIs, reviewerErrorMessage } from "../liveReviewer";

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
          className="min-h-11 shrink-0 self-start sm:min-h-0"
        >
          <ArrowRightLeft data-icon="inline-start" aria-hidden="true" />
          ย้ายเรื่อง
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!busy}>
        {useMerge ? (
          <>
            <DialogHeader>
              <DialogTitle>รวมเคสเพื่อย้ายรายงานสุดท้าย</DialogTitle>
              <DialogDescription>
                รายงานนี้เป็นรายงานเดียวของเรื่องนี้ หากต้องการย้ายไปรวมกับเรื่องอื่น กรุณาใช้ฟีเจอร์รวมเคส (Merge)
                เพื่อโอนย้ายผู้ได้รับผลกระทบและข้อมูลหน่วยงานอย่างครบถ้วน
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button asChild className="min-h-11">
                <Link
                  onClick={close}
                  href={`/reviewer/tickets/merge?source=${encodeURIComponent(ticket.ticketNumber)}`}
                >
                  ไปหน้ารวมเคส (Merge)
                </Link>
              </Button>
            </DialogFooter>
          </>
        ) : (
          <MoveReportPicker
            ticket={ticket}
            report={report}
            busy={busy}
            setBusy={setBusy}
            onLast={() => setHandoff(true)}
            onMoved={() => {
              setOpen(false);
              onMoved();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MoveReportPicker({
  ticket,
  report,
  busy,
  setBusy,
  onLast,
  onMoved,
}: {
  ticket: ReviewerTicketDetail;
  report: ReviewerConfirmedReport;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onLast: () => void;
  onMoved: () => void;
}) {
  const id = useId();
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<ReviewerTicketSummary>();
  const [error, setError] = useState("");
  const writing = useRef(false);
  const q = useDebouncedValue(search.trim());
  const load = useCallback(
    (signal: AbortSignal) => listReviewerTickets({ q, page, pageSize: 25 }, signal),
    [q, page],
  );
  const resource = useApiResource(load);
  const data = resource.result.status === "ready" ? resource.result.value : undefined;
  const candidates = data?.items.filter(
    (item) => item.id !== ticket.id && isActiveTicket(item.status) && !item.isSelfReported,
  );
  const targetID = target?.id;

  async function submit() {
    if (!targetID || busy || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await moveReviewerReport(ticket.id, report.id, targetID);
      toast.success(`ย้าย ${result.reportNumber} ไปยัง ${result.targetTicketNumber} แล้ว`, {
        action: {
          label: "ดูเรื่องปลายทาง",
          onClick: () => router.push(`/reviewer/tickets/${result.targetTicketNumber}`),
        },
      });
      onMoved();
    } catch (cause) {
      if (reviewerErrorIs(cause, "LAST_REPORT_USE_MERGE")) {
        onLast();
      } else if (
        ["NOT_FOUND", "TICKET_IS_FINAL", "SEPARATION_OF_DUTIES_VIOLATION"].some((code) =>
          reviewerErrorIs(cause, code),
        )
      ) {
        toast.error(reviewerErrorMessage(cause));
        onMoved();
      } else {
        setError(reviewerErrorMessage(cause));
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>ย้ายรายงาน {report.reportNumber}</DialogTitle>
        <DialogDescription>
          รายงานจะเชื่อมกับเรื่องปลายทาง ระบบจะให้ AI ประเมินทั้งสองเรื่องใหม่และส่งลิงก์ทางอีเมลให้ผู้แจ้ง
          สิทธิ์สนทนาส่วนตัวจะอิงกับเรื่องที่ผู้แจ้งมีรายงานอยู่
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={id}>ค้นหาเรื่องปลายทาง</Label>
        <Input
          id={id}
          type="search"
          value={search}
          className="min-h-11"
          disabled={busy}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
      </div>
      {resource.result.status === "loading" && (
        <Skeleton role="status" aria-label="กำลังค้นหาเรื่อง" className="h-24" />
      )}
      {resource.result.status === "error" && (
        <div role="alert">
          <p>{reviewerErrorMessage(resource.result.error)}</p>
          <Button variant="outline" onClick={resource.reload}>
            ลองอีกครั้ง
          </Button>
        </div>
      )}
      {data && candidates?.length === 0 && (
        <p className="text-muted-foreground">
          {page === 1 && data.pagination.totalPages <= 1
            ? "ไม่พบเรื่องที่เปิดอยู่ตรงกับการค้นหา"
            : "ไม่มีเรื่องปลายทางอื่นในหน้านี้ ลองเปลี่ยนหน้าหรือระบุคำค้นหาเพิ่มเติม"}
        </p>
      )}
      {candidates && candidates.length > 0 && (
        <fieldset className="grid max-h-64 gap-2 overflow-y-auto p-1">
          <legend className="sr-only">เลือกเรื่องปลายทาง</legend>
          {candidates.map((candidate) => (
            <label
              key={candidate.id}
              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-[:checked]:border-primary"
            >
              <input
                type="radio"
                name={id}
                checked={targetID === candidate.id}
                onChange={() => setTarget(candidate)}
                disabled={busy}
                className="mt-1 accent-primary"
              />
              <span className="grid min-w-0 gap-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono">{candidate.ticketNumber}</span>
                  <StatusBadge status={candidate.status} />
                  <SeverityBadge level={candidate.severity} />
                </span>
                <span className="font-medium [overflow-wrap:anywhere]">{candidate.title}</span>
                <span className="text-xs text-muted-foreground">
                  {candidate.location.locationName} · {candidate.confirmedReportCount} รายงาน
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {data && (page > 1 || data.pagination.totalPages > page) && (
        <div className="flex justify-between gap-2">
          <Button
            variant="outline"
            className="min-h-11"
            disabled={busy || page === 1}
            onClick={() => setPage(page - 1)}
          >
            ก่อนหน้า
          </Button>
          <Button
            variant="outline"
            className="min-h-11"
            disabled={busy || data.pagination.totalPages <= page}
            onClick={() => setPage(page + 1)}
          >
            ถัดไป
          </Button>
        </div>
      )}
      {target && (
        <p role="status">
          เรื่องปลายทาง <span className="font-mono">{target.ticketNumber}</span>
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button className="min-h-11" disabled={!targetID || busy} onClick={() => void submit()}>
          {busy ? "กำลังย้ายรายงาน…" : "ยืนยันย้ายรายงาน"}
        </Button>
      </DialogFooter>
    </>
  );
}
