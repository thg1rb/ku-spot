"use client";

import { SeverityFactorSelector, useActiveSeverityPolicy } from "./SeverityFactorSelector";
import { SeverityBadge } from "@/components/shared/Badges";
import { SeverityAssessmentBreakdown } from "@/components/shared/SeverityAssessmentBreakdown";
import {
  completeSeverityFactors,
  computeSeverity,
  sameSeverityFactors,
  type SeverityPolicy,
} from "@/lib/domain/severity";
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
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            รอบทบทวน #{run.ticketRevision}
          </span>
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
        departmentsChanged={panel.departmentsChanged}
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

type ReevaluationRowData = {
  label: string;
  changed: boolean;
  current: React.ReactNode;
  suggested: React.ReactNode;
};

function buildReevaluationRows(
  ticket: ReevaluationProps["ticket"],
  run: NonNullable<ReevaluationProps["ticket"]["pendingReevaluation"]>,
  currentDeptList: string,
  suggestedDeptList: string,
  departmentsChanged: boolean,
  policy: SeverityPolicy,
): ReevaluationRowData[] {
  const nextTitle = run.suggestedTitle ?? ticket.title;
  const nextSummary = run.suggestedSummary ?? ticket.summary;
  const currentSeverity = ticket.severityAssessment;
  const suggestedSeverity = run.severityDetails;
  const nextSeverity =
    run.suggestedSeverity ??
    (suggestedSeverity
      ? computeSeverity(suggestedSeverity.factors, policy).level
      : ticket.severity);
  const severityDetailsChanged =
    suggestedSeverity !== null &&
    (!sameSeverityFactors(currentSeverity.factors, suggestedSeverity.factors) ||
      currentSeverity.riskScore !== suggestedSeverity.riskScore ||
      currentSeverity.safetyOverrideTriggered !== suggestedSeverity.safetyOverrideTriggered);
  return [
    {
      label: "ชื่อเรื่อง",
      changed: nextTitle.trim() !== ticket.title.trim(),
      current: <span className="text-foreground">{ticket.title}</span>,
      suggested: <span className="text-foreground">{nextTitle}</span>,
    },
    {
      label: "สรุปปัญหา",
      changed: nextSummary.trim() !== ticket.summary.trim(),
      current: <p className="whitespace-pre-wrap text-muted-foreground">{ticket.summary}</p>,
      suggested: <p className="whitespace-pre-wrap text-foreground">{nextSummary}</p>,
    },
    {
      label: "ความรุนแรง",
      changed: nextSeverity !== ticket.severity || severityDetailsChanged,
      current: <SeverityAssessmentBreakdown level={ticket.severity} details={currentSeverity} />,
      suggested: suggestedSeverity ? (
        <SeverityAssessmentBreakdown level={nextSeverity} details={suggestedSeverity} />
      ) : (
        <SeverityBadge level={nextSeverity} />
      ),
    },
    {
      label: "หน่วยงาน",
      changed: departmentsChanged,
      current: <span className="text-muted-foreground">{currentDeptList}</span>,
      suggested: <span className="font-medium text-foreground">{suggestedDeptList}</span>,
    },
  ];
}

function ReevaluationComparison({
  ticket,
  run,
  currentDeptList,
  suggestedDeptList,
  departmentsChanged,
}: {
  ticket: ReevaluationProps["ticket"];
  run: NonNullable<ReevaluationProps["ticket"]["pendingReevaluation"]>;
  currentDeptList: string;
  suggestedDeptList: string;
  departmentsChanged: boolean;
}) {
  const policy = useActiveSeverityPolicy();
  const rows = buildReevaluationRows(
    ticket,
    run,
    currentDeptList,
    suggestedDeptList,
    departmentsChanged,
    policy,
  );

  return (
    <div className="grid min-w-0 gap-3">
      {run.rationale && (
        <p className="rounded-md border border-border/80 bg-muted/35 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
          <span className="font-semibold text-foreground">เหตุผลจาก AI: </span>
          {run.rationale}
        </p>
      )}

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div
          aria-hidden="true"
          className="hidden grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,1fr)] gap-3 border-b border-border bg-muted/35 px-3.5 py-2 text-xs font-semibold text-muted-foreground sm:grid"
        >
          <span>หัวข้อ</span>
          <span>ข้อมูลปัจจุบัน</span>
          <span className="text-primary">ข้อเสนอแนะจาก AI</span>
        </div>
        <dl className="divide-y divide-border text-sm">
          {rows.map((row) => (
            <div
              key={row.label}
              className="grid min-w-0 gap-2 px-3.5 py-3 wrap-anywhere sm:grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,1fr)] sm:items-start sm:gap-3"
            >
              <dt className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                <span>{row.label}</span>
                {row.changed && (
                  <span className="rounded-sm bg-(--color-brand-soft) px-1.5 py-0.5 text-[11px] font-semibold text-primary">
                    เปลี่ยน
                  </span>
                )}
              </dt>
              <dd className="min-w-0">
                <span className="mb-1 block text-[11px] font-medium text-muted-foreground sm:sr-only">
                  ข้อมูลปัจจุบัน
                </span>
                {row.current}
              </dd>
              <dd
                className={
                  row.changed
                    ? "min-w-0 rounded-md border border-(--color-brand-border) bg-(--color-brand-soft)/35 px-2.5 py-1.5"
                    : "min-w-0 text-muted-foreground"
                }
              >
                <span className="mb-1 block text-[11px] font-medium text-primary sm:sr-only">
                  ข้อเสนอแนะจาก AI
                </span>
                {row.changed ? (
                  row.suggested
                ) : (
                  <span className="text-xs text-muted-foreground">คงเดิม</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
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
