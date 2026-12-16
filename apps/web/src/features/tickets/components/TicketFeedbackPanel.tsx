"use client";

import {
  submitTicketFeedback,
  type FeedbackAggregate,
  type FeedbackInput,
  type TicketFeedback,
} from "@/lib/api/feedback";
import { getPublicTicket, type PublicTicket } from "@/lib/api/publicTickets";

import { useCallback, useState, type ReactNode } from "react";
import { ClipboardCheck, Lock } from "lucide-react";
import { ApiError } from "@/lib/api/client";
import { useApiResource } from "@/lib/api/useApiResource";
import { Button } from "@/components/ui/button";
import { ProgressMeter } from "@/components/shared/ProgressMeter";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { ErrorNotice } from "@/components/shared/Controls";
import { feedbackDimensions, feedbackKeys, formatSatisfactionRate } from "@/lib/domain/analytics";
import { formatThaiDateTime } from "@/lib/format";
import type { FeedbackReasonCode } from "@/types/domain";

import { reasonEntries, verdictOptions } from "./feedbackPresentation";
import { FeedbackForm } from "./FeedbackForm";

export function FeedbackScores({ summary }: { summary: FeedbackAggregate }) {
  return (
    <>
      <div aria-live="polite">
        {summary.count === 0 ? (
          <p className="rounded-lg border border-dashed bg-muted/30 px-4 py-3.5 text-sm text-muted-foreground">
            ยังไม่มีการประเมิน
          </p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/35 p-3.5">
            <div className="grid gap-1 text-xs text-muted-foreground">
              <span className="font-medium">ความพึงพอใจโดยรวม</span>
              <span className="tabular-nums">
                พอใจ {summary.satisfiedCount} จาก {summary.count} ผู้ประเมิน
              </span>
            </div>
            <strong className="text-xl font-semibold text-primary tabular-nums">
              {formatSatisfactionRate(summary.satisfactionRate)} พอใจ
            </strong>
          </div>
        )}
      </div>
      {summary.count > 0 && (
        <dl className="grid gap-3">
          {feedbackKeys.map((key) => (
            <div key={key} className="grid gap-1">
              <dt className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
                {feedbackDimensions[key]}{" "}
                <span className="ml-auto text-xs font-medium text-muted-foreground tabular-nums">
                  {formatSatisfactionRate(summary.dimensions[key].satisfactionRate)} (
                  {summary.dimensions[key].satisfiedCount}/{summary.count})
                </span>
              </dt>
              <dd className="w-full min-w-0">
                <ProgressMeter
                  max={100}
                  value={summary.dimensions[key].satisfactionRate ?? 0}
                  label={feedbackDimensions[key]}
                />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

const feedbackAlreadySubmittedMessage = "คุณได้ส่งผลการประเมินสำหรับเรื่องนี้ไปแล้ว ไม่สามารถแก้ไขได้";

function SubmittedFeedbackView({ submission }: { submission: TicketFeedback }) {
  return (
    <section className="grid min-w-0 gap-4 rounded-lg border bg-muted/25 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-1">
          <h3 className="text-sm font-semibold text-foreground">ผลการประเมินของคุณ</h3>
          <p className="text-xs text-muted-foreground">
            ส่งเมื่อ{" "}
            <time dateTime={submission.createdAt}>{formatThaiDateTime(submission.createdAt)}</time>
          </p>
        </div>
        <Badge variant="secondary" data-tone="success" className="gap-1">
          <Lock size={12} aria-hidden="true" /> ส่งแล้ว · แก้ไขไม่ได้
        </Badge>
      </div>
      <dl className="divide-y rounded-md border bg-card">
        {feedbackKeys.map((key) => {
          const verdict = submission.ratings[key];
          const { label, icon: Icon, tone } = verdictOptions[verdict];
          const selected: readonly FeedbackReasonCode[] =
            key === "overall" ? [] : submission.reasons[key];
          return (
            <div
              key={key}
              className={cn(
                "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 px-3.5 py-2.5",
                key === "overall" && "bg-muted/30",
              )}
            >
              <dt className="text-sm font-medium">{feedbackDimensions[key]}</dt>
              <dd>
                <Badge variant="outline" data-tone={tone} className="shrink-0 gap-1">
                  <Icon size={13} aria-hidden="true" /> {label}
                </Badge>
              </dd>
              {key !== "overall" && verdict === "DISSATISFIED" && selected.length > 0 && (
                <dd className="col-span-2 flex flex-wrap gap-1.5 pt-2">
                  {reasonEntries(key)
                    .filter(([code]) => selected.includes(code))
                    .map(([code, reason]) => (
                      <span
                        key={code}
                        className="rounded-full border border-[var(--color-danger-border)]/70 bg-[var(--color-danger-bg)]/50 px-2.5 py-0.5 text-xs text-[var(--color-danger)]"
                      >
                        {reason}
                      </span>
                    ))}
                </dd>
              )}
            </div>
          );
        })}
      </dl>
      {submission.comment && (
        <div className="grid gap-1 rounded-md border bg-card p-3">
          <p className="text-xs font-medium text-muted-foreground">ความคิดเห็นเพิ่มเติมของคุณ</p>
          <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {submission.comment}
          </p>
        </div>
      )}
    </section>
  );
}

function FeedbackPanelLayout({
  summary,
  children,
}: {
  summary: FeedbackAggregate;
  children?: ReactNode;
}) {
  return (
    <section className="campus-panel grid min-w-0 gap-5 p-4 sm:p-5">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ClipboardCheck size={18} className="shrink-0 text-primary" aria-hidden="true" />{" "}
            ผลการประเมินการแก้ไข
          </h2>
          {summary.count > 0 && (
            <Badge variant="secondary" className="ml-auto">
              {summary.count} ผู้ประเมิน
            </Badge>
          )}
        </div>
        <FeedbackScores summary={summary} />
      </div>
      {children}
    </section>
  );
}

type LiveFeedbackTicket = Pick<
  PublicTicket,
  "id" | "ticketNumber" | "feedbackAggregate" | "viewerCanSubmitFeedback" | "viewerFeedback"
>;

export function LiveFeedbackPanel({
  ticket,
  canWriteReport,
}: {
  ticket: LiveFeedbackTicket;
  canWriteReport: boolean;
}) {
  return (
    <LiveFeedbackPanelBody
      key={`${ticket.id}:${ticket.viewerFeedback?.id ?? ""}:${ticket.viewerCanSubmitFeedback}`}
      ticket={ticket}
      canWriteReport={canWriteReport}
    />
  );
}

function LiveFeedbackPanelBody({
  ticket,
  canWriteReport,
}: {
  ticket: LiveFeedbackTicket;
  canWriteReport: boolean;
}) {
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof submitTicketFeedback>>>();
  const [conflict, setConflict] = useState(false);
  const load = useCallback(
    (signal: AbortSignal) => getPublicTicket(ticket.ticketNumber, signal),
    [ticket.ticketNumber],
  );
  const receipt = useApiResource(load, conflict && !ticket.viewerFeedback);
  const refreshed = receipt.result.status === "ready" ? receipt.result.value : undefined;
  const { summary, own } = resolveFeedback(ticket, saved, refreshed);
  const maySubmit = ticket.viewerCanSubmitFeedback && !own && !conflict;

  async function save(input: FeedbackInput) {
    try {
      setSaved(await submitTicketFeedback(ticket.id, input));
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 409 &&
        error.code === "FEEDBACK_ALREADY_SUBMITTED"
      ) {
        setConflict(true);
        return feedbackAlreadySubmittedMessage;
      }
      return "บันทึกผลการประเมินไม่ได้ กรุณาตรวจสอบข้อมูล แล้วลองอีกครั้ง";
    }
  }

  if (!summary) return null;
  return (
    <FeedbackPanelLayout summary={summary}>
      <FeedbackReceipt
        own={own}
        conflict={conflict}
        loading={receipt.result.status === "loading"}
        reload={receipt.reload}
      />
      {maySubmit && <FeedbackForm onSave={save} canWriteReport={canWriteReport} />}
    </FeedbackPanelLayout>
  );
}

function resolveFeedback(
  ticket: LiveFeedbackTicket,
  saved: Awaited<ReturnType<typeof submitTicketFeedback>> | undefined,
  refreshed: PublicTicket | undefined,
) {
  const summary = saved?.aggregate ?? refreshed?.feedbackAggregate ?? ticket.feedbackAggregate;
  const own = saved?.submission ?? ticket.viewerFeedback ?? refreshed?.viewerFeedback;
  return { summary, own };
}

function FeedbackReceipt({
  own,
  conflict,
  loading,
  reload,
}: {
  own: TicketFeedback | null | undefined;
  conflict: boolean;
  loading: boolean;
  reload: () => void;
}) {
  if (!own && !conflict) return null;
  return (
    <div className="grid gap-3 border-t pt-5">
      {conflict && <ErrorNotice message={feedbackAlreadySubmittedMessage} />}
      {own && <SubmittedFeedbackView submission={own} />}
      {conflict && !own && !loading && (
        <Button variant="outline" onClick={reload}>
          โหลดผลการประเมินอีกครั้ง
        </Button>
      )}
    </div>
  );
}
