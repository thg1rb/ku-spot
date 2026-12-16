"use client";

import { trimUnicodeWhitespace } from "@/lib/domain/text";
import { type FeedbackInput } from "@/lib/api/feedback";

import Link from "next/link";
import { useId, useState } from "react";
import { Check, Info, Lock } from "lucide-react";
import { toast } from "sonner";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { ErrorNotice } from "@/components/shared/Controls";
import {
  emptyFeedbackReasons,
  feedbackDimensions,
  feedbackKeys,
  normalizeFeedback,
  operationalFeedbackKeys,
  toggleFeedbackReason,
} from "@/lib/domain/analytics";
import type {
  FeedbackDimensionKey,
  FeedbackOperationalDimensionKey,
  FeedbackReasonCode,
  FeedbackReasons,
  FeedbackSubmission,
  FeedbackVerdict,
} from "@/types/domain";

import { FeedbackComment } from "./FeedbackComment";
import { reasonEntries, verdictOptions } from "./feedbackPresentation";

const verdicts: FeedbackVerdict[] = ["SATISFIED", "DISSATISFIED"];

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
                "inline-flex min-h-11 min-w-11 max-w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3 py-1.5 text-left text-xs leading-snug transition-colors sm:min-h-9 sm:min-w-0 sm:text-[13px]",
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

export function FeedbackForm({
  onSave,
  canWriteReport,
}: {
  canWriteReport: boolean;
  onSave: (input: FeedbackInput) => Promise<string | undefined>;
}) {
  const formId = useId();
  const {
    action,
    ratings,
    reasons,
    comment,
    setComment,
    error,
    confirming,
    setConfirming,
    input,
    answeredCount,
    charCount,
    commentHint,
    hasDissatisfaction,
    readiness,
    select,
    toggleReason,
    confirm,
  } = useFeedbackForm(onSave);
  const commentDescription = [formId + "-count", commentHint ? formId + "-comment-hint" : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <AlertDialog
      open={confirming}
      onOpenChange={(open) => setConfirming(open && Boolean(input) && !action.pending)}
    >
      <form
        className="grid min-w-0 gap-4 border-t pt-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (input && !action.pending) setConfirming(true);
        }}
      >
        <FeedbackFormHeading answeredCount={answeredCount} />

        <FeedbackRatings
          formId={formId}
          pending={action.pending}
          ratings={ratings}
          reasons={reasons}
          select={select}
          toggleReason={toggleReason}
        />
        {hasDissatisfaction && (
          <div className="flex items-start gap-2 rounded-md border bg-muted/40 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
            <Info size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p>
              เรื่องที่แก้ไขเสร็จแล้วไม่สามารถเปิดใหม่ได้
              {canWriteReport && (
                <>
                  {" "}
                  หากยังพบปัญหา คุณสามารถ{" "}
                  <Link href="/reports/new" className="font-medium text-primary underline">
                    แจ้งปัญหาใหม่
                  </Link>
                </>
              )}
            </p>
          </div>
        )}

        <FeedbackComment
          formId={formId}
          comment={comment}
          charCount={charCount}
          commentHint={commentHint}
          commentDescription={commentDescription}
          pending={action.pending}
          onChange={setComment}
        />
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
              type="button"
              className="min-h-11 justify-self-start"
              disabled={action.pending || !input}
            >
              <ActionLabel pending={action.pending}>บันทึกผลการประเมิน</ActionLabel>
            </Button>
          </AlertDialogTrigger>
        </div>
      </form>
      <FeedbackConfirmation confirm={confirm} disabled={action.pending || !input} />
    </AlertDialog>
  );
}

function FeedbackRatings({
  formId,
  pending,
  ratings,
  reasons,
  select,
  toggleReason,
}: {
  formId: string;
  pending: boolean;
  ratings: Partial<FeedbackSubmission["ratings"]>;
  reasons: FeedbackReasons;
  select: (key: FeedbackDimensionKey, value: FeedbackVerdict) => void;
  toggleReason: (key: FeedbackOperationalDimensionKey, code: FeedbackReasonCode) => void;
}) {
  return feedbackKeys.map((key, index) => (
    <fieldset
      key={key}
      disabled={pending}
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
        disabled={pending}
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
          toggle={(code) => toggleReason(key, code)}
        />
      )}
    </fieldset>
  ));
}

function FeedbackConfirmation({ confirm, disabled }: { confirm: () => void; disabled: boolean }) {
  return (
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>ยืนยันการส่งผลการประเมิน</AlertDialogTitle>
        <AlertDialogDescription>
          เมื่อยืนยันแล้วจะไม่สามารถแก้ไขความพึงพอใจ สาเหตุ หรือความคิดเห็นได้อีก คุณต้องการส่งผลการประเมินใช่หรือไม่?
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>กลับไปตรวจสอบ</AlertDialogCancel>
        <AlertDialogAction onClick={confirm} disabled={disabled}>
          ยืนยันส่งผลการประเมิน
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  );
}

function useFeedbackForm(onSave: (input: FeedbackInput) => Promise<string | undefined>) {
  const action = useActionFeedback();
  const [ratings, setRatings] = useState<Partial<FeedbackSubmission["ratings"]>>({});
  const [reasons, setReasons] = useState(emptyFeedbackReasons);
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const input = normalizeFeedback(ratings, reasons, comment);
  const answeredCount = feedbackKeys.filter((key) => ratings[key]).length;
  const charCount = Array.from(trimUnicodeWhitespace(comment)).length;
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

  function toggleReason(key: FeedbackOperationalDimensionKey, code: FeedbackReasonCode) {
    setReasons((current) => toggleFeedbackReason(current, key, code));
  }

  return {
    action,
    ratings,
    reasons,
    comment,
    setComment,
    error,
    confirming,
    setConfirming,
    input,
    answeredCount,
    charCount,
    commentHint,
    hasDissatisfaction,
    readiness,
    select,
    toggleReason,
    confirm,
  };
}

function FeedbackFormHeading({ answeredCount }: { answeredCount: number }) {
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">ประเมินผลการแก้ไข</h3>
        <p aria-live="polite" className="text-xs font-medium text-muted-foreground tabular-nums">
          ประเมินแล้ว {answeredCount}/4 ด้าน
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        กรุณาประเมินแต่ละด้านตามประสบการณ์จริง เมื่อบันทึกแล้วจะไม่สามารถแก้ไขได้
      </p>
    </div>
  );
}
