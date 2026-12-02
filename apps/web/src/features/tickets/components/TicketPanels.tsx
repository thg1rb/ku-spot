"use client";

import {
  submitTicketFeedback,
  type FeedbackAggregate,
  type FeedbackInput,
  type TicketFeedback,
} from "@/lib/api/feedback";
import { getPublicTicket, type PublicTicket } from "@/lib/api/publicTickets";

import Link from "next/link";
import { useCallback, useId, useState, type ReactNode } from "react";
import {
  BadgeCheck,
  Building2,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FilePlus2,
  Info,
  Lock,
  MessageSquareWarning,
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { ApiError } from "@/lib/api/client";
import { useApiResource } from "@/lib/api/useApiResource";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { ProgressMeter } from "@/components/shared/ProgressMeter";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { ErrorNotice } from "@/components/shared/Controls";
import { EvidenceGallery } from "@/features/reports";
import {
  emptyFeedbackReasons,
  feedbackDimensions,
  feedbackKeys,
  feedbackReasonCatalog,
  feedbackSummary,
  formatSatisfactionRate,
  normalizeFeedback,
  operationalFeedbackKeys,
  toggleFeedbackReason,
} from "@/lib/domain/analytics";
import { canSubmitFeedback, feedbackAlreadySubmittedMessage } from "@/lib/domain/permissions";
import { asReportImage, type PublicActivity } from "@/lib/api/publicTickets";
import { formatThaiDateTime } from "@/lib/format";
import { usePrototype } from "@/lib/store/PrototypeStore";
import type {
  FeedbackDimensionKey,
  FeedbackOperationalDimensionKey,
  FeedbackReasonCode,
  FeedbackReasons,
  FeedbackSubmission,
  FeedbackVerdict,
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

const verdictOptions = {
  SATISFIED: { label: "พอใจ", icon: ThumbsUp, tone: "success" },
  DISSATISFIED: { label: "ไม่พอใจ", icon: ThumbsDown, tone: "danger" },
} as const;
const verdicts: FeedbackVerdict[] = ["SATISFIED", "DISSATISFIED"];

function reasonEntries(key: FeedbackOperationalDimensionKey) {
  return Object.entries(feedbackReasonCatalog[key]) as [FeedbackReasonCode, string][];
}

function ReasonChips({
  dimension,
  selected,
  toggle,
}: {
  dimension: FeedbackOperationalDimensionKey;
  selected: FeedbackReasons[FeedbackOperationalDimensionKey];
  toggle: (code: FeedbackReasonCode) => void;
}) {
  const selectedCodes: readonly FeedbackReasonCode[] = selected;
  return (
    <div
      className="grid gap-2.5 rounded-md border border-[var(--color-danger-border)]/70 bg-[var(--color-danger-bg)]/35 p-3"
      role="group"
      aria-label={`สาเหตุ ${feedbackDimensions[dimension]}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <p className="text-xs font-medium">ระบุสาเหตุที่ไม่พอใจ</p>
        <p
          aria-live="polite"
          className={cn(
            "text-xs font-medium tabular-nums",
            selected.length ? "text-muted-foreground" : "text-[var(--color-danger)]",
          )}
        >
          {selected.length ? `เลือกแล้ว ${selected.length} ข้อ` : "เลือกอย่างน้อย 1 สาเหตุ"}
        </p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {reasonEntries(dimension).map(([code, label]) => {
          const pressed = selectedCodes.includes(code);
          return (
            <button
              key={code}
              type="button"
              aria-pressed={pressed}
              className={cn(
                "inline-flex min-h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-left text-xs leading-snug transition-colors sm:text-[13px]",
                pressed
                  ? "border-[var(--color-danger)] bg-[var(--color-danger-bg)] font-medium text-[var(--color-danger)]"
                  : "border-border bg-card text-foreground hover:border-foreground/40 hover:bg-muted/50",
              )}
              onClick={() => toggle(code)}
            >
              {pressed && <Check size={14} className="shrink-0" aria-hidden="true" />}
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function FeedbackForm({
  onSave,
}: {
  onSave: (input: FeedbackInput) => Promise<string | undefined>;
}) {
  const formId = useId();
  const action = useActionFeedback();
  const [ratings, setRatings] = useState<Partial<FeedbackSubmission["ratings"]>>({});
  const [reasons, setReasons] = useState(emptyFeedbackReasons);
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const input = normalizeFeedback(ratings, reasons, comment);
  const answeredCount = feedbackKeys.filter((key) => ratings[key]).length;
  const charCount = Array.from(comment.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "")).length;
  const commentHint =
    operationalFeedbackKeys.some((key) => reasons[key].includes("OTHER")) ||
    (ratings.overall === "DISSATISFIED" &&
      operationalFeedbackKeys.every((key) => ratings[key] === "SATISFIED"));
  const hasDissatisfaction = feedbackKeys.some((key) => ratings[key] === "DISSATISFIED");
  let readiness = "";
  if (answeredCount < feedbackKeys.length) {
    readiness = "กรุณาประเมินให้ครบทั้ง 4 ด้าน";
  } else if (
    operationalFeedbackKeys.some((key) => ratings[key] === "DISSATISFIED" && !reasons[key].length)
  ) {
    readiness = "กรุณาเลือกอย่างน้อย 1 สาเหตุในแต่ละด้านที่ไม่พอใจ";
  } else if (charCount > 2000) {
    readiness = "ความคิดเห็นต้องไม่เกิน 2,000 ตัวอักษร";
  } else if (!input) {
    readiness = "ความคิดเห็นมีอักขระที่ไม่สามารถบันทึกได้";
  }

  function select(key: FeedbackDimensionKey, value: FeedbackVerdict) {
    setRatings((current) => ({ ...current, [key]: value }));
    if (key !== "overall" && value === "SATISFIED") {
      setReasons((current) => ({ ...current, [key]: [] }));
    }
  }

  function confirm() {
    if (!input || action.pending) return;
    setError("");
    void action.run(
      () => onSave(input),
      (failure) => {
        if (failure) setError(failure);
        else toast.success("บันทึกผลการประเมินแล้ว");
      },
    );
  }

  return (
    <AlertDialog open={confirming} onOpenChange={setConfirming}>
      <form
        className="grid min-w-0 gap-4 border-t pt-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (input && !action.pending) setConfirming(true);
        }}
      >
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">ประเมินผลการแก้ไข</h3>
            <p
              aria-live="polite"
              className="text-xs font-medium text-muted-foreground tabular-nums"
            >
              ประเมินแล้ว {answeredCount}/4 ด้าน
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            กรุณาประเมินแต่ละด้านตามประสบการณ์จริง เมื่อบันทึกแล้วจะไม่สามารถแก้ไขได้
          </p>
        </div>
        {feedbackKeys.map((key, index) => (
          <fieldset
            key={key}
            disabled={action.pending}
            className={cn(
              "grid min-w-0 gap-3 rounded-lg border p-3.5",
              key === "overall" ? "bg-muted/35" : "bg-background",
            )}
          >
            <legend className="float-left flex w-full items-center gap-2 text-sm font-medium text-foreground">
              <span
                aria-hidden="true"
                className="inline-grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground tabular-nums"
              >
                {index + 1}
              </span>
              {feedbackDimensions[key]}
            </legend>
            <RadioGroup
              aria-label={feedbackDimensions[key]}
              className="grid grid-cols-2 gap-2"
              value={ratings[key] ?? ""}
              onValueChange={(value) => select(key, value as FeedbackVerdict)}
              disabled={action.pending}
            >
              {verdicts.map((value) => {
                const { icon: Icon, label, tone } = verdictOptions[value];
                const chosen = ratings[key] === value;
                const id = `${formId}-${key}-${value}`;
                return (
                  <Label
                    key={value}
                    htmlFor={id}
                    data-tone={chosen ? tone : undefined}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors",
                      !chosen && "border-border bg-card text-foreground hover:bg-muted/60",
                      chosen &&
                        value === "SATISFIED" &&
                        "border-[var(--color-success-border)] bg-[var(--color-success-bg)] font-semibold text-[var(--color-success)]",
                      chosen &&
                        value === "DISSATISFIED" &&
                        "border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] font-semibold text-[var(--color-danger)]",
                    )}
                  >
                    <RadioGroupItem id={id} value={value} aria-label={label} className="sr-only" />
                    <Icon size={16} className="shrink-0" aria-hidden="true" />
                    {label}
                  </Label>
                );
              })}
            </RadioGroup>
            {key !== "overall" && ratings[key] === "DISSATISFIED" && (
              <ReasonChips
                dimension={key}
                selected={reasons[key]}
                toggle={(code) => setReasons((current) => toggleFeedbackReason(current, key, code))}
              />
            )}
          </fieldset>
        ))}
        {hasDissatisfaction && (
          <div className="flex items-start gap-2 rounded-md border bg-muted/40 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
            <Info size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p>
              เรื่องที่แก้ไขเสร็จแล้วไม่สามารถเปิดใหม่ได้ หากยังพบปัญหา คุณสามารถ{" "}
              <Link href="/reports/new" className="font-medium text-primary underline">
                แจ้งปัญหาใหม่
              </Link>
            </p>
          </div>
        )}
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor={formId + "-comment"}>ความคิดเห็นเพิ่มเติม (ถ้ามี)</Label>
            <span
              id={formId + "-count"}
              className={cn(
                "text-xs text-muted-foreground tabular-nums",
                charCount > 2000 && "text-destructive",
              )}
            >
              {charCount.toLocaleString("en-US")}/2,000
            </span>
          </div>
          <Textarea
            id={formId + "-comment"}
            value={comment}
            disabled={action.pending}
            placeholder="แบ่งปันรายละเอียดเพิ่มเติมเพื่อช่วยให้หน่วยงานปรับปรุงการดำเนินงาน..."
            aria-invalid={charCount > 2000 || comment.includes("\0")}
            aria-describedby={`${formId}-count${commentHint ? ` ${formId}-comment-hint` : ""}`}
            onChange={(event) => setComment(event.target.value)}
          />
          {commentHint && (
            <p id={formId + "-comment-hint"} className="text-xs font-medium text-muted-foreground">
              หากสะดวก ช่วยเล่าสั้น ๆ ว่ามีอะไรที่ควรปรับปรุง
            </p>
          )}
        </div>
        <div className="grid gap-2">
          <p role="status" className="text-xs font-medium text-muted-foreground">
            {readiness}
          </p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock size={13} aria-hidden="true" /> เมื่อบันทึกแล้วจะไม่สามารถแก้ไขผลการประเมินได้
          </p>
          {error && <ErrorNotice message={error} />}
          <AlertDialogTrigger asChild>
            <Button
              type="submit"
              className="min-h-11 justify-self-start"
              disabled={action.pending || !input}
            >
              <ActionLabel pending={action.pending}>บันทึกผลการประเมิน</ActionLabel>
            </Button>
          </AlertDialogTrigger>
        </div>
      </form>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>ยืนยันการส่งผลการประเมิน</AlertDialogTitle>
          <AlertDialogDescription>
            เมื่อยืนยันแล้วจะไม่สามารถแก้ไขความพึงพอใจ สาเหตุ หรือความคิดเห็นได้อีก คุณต้องการส่งผลการประเมินใช่หรือไม่?
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>กลับไปตรวจสอบ</AlertDialogCancel>
          <AlertDialogAction onClick={confirm} disabled={action.pending || !input}>
            ยืนยันส่งผลการประเมิน
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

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

export function FeedbackPanel({ ticket }: { ticket: Ticket }) {
  const { state, user, dispatch } = usePrototype();
  const [conflictKey, setConflictKey] = useState("");
  if (!state || ticket.status !== "RESOLVED") return null;
  const key = `${ticket.id}:${user?.id ?? ""}`;
  const items = state.feedbacks.filter((item) => item.ticketId === ticket.id);
  const eligible = canSubmitFeedback(user, ticket, state.reports).allowed;
  const own = eligible ? items.find((item) => item.reporterId === user?.id) : undefined;
  const conflict = conflictKey === key && eligible;
  return (
    <FeedbackPanelLayout summary={feedbackSummary(items)}>
      {(own || conflict) && (
        <div className="grid gap-3 border-t pt-5">
          {conflict && <ErrorNotice message={feedbackAlreadySubmittedMessage} />}
          {own && <SubmittedFeedbackView submission={own} />}
        </div>
      )}
      {eligible && !own && !conflict && (
        <FeedbackForm
          key={key}
          onSave={async (input) => {
            const result = await dispatch({ type: "feedback", id: ticket.id, ...input });
            if (!result.ok && result.errorCode === "FEEDBACK_ALREADY_SUBMITTED")
              setConflictKey(key);
            return result.ok ? undefined : result.message;
          }}
        />
      )}
    </FeedbackPanelLayout>
  );
}

type LiveFeedbackTicket = Pick<
  PublicTicket,
  "id" | "ticketNumber" | "feedbackAggregate" | "viewerCanSubmitFeedback" | "viewerFeedback"
>;

export function LiveFeedbackPanel({ ticket }: { ticket: LiveFeedbackTicket }) {
  return (
    <LiveFeedbackPanelBody
      key={`${ticket.id}:${ticket.viewerFeedback?.id ?? ""}:${ticket.viewerCanSubmitFeedback}`}
      ticket={ticket}
    />
  );
}

function LiveFeedbackPanelBody({ ticket }: { ticket: LiveFeedbackTicket }) {
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof submitTicketFeedback>>>();
  const [conflict, setConflict] = useState(false);
  const load = useCallback(
    (signal: AbortSignal) => getPublicTicket(ticket.ticketNumber, signal),
    [ticket.ticketNumber],
  );
  const receipt = useApiResource(load, conflict && !ticket.viewerFeedback);
  const refreshed = receipt.result.status === "ready" ? receipt.result.value : undefined;
  const summary = saved?.aggregate ?? refreshed?.feedbackAggregate ?? ticket.feedbackAggregate;
  const own = saved?.submission ?? ticket.viewerFeedback ?? refreshed?.viewerFeedback;
  if (!summary) return null;
  return (
    <FeedbackPanelLayout summary={summary}>
      {(own || conflict) && (
        <div className="grid gap-3 border-t pt-5">
          {conflict && <ErrorNotice message={feedbackAlreadySubmittedMessage} />}
          {own && <SubmittedFeedbackView submission={own} />}
          {conflict && !own && receipt.result.status !== "loading" && (
            <Button variant="outline" onClick={receipt.reload}>
              โหลดผลการประเมินอีกครั้ง
            </Button>
          )}
        </div>
      )}
      {ticket.viewerCanSubmitFeedback && !own && !conflict && (
        <FeedbackForm
          onSave={async (input) => {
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
          }}
        />
      )}
    </FeedbackPanelLayout>
  );
}
