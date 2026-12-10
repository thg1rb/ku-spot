"use client";

import { SeverityFactorSelector } from "./SeverityFactorSelector";
import { SeverityAssessmentBreakdown } from "@/components/shared/SeverityAssessmentBreakdown";
import { completeSeverityFactors } from "@/lib/domain/severity";
import { Bot, Check, RefreshCw, X } from "lucide-react";
import { ErrorNotice } from "@/components/shared/Controls";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type ReviewerTicketDetail } from "@/lib/api/reviewer";
import type { Department } from "@/types/domain";

import { useReevaluationPanel } from "./useReevaluationPanel";
import { ReevaluationStatus } from "./ReevaluationStatus";

export type ReevaluationProps = {
  ticket: ReviewerTicketDetail;
  departments: Department[];
  disabled: boolean;
  reload: () => void;
};

export function TicketReevaluationPanel({
  ticket,
  departments,
  disabled,
  reload,
}: ReevaluationProps) {
  const panel = useReevaluationPanel({ ticket, departments, disabled, reload });
  const { run, headingId, busy, error, runReanalyze } = panel;
  if (!run || run.status === "PENDING" || run.status === "FAILED")
    return (
      <ReevaluationStatus
        {...{ run, headingId, busy, disabled, error, runReanalyze, reload }}
        submitDecision={panel.submitDecision}
      />
    );
  return <CompletedReevaluation {...{ ticket, run, panel, disabled }} />;
}

function CompletedReevaluation({
  ticket,
  run,
  panel,
  disabled,
}: {
  ticket: ReevaluationProps["ticket"];
  run: NonNullable<ReturnType<typeof useReevaluationPanel>["run"]>;
  panel: ReturnType<typeof useReevaluationPanel>;
  disabled: boolean;
}) {
  const {
    headingId,
    busy,
    runReanalyze,
    editing,
    setEditing,
    error,
    pendingConfirm,
    setPendingConfirm,
    submitDecision,
  } = panel;
  return (
    <section
      aria-labelledby={headingId}
      className="campus-panel grid min-w-0 gap-4 border-l-4 border-l-primary p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={headingId} className="flex items-center gap-2 text-sm font-semibold">
            <Bot size={16} className="shrink-0 text-primary" aria-hidden="true" />
            ข้อเสนอแนะอัปเดตเรื่องจาก AI
          </h2>
          <Badge variant="outline" data-tone="neutral" className="tabular-nums">
            รอบทบทวน #{run.ticketRevision}
          </Badge>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled || busy}
          onClick={() => void runReanalyze()}
        >
          <RefreshCw className={busy ? "animate-spin" : undefined} aria-hidden="true" />
          วิเคราะห์ใหม่
        </Button>
      </div>

      <ReevaluationComparison
        {...{ ticket, run }}
        currentDeptList={panel.currentDeptList}
        suggestedDeptList={panel.suggestedDeptList}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={disabled || busy}
          onClick={() => void submitDecision({ action: "apply" })}
        >
          <Check aria-hidden="true" />
          นำข้อเสนอแนะไปใช้
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={disabled || busy}
          onClick={() => setEditing((open) => !open)}
        >
          {editing ? "ซ่อนฟอร์มแก้ไข" : "แก้ไขก่อนบันทึก"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={disabled || busy}
          onClick={() => void submitDecision({ action: "dismiss" })}
        >
          <X aria-hidden="true" />
          คงข้อมูลเดิมไว้
        </Button>
      </div>

      {editing && <ReevaluationEditForm {...{ panel, disabled }} />}

      {error && <ErrorNotice message={error} />}

      <ReevaluationConfirmation {...{ pendingConfirm, setPendingConfirm, submitDecision }} />
    </section>
  );
}

function ReevaluationComparison({
  ticket,
  run,
  currentDeptList,
  suggestedDeptList,
}: {
  ticket: ReevaluationProps["ticket"];
  run: NonNullable<ReevaluationProps["ticket"]["pendingReevaluation"]>;
  currentDeptList: string;
  suggestedDeptList: string;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="grid min-w-0 content-start gap-2 rounded-lg border border-border bg-muted/35 p-3.5 text-sm wrap-anywhere">
        <h3 className="text-xs font-semibold text-muted-foreground">ข้อมูลปัจจุบัน</h3>
        <p className="font-semibold text-foreground">{ticket.title}</p>
        <p className="whitespace-pre-wrap text-muted-foreground">{ticket.summary}</p>
        <div className="flex flex-wrap items-center gap-2">
          <SeverityAssessmentBreakdown
            level={ticket.severity}
            details={ticket.severityAssessment}
          />
        </div>
        <p className="text-xs text-muted-foreground">หน่วยงาน: {currentDeptList}</p>
      </div>

      <div className="grid min-w-0 content-start gap-2 rounded-lg border border-[var(--color-brand-border)] bg-[var(--color-brand-soft)]/35 p-3.5 text-sm wrap-anywhere">
        <h3 className="text-xs font-semibold text-primary">ข้อเสนอแนะจาก AI</h3>
        <p className="font-semibold text-foreground">{run.suggestedTitle ?? ticket.title}</p>
        <p className="whitespace-pre-wrap text-foreground/90">
          {run.suggestedSummary ?? ticket.summary}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {run.suggestedSeverity && run.severityDetails && (
            <SeverityAssessmentBreakdown
              level={run.suggestedSeverity}
              details={run.severityDetails}
            />
          )}
        </div>
        <p className="text-xs text-muted-foreground">หน่วยงานที่แนะนำ: {suggestedDeptList}</p>
        {run.rationale && (
          <p className="border-t border-[var(--color-brand-border)]/70 pt-2 text-xs text-muted-foreground">
            เหตุผล: {run.rationale}
          </p>
        )}
      </div>
    </div>
  );
}

function ReevaluationEditForm({
  panel,
  disabled,
}: {
  panel: ReturnType<typeof useReevaluationPanel>;
  disabled: boolean;
}) {
  const {
    busy,
    title,
    setTitle,
    summary,
    setSummary,
    severityFactors,
    setSeverityFactors,
    run,
    selectedDepts,
    setSelectedDepts,
    deptOptions,
    submitDecision,
  } = panel;
  return (
    <div className="grid min-w-0 gap-3 rounded-lg border border-border bg-muted/25 p-3.5">
      <TextField
        label="ชื่อเรื่อง"
        required
        value={title}
        onChange={setTitle}
        disabled={disabled || busy}
      />
      <TextField
        label="สรุปปัญหา"
        required
        multiline
        value={summary}
        onChange={setSummary}
        disabled={disabled || busy}
      />
      <SeverityFactorSelector
        value={severityFactors}
        aiFactors={run?.severityDetails?.factors}
        disabled={disabled || busy}
        onChange={setSeverityFactors}
      />
      <MultiChoice
        legend="หน่วยงานที่รับผิดชอบสำหรับผลทบทวน"
        options={deptOptions}
        selected={selectedDepts}
        disabled={disabled || busy}
        onChange={setSelectedDepts}
      />
      <Button
        type="button"
        className="justify-self-start"
        disabled={disabled || busy || !completeSeverityFactors(severityFactors)}
        onClick={() => {
          if (!completeSeverityFactors(severityFactors)) return;
          void submitDecision({
            action: "apply",
            title,
            summary,
            severityFactors,
            departmentIds: selectedDepts,
          });
        }}
      >
        บันทึกข้อมูลที่ทบทวน
      </Button>
    </div>
  );
}

function ReevaluationConfirmation({
  pendingConfirm,
  setPendingConfirm,
  submitDecision,
}: Pick<
  ReturnType<typeof useReevaluationPanel>,
  "pendingConfirm" | "setPendingConfirm" | "submitDecision"
>) {
  return (
    <AlertDialog
      open={pendingConfirm !== null}
      onOpenChange={(open) => {
        if (!open) setPendingConfirm(null);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>บันทึกแล้วระบบจะปิดเรื่องทันที</AlertDialogTitle>
          <AlertDialogDescription>
            หน่วยงานที่เลือกหลังอัปเดตล้วนดำเนินการเสร็จแล้ว ระบบจะเปลี่ยนสถานะเรื่องเป็นแก้ไขเสร็จแล้วทันที
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              const payload = pendingConfirm;
              setPendingConfirm(null);
              if (payload) void submitDecision(payload, true);
            }}
          >
            ยืนยันบันทึกและปิดเรื่อง
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
