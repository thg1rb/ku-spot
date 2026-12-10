"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowRightLeft, Info, MapPin } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import {
  getMoveReportCandidates,
  moveReviewerReport,
  type ReviewerConfirmedReport,
  type ReviewerTicketDetail,
  type ReviewerTicketSummary,
} from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { eligibleMoveTarget, MoveTicketCombobox } from "./MoveTicketCombobox";
import { reviewerErrorIs, reviewerErrorMessage, ticketConflictCodes } from "../liveReviewer";

import { InspectTicket, MoveCandidates } from "./MoveCandidates";

const headerClass = "shrink-0 rounded-t-lg border-b border-border bg-muted/30 px-5 py-4 sm:px-6";
const bodyClass = "flex w-full min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4 sm:px-6";
const footerClass =
  "mx-0 mb-0 shrink-0 flex-row flex-wrap justify-end rounded-b-lg border-t border-border bg-muted/30 px-5 py-3.5 sm:px-6";

type PickerProps = {
  ticket: ReviewerTicketDetail;
  report: ReviewerConfirmedReport;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onCancel: () => void;
  onLast: () => void;
  onMoved: () => void;
};

export function MoveReportPicker({
  ticket,
  report,
  busy,
  setBusy,
  onCancel,
  onLast,
  onMoved,
}: PickerProps) {
  const pickerId = useId();
  const {
    target,
    setTarget,
    error,
    outcome,
    candidates,
    targetID,
    sourceConflict,
    reload,
    submit,
  } = useMoveReport({ ticket, report, busy, setBusy, onLast, onMoved });

  return (
    <>
      <DialogHeader className={headerClass}>
        <p className="flex items-center gap-2 text-xs font-semibold text-primary">
          <ArrowRightLeft aria-hidden="true" className="size-4" /> ย้ายรายงานไปยังเรื่องอื่น
        </p>
        <DialogTitle className="text-lg font-semibold leading-snug">
          ย้ายรายงาน <span className="font-mono tabular-nums">{report.reportNumber}</span>
        </DialogTitle>
        <DialogDescription className="leading-relaxed">
          เลือกเรื่องที่เปิดอยู่ซึ่งเป็นเหตุการณ์เดียวกัน เพื่อโอนย้ายรายงานนี้ไปยังเรื่องปลายทาง
        </DialogDescription>
      </DialogHeader>
      <div className={bodyClass}>
        <MoveOverview
          {...{ ticket, report, target, busy }}
          onClear={() => {
            setTarget(undefined);
            document.getElementById(pickerId)?.focus();
          }}
        />
        <div className="grid min-w-0 shrink-0 gap-1.5">
          <Label id={`${pickerId}-label`} htmlFor={pickerId} className="text-sm font-semibold">
            ค้นหาและเลือกเรื่องปลายทาง
          </Label>
          <p id={`${pickerId}-hint`} className="text-xs leading-relaxed text-muted-foreground">
            ค้นหาจากเลขเรื่อง ชื่อเรื่อง สถานที่ หรือชื่อผู้แจ้ง
          </p>
          <MoveTicketCombobox
            id={pickerId}
            labelId={`${pickerId}-label`}
            describedBy={`${pickerId}-hint`}
            sourceID={ticket.id}
            selected={target}
            onChange={setTarget}
            disabled={busy}
          />
        </div>
        <MoveCandidates
          {...{ outcome, candidates, targetID, sourceConflict, busy, setTarget }}
          reload={reload}
        />
        <p className="flex shrink-0 items-start gap-2 rounded-md border border-border bg-muted/25 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          หลังย้ายรายงาน ระบบจะให้ AI ประเมินทั้งสองเรื่องใหม่ ส่งลิงก์เรื่องปลายทางให้ผู้แจ้งทางอีเมล
          และสิทธิ์สนทนาส่วนตัวจะอิงกับเรื่องที่ผู้แจ้งมีรายงานอยู่
        </p>
      </div>
      {error && (
        <div className="shrink-0 px-5 pb-3 sm:px-6">
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        </div>
      )}
      <DialogFooter className={footerClass}>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={busy}
          onClick={onCancel}
        >
          ยกเลิก
        </Button>
        <Button
          className="min-h-11"
          disabled={!targetID || busy || sourceConflict}
          onClick={() => void submit()}
        >
          {busy ? "กำลังย้ายรายงาน…" : "ยืนยันย้ายรายงาน"}
        </Button>
      </DialogFooter>
    </>
  );
}

function MoveOverview({
  ticket,
  report,
  target,
  busy,
  onClear,
}: Pick<PickerProps, "ticket" | "report" | "busy"> & {
  target: ReviewerTicketSummary | undefined;
  onClear: () => void;
}) {
  return (
    <div className="grid shrink-0 items-stretch gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <section
        aria-label="รายงานที่จะย้าย"
        className="grid min-w-0 content-start gap-1.5 rounded-lg border border-border bg-muted/25 p-3"
      >
        <p className="text-xs leading-relaxed text-muted-foreground">
          รายงานที่จะย้าย · จาก <span className="font-mono tabular-nums">{ticket.ticketNumber}</span>
        </p>
        <Badge variant="outline" className="font-mono tabular-nums" translate="no">
          {report.reportNumber}
        </Badge>
        <p className="line-clamp-2 text-sm font-semibold leading-relaxed wrap-anywhere">
          {report.aiGeneratedTitle ?? report.title}
        </p>
        {report.location.locationName && (
          <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
            <MapPin aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            {report.location.locationName}
          </p>
        )}
      </section>
      <div
        aria-hidden="true"
        className="grid size-8 place-items-center self-center justify-self-center rounded-full border border-border bg-card text-primary"
      >
        <ArrowRight className="size-4 rotate-90 sm:rotate-0" />
      </div>
      <section
        aria-label="เรื่องปลายทาง"
        data-selected={!!target}
        className="grid min-w-0 content-center gap-2 rounded-lg border border-dashed border-border bg-muted/15 p-3 text-center data-[selected=true]:content-between data-[selected=true]:border-solid data-[selected=true]:border-(--color-brand-border) data-[selected=true]:border-l-4 data-[selected=true]:border-l-primary data-[selected=true]:bg-(--color-brand-soft)/35 data-[selected=true]:text-start"
      >
        <div role="status" className="grid min-w-0 gap-1.5">
          <p className="text-xs font-semibold text-muted-foreground">เรื่องปลายทาง</p>
          {target ? (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="font-mono tabular-nums" translate="no">
                  {target.ticketNumber}
                </Badge>
                <StatusBadge status={target.status} />
                <SeverityBadge level={target.severity} />
              </div>
              <p className="text-sm font-semibold leading-relaxed wrap-anywhere">{target.title}</p>
            </>
          ) : (
            <>
              <p className="font-medium">ยังไม่ได้เลือกเรื่องปลายทาง</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                เลือกจากช่องค้นหาหรือรายการแนะนำด้านล่าง
              </p>
            </>
          )}
        </div>
        {target && (
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <InspectTicket ticket={target} />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11"
              disabled={busy}
              onClick={onClear}
            >
              ล้าง
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

function useMoveReport({
  ticket,
  report,
  busy,
  setBusy,
  onLast,
  onMoved,
}: Omit<PickerProps, "onCancel">) {
  const router = useRouter();
  const [target, setTarget] = useState<ReviewerTicketSummary>();
  const [error, setError] = useState("");
  const writing = useRef(false);
  const handledConflict = useRef(false);
  const load = useCallback(
    (signal: AbortSignal) => getMoveReportCandidates(ticket.id, report.id, signal),
    [ticket.id, report.id],
  );
  const recommendations = useApiResource(load);
  const outcome = recommendations.result;
  const candidates =
    outcome.status === "ready"
      ? outcome.value.candidates.filter((item) => eligibleMoveTarget(item.ticket, ticket.id))
      : [];
  const targetID = target?.id;
  const sourceConflict =
    outcome.status === "error" &&
    ticketConflictCodes.some((code) => reviewerErrorIs(outcome.error, code));

  useEffect(() => {
    if (outcome.status !== "error" || !sourceConflict || busy || handledConflict.current) return;
    handledConflict.current = true;
    toast.error(reviewerErrorMessage(outcome.error));
    onMoved();
  }, [outcome, sourceConflict, busy, onMoved]);

  async function submit() {
    if (!targetID || busy || sourceConflict || writing.current) return;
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
      } else if (ticketConflictCodes.some((code) => reviewerErrorIs(cause, code))) {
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

  return {
    target,
    setTarget,
    error,
    outcome,
    candidates,
    targetID,
    sourceConflict,
    reload: recommendations.reload,
    submit,
  };
}
