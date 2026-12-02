"use client";

import {
  upsertTicketFeedback,
  type FeedbackAggregate,
  type FeedbackInput,
} from "@/lib/api/feedback";
import type { PublicTicket } from "@/lib/api/publicTickets";

import { useId, useState } from "react";
import {
  BadgeCheck,
  Building2,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FilePlus2,
  MessageSquareWarning,
  RefreshCw,
  Star,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { ProgressMeter } from "@/components/shared/ProgressMeter";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { ErrorNotice } from "@/components/shared/Controls";
import { EvidenceGallery } from "@/features/reports";
import { aggregateFeedback, feedbackDimensions, feedbackKeys } from "@/lib/domain/analytics";
import { canSubmitOrEditFeedback } from "@/lib/domain/permissions";
import { asReportImage, type PublicActivity } from "@/lib/api/publicTickets";
import { formatThaiDateTime } from "@/lib/format";
import { usePrototype } from "@/lib/store/PrototypeStore";
import type {
  FeedbackSubmission,
  PublicActivityEvent,
  Ticket,
  TicketDepartmentAssignment,
} from "@/types/domain";

export function DepartmentProgress({ ticket }: { ticket: Ticket }) {
  const { state } = usePrototype();
  const departments = ticket.departments.map((item) => ({
    ...item,
    name:
      state?.departments.find((dept) => dept.id === item.departmentId)?.name ?? item.departmentId,
  }));
  return <DepartmentAssignmentProgress departments={departments} />;
}

export function DepartmentAssignmentProgress({
  departments,
}: {
  departments: (Pick<
    TicketDepartmentAssignment,
    "departmentId" | "isCompleted" | "completedAt" | "completionNote"
  > & { name: string })[];
}) {
  const total = departments.length;
  const count = departments.filter((item) => item.isCompleted).length;
  return (
    <section className="campus-panel grid gap-3 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Building2 size={18} className="shrink-0 text-primary" aria-hidden="true" /> หน่วยงานที่รับผิดชอบ
      </h2>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        เสร็จแล้ว{" "}
        <strong className="font-semibold tabular-nums text-primary">
          {count} / {total}
        </strong>{" "}
        หน่วยงาน
      </p>
      <ProgressMeter label="หน่วยงานที่ดำเนินการเสร็จแล้ว" value={count} max={total} />
      <ul className="grid gap-2">
        {departments.map((item) => {
          const Icon = item.isCompleted ? CheckCircle2 : Clock;
          return (
            <li
              key={item.departmentId}
              data-tone={item.isCompleted ? "success" : "warning"}
              className="flex items-start gap-3 rounded-md border p-3"
            >
              <Icon size={19} className="mt-1 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <strong className="text-sm">{item.name}</strong>
                <p className="text-xs">
                  {item.isCompleted
                    ? `เสร็จสิ้นแล้ว · ${formatThaiDateTime(item.completedAt)}`
                    : "รอดำเนินการให้เสร็จสิ้น"}
                </p>
                {item.completionNote && (
                  <p className="whitespace-pre-wrap text-sm">{item.completionNote}</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const eventStyles = {
  TICKET_CONFIRMED: { Icon: CheckCircle2, tone: "info" },
  REPORT_ATTACHED: { Icon: FilePlus2, tone: "indigo" },
  DEPARTMENT_ADDED: { Icon: Building2, tone: "violet" },
  DEPARTMENT_REMOVED: { Icon: Building2, tone: "neutral" },
  DEPARTMENT_ACTION: { Icon: ClipboardCheck, tone: "teal" },
  DEPARTMENT_COMPLETED: { Icon: CheckCheck, tone: "success" },
  AUTO_RESOLVED: { Icon: BadgeCheck, tone: "success" },
};

function activityStyle(event: Pick<PublicActivityEvent, "type" | "newStatus">) {
  if (event.type !== "STATUS_CHANGED") return eventStyles[event.type];
  if (event.newStatus === "WAITING_INFORMATION")
    return { Icon: MessageSquareWarning, tone: "waiting" };
  if (event.newStatus === "IN_PROGRESS") return { Icon: Wrench, tone: "warning" };
  return { Icon: RefreshCw, tone: "info" };
}

export function PublicActivityTimeline({ events }: { events: PublicActivity[] }) {
  const ordered = events.map((item) => ({
    ...item,
    evidenceImages: item.evidenceImages.map(asReportImage),
  }));
  return (
    <section className="campus-panel grid gap-4 p-4 sm:p-5">
      <h2 className="text-base font-semibold">ไทม์ไลน์การดำเนินงาน (สาธารณะ)</h2>
      <ol className="grid gap-3">
        {ordered.map((item) => {
          const { Icon, tone } = activityStyle(item);
          const actor =
            item.departmentName ??
            (item.actorRole === "SYSTEM"
              ? "ระบบ"
              : item.actorRole === "DEPARTMENT_STAFF"
                ? "เจ้าหน้าที่หน่วยงาน"
                : "ผู้ตรวจสอบ");
          const resolved = item.type === "AUTO_RESOLVED";
          const outcome = resolved || item.newStatus === "RESOLVED" ? "success" : undefined;
          return (
            <li
              key={item.id}
              className="campus-enter group relative grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] items-start gap-2 sm:grid-cols-[2.25rem_minmax(0,1fr)] sm:gap-3"
            >
              <span
                className="absolute left-[15px] top-8 h-full border-l-2 border-border sm:left-[17px] sm:top-9 group-last:hidden"
                aria-hidden="true"
              />
              <span
                data-tone={tone}
                className={cn(
                  "relative grid size-8 place-items-center rounded-full border sm:size-9",
                  resolved && "!bg-[var(--color-success)] !text-white",
                )}
              >
                <Icon size={16} aria-hidden="true" />
              </span>
              <div
                data-tone={outcome}
                className="grid min-w-0 gap-2 rounded-md border bg-background p-3 sm:p-3.5"
              >
                <p className="whitespace-pre-wrap text-sm font-medium [overflow-wrap:anywhere]">
                  {item.summary}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="secondary"
                    data-tone={tone}
                    className="h-auto max-w-full whitespace-normal"
                  >
                    {actor}
                  </Badge>
                  <time dateTime={item.createdAt} className="text-xs text-muted-foreground">
                    {formatThaiDateTime(item.createdAt)}
                  </time>
                </div>
                {item.evidenceImages.length > 0 && <EvidenceGallery images={item.evidenceImages} />}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function FeedbackForm({
  previous,
  onSave,
}: {
  previous?: FeedbackInput | null;
  onSave: (input: FeedbackInput) => Promise<string | undefined>;
}) {
  const formId = useId();
  const action = useActionFeedback();
  const [preview, setPreview] = useState<{
    key: keyof FeedbackSubmission["ratings"];
    score: number;
  } | null>(null);
  const [ratings, setRatings] = useState<Partial<FeedbackSubmission["ratings"]>>(
    previous?.ratings ?? {},
  );
  const [comment, setComment] = useState(previous?.comment ?? "");
  const [error, setError] = useState("");
  return (
    <form
      className="grid gap-4 border-t pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        void action.run(
          () =>
            onSave({
              ratings: ratings as FeedbackSubmission["ratings"],
              comment: comment.trim() || null,
            }),
          (result) => {
            setError(result ?? "");
            if (!result) toast.success("บันทึกคะแนนประเมินแล้ว");
          },
        );
      }}
    >
      <h3 className="font-semibold">{previous ? "แก้ไขคะแนนประเมิน" : "ประเมินผลการแก้ไข"}</h3>
      {feedbackKeys.map((key) => (
        <fieldset className="grid gap-2" key={key}>
          <legend className="text-sm font-medium">{feedbackDimensions[key]}</legend>
          <RadioGroup
            onPointerLeave={() => setPreview(null)}
            aria-label={feedbackDimensions[key]}
            className="flex flex-wrap gap-1"
            value={String(ratings[key] ?? "")}
            onValueChange={(value) => setRatings({ ...ratings, [key]: Number(value) })}
          >
            {([1, 2, 3, 4, 5] as const).map((score) => (
              <Label
                key={score}
                onPointerEnter={(event) => {
                  if (event.pointerType === "mouse") setPreview({ key, score });
                }}
                className={cn(
                  "relative grid size-11 place-items-center rounded-lg border border-input transition-colors hover:bg-amber-50",
                  ratings[key] === score && "bg-amber-100",
                )}
                htmlFor={`${formId}-${key}-${score}`}
              >
                <RadioGroupItem
                  id={`${formId}-${key}-${score}`}
                  value={String(score)}
                  className="absolute inset-0 size-full opacity-0"
                  aria-label={`${score} ดาว`}
                />
                <Star
                  key={ratings[key] === score ? "selected" : "unselected"}
                  size={19}
                  fill={
                    (preview?.key === key ? preview.score : (ratings[key] ?? 0)) >= score
                      ? "currentColor"
                      : "none"
                  }
                  className={cn(
                    "pointer-events-none text-[var(--color-warning)]",
                    ratings[key] === score && "campus-pop scale-110",
                  )}
                  aria-hidden="true"
                />
                <span className="sr-only">{score} ดาว</span>
              </Label>
            ))}
          </RadioGroup>
        </fieldset>
      ))}
      <Label htmlFor={formId + "-comment"}>ความคิดเห็นเพิ่มเติม (ถ้ามี)</Label>
      <Textarea
        id={formId + "-comment"}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
      />
      {error && <ErrorNotice message={error} />}
      <Button
        type="submit"
        className="justify-self-start"
        disabled={
          action.pending ||
          feedbackKeys.some((key) => !ratings[key]) ||
          Array.from(comment.trim()).length > 2000
        }
      >
        <ActionLabel pending={action.pending}>บันทึกคะแนนประเมิน</ActionLabel>
      </Button>
    </form>
  );
}

export function FeedbackScores({ summary }: { summary: FeedbackAggregate }) {
  return (
    <>
      <p aria-live="polite">
        <strong>{summary.average?.toFixed(1) ?? "—"} / 5.0</strong> จาก {summary.count} ผู้ประเมิน
      </p>
      {summary.count > 0 && (
        <dl className="grid gap-3">
          {feedbackKeys.map((key) => (
            <div key={key} className="grid gap-1">
              <dt className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
                {feedbackDimensions[key]}{" "}
                <span className="font-medium tabular-nums">
                  {summary.dimensions[key]?.toFixed(1)}
                </span>
              </dt>
              <dd className="w-full min-w-0">
                <ProgressMeter
                  max={5}
                  value={summary.dimensions[key] ?? 0}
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

export function FeedbackPanel({ ticket }: { ticket: Ticket }) {
  const { state, user, dispatch } = usePrototype();
  if (!state || ticket.status !== "RESOLVED") return null;
  const items = state.feedbacks.filter((item) => item.ticketId === ticket.id);
  const { count, average, dimensions } = aggregateFeedback(items);
  return (
    <section className="campus-panel grid gap-3 p-4 sm:p-6">
      <h2>ผลการประเมินการแก้ไข</h2>
      <FeedbackScores
        summary={{
          count,
          average,
          dimensions: Object.fromEntries(
            dimensions.map(({ key, average }) => [key, average]),
          ) as FeedbackAggregate["dimensions"],
        }}
      />
      {canSubmitOrEditFeedback(user, ticket, state.reports).allowed && (
        <FeedbackForm
          key={user?.id}
          previous={items.find((item) => item.reporterId === user?.id)}
          onSave={async ({ ratings, comment }) => {
            const result = await dispatch({
              type: "feedback",
              id: ticket.id,
              ratings,
              comment: comment ?? "",
            });
            return result.ok ? undefined : result.message;
          }}
        />
      )}
    </section>
  );
}

export function LiveFeedbackPanel({
  ticket,
}: {
  ticket: Pick<
    PublicTicket,
    "id" | "feedbackAggregate" | "viewerCanSubmitFeedback" | "viewerFeedback"
  >;
}) {
  return (
    <LiveFeedbackPanelBody
      key={`${ticket.id}:${ticket.viewerFeedback?.id ?? ""}:${ticket.viewerCanSubmitFeedback}`}
      ticket={ticket}
    />
  );
}

function LiveFeedbackPanelBody({
  ticket,
}: {
  ticket: Pick<
    PublicTicket,
    "id" | "feedbackAggregate" | "viewerCanSubmitFeedback" | "viewerFeedback"
  >;
}) {
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof upsertTicketFeedback>>>();
  const summary = saved?.aggregate ?? ticket.feedbackAggregate;
  if (!summary) return null;
  return (
    <section className="campus-panel grid gap-3 p-4 sm:p-6">
      <h2>ผลการประเมินการแก้ไข</h2>
      <FeedbackScores summary={summary} />
      {ticket.viewerCanSubmitFeedback && (
        <FeedbackForm
          key={ticket.id}
          previous={saved?.submission ?? ticket.viewerFeedback}
          onSave={async (input) => {
            try {
              setSaved(await upsertTicketFeedback(ticket.id, input));
            } catch {
              return "บันทึกคะแนนประเมินไม่ได้ กรุณาตรวจสอบข้อมูล แล้วลองอีกครั้ง";
            }
          }}
        />
      )}
    </section>
  );
}
