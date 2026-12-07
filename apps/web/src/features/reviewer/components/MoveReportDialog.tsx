"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowRightLeft,
  Check,
  ExternalLink,
  GitMerge,
  Info,
  MapPin,
  Target,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getMoveReportCandidates,
  moveReviewerReport,
  type ReviewerConfirmedReport,
  type ReviewerTicketDetail,
  type ReviewerTicketSummary,
} from "@/lib/api/reviewer";
import { ApiError } from "@/lib/api/client";
import { useApiResource } from "@/lib/api/useApiResource";
import {
  eligibleMoveTarget,
  MoveTicketCombobox,
  MoveTicketLabel,
  MoveTicketMetadata,
} from "./MoveTicketCombobox";
import { reviewerErrorIs, reviewerErrorMessage, ticketConflictCodes } from "../liveReviewer";

const headerClass = "shrink-0 rounded-t-lg border-b border-border bg-muted/30 px-5 py-4 sm:px-6";
const bodyClass = "grid min-h-0 flex-1 content-start gap-5 overflow-y-auto px-5 py-4 sm:px-6";
const footerClass =
  "mx-0 mb-0 shrink-0 flex-row flex-wrap justify-end rounded-b-lg border-t border-border bg-muted/30 px-5 py-3.5 sm:px-6";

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
              เรื่องต้นทาง <strong className="font-mono tabular-nums">{ticket.ticketNumber}</strong>
              {" · "}รายงาน{" "}
              <strong className="font-mono tabular-nums">{report.reportNumber}</strong>
            </p>
          </div>
          <DialogFooter className={footerClass}>
            <Button type="button" variant="outline" className="min-h-11" onClick={close}>
              ยกเลิก
            </Button>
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
        className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-2xl"
        showCloseButton={!busy}
      >
        {renderMoveDialog()}
      </DialogContent>
    </Dialog>
  );
}

function MoveReportPicker({
  ticket,
  report,
  busy,
  setBusy,
  onCancel,
  onLast,
  onMoved,
}: {
  ticket: ReviewerTicketDetail;
  report: ReviewerConfirmedReport;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onCancel: () => void;
  onLast: () => void;
  onMoved: () => void;
}) {
  const router = useRouter();
  const pickerId = useId();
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
        <div className="grid items-stretch gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          <section
            aria-label="รายงานที่จะย้าย"
            className="grid min-w-0 content-start gap-1.5 rounded-lg border border-border bg-muted/25 p-3"
          >
            <p className="text-xs leading-relaxed text-muted-foreground">
              รายงานที่จะย้าย · จาก{" "}
              <span className="font-mono tabular-nums">{ticket.ticketNumber}</span>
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
                  <p className="text-sm font-semibold leading-relaxed wrap-anywhere">
                    {target.title}
                  </p>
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
                  onClick={() => {
                    setTarget(undefined);
                    document.getElementById(pickerId)?.focus();
                  }}
                >
                  ล้าง
                </Button>
              </div>
            )}
          </section>
        </div>
        <div className="grid min-w-0 gap-1.5">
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
        <section className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-2.5">
            <h3 className="flex items-center gap-2 font-semibold leading-snug">
              <Target aria-hidden="true" className="size-4 shrink-0 text-primary" />
              เรื่องที่ตรงกับรายงานนี้ · เรียงตามความมั่นใจ
            </h3>
            {outcome.status === "ready" && outcome.value.aiStatus === "COMPLETED" && (
              <Badge variant="outline" className="tabular-nums">
                {candidates.length} เรื่อง
              </Badge>
            )}
          </div>
          {outcome.status === "loading" && (
            <Skeleton role="status" aria-label="กำลังโหลดเรื่องที่แนะนำ" className="m-4 h-24" />
          )}
          {outcome.status === "error" &&
            !sourceConflict &&
            (outcome.error instanceof ApiError &&
            outcome.error.status < 500 &&
            outcome.error.status !== 408 &&
            outcome.error.status !== 429 ? (
              <Alert className="m-4 w-auto">
                <AlertDescription>{reviewerErrorMessage(outcome.error)}</AlertDescription>
              </Alert>
            ) : (
              <Alert data-tone="warning" className="m-4 w-auto">
                <AlertDescription>
                  โหลดเรื่องที่แนะนำไม่สำเร็จ ยังสามารถค้นหาและเลือกจากรายการด้านบนได้
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-2 min-h-11 w-fit"
                    disabled={busy}
                    onClick={recommendations.reload}
                  >
                    ลองอีกครั้ง
                  </Button>
                </AlertDescription>
              </Alert>
            ))}
          {outcome.status === "ready" && outcome.value.aiStatus === "UNAVAILABLE" && (
            <p role="status" className="p-4 text-sm leading-relaxed text-muted-foreground">
              ไม่มีข้อมูลความคล้ายจาก AI สำหรับรายงานนี้ สามารถค้นหาและเลือกเรื่องได้จากรายการด้านบน
            </p>
          )}
          {outcome.status === "ready" &&
            outcome.value.aiStatus === "COMPLETED" &&
            candidates.length === 0 && (
              <p role="status" className="p-4 text-sm leading-relaxed text-muted-foreground">
                ไม่พบเรื่องที่เปิดอยู่และมีความคล้ายถึงเกณฑ์ ลองค้นหาจากรายการด้านบน
              </p>
            )}
          {candidates.length > 0 && (
            <ol className="divide-y divide-border">
              {candidates.map(({ ticket: candidate, similarity }, index) => {
                const selected = targetID === candidate.id;
                const confidence = Math.round(similarity);
                function matchTone() {
                  if (confidence >= 65) return "success";
                  if (confidence >= 40) return "warning";
                  return "neutral";
                }

                const tone = matchTone();
                return (
                  <li
                    key={candidate.id}
                    data-selected={selected}
                    className="grid min-w-0 gap-3 border-l-4 border-l-transparent p-3.5 transition-colors data-[selected=true]:border-l-primary data-[selected=true]:bg-(--color-brand-soft)/35 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                  >
                    <div className="grid min-w-0 gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" data-tone={tone} className="tabular-nums">
                          อันดับ {index + 1} · ความมั่นใจ {confidence}%
                        </Badge>
                        <StatusBadge status={candidate.status} />
                        <SeverityBadge level={candidate.severity} />
                      </div>
                      <h4 className="text-sm font-semibold leading-relaxed wrap-anywhere">
                        <MoveTicketLabel ticket={candidate} />
                      </h4>
                      <MoveTicketMetadata ticket={candidate} showBadges={false} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={selected ? "default" : "outline"}
                        className="min-h-11"
                        aria-pressed={selected}
                        disabled={busy}
                        onClick={() => setTarget(selected ? undefined : candidate)}
                      >
                        {selected && <Check aria-hidden="true" />}
                        เลือกเรื่องนี้
                        <span className="sr-only"> {candidate.ticketNumber}</span>
                      </Button>
                      <InspectTicket ticket={candidate} />
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
        <p className="flex items-start gap-2 rounded-md border border-border bg-muted/25 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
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

function InspectTicket({ ticket }: { ticket: ReviewerTicketSummary }) {
  return (
    <Button asChild variant="ghost" size="sm" className="min-h-11">
      <Link
        href={`/reviewer/tickets/${encodeURIComponent(ticket.ticketNumber)}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        <ExternalLink aria-hidden="true" />
        เปิดดู<span className="sr-only"> {ticket.ticketNumber}</span>
      </Link>
    </Button>
  );
}
