"use client";

import { useId, useRef, useState } from "react";
import { AlertCircle, Check, Clock, RefreshCw, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { SeverityBadge, severityLabels } from "@/components/shared/Badges";
import { Choice, ErrorNotice, labelOptions, namedOptions } from "@/components/shared/Controls";
import { MultiChoice, TextField } from "@/components/shared/FormControls";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import {
  applyTicketReevaluation,
  triggerTicketReevaluation,
  type ApplyTicketReevaluationInput,
  type ReviewerTicketDetail,
} from "@/lib/api/reviewer";
import type { Department, Severity } from "@/types/domain";
import { exceedsLength, reviewerErrorIs, reviewerErrorMessage } from "../liveReviewer";

export function TicketReevaluationPanel({
  ticket,
  departments,
  disabled,
  reload,
}: {
  ticket: ReviewerTicketDetail;
  departments: Department[];
  disabled: boolean;
  reload: () => void;
}) {
  const headingId = useId();
  const run = ticket.pendingReevaluation;
  const currentDeptIds = ticket.departments.map((item) => item.departmentId);
  const recommendedDeptIds = run?.recommendedDepartmentIds ?? [];
  const initialSuggestedDepts = recommendedDeptIds.length ? recommendedDeptIds : currentDeptIds;

  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(run?.suggestedTitle ?? ticket.title);
  const [summary, setSummary] = useState(run?.suggestedSummary ?? ticket.summary);
  const [severity, setSeverity] = useState<Severity>(run?.suggestedSeverity ?? ticket.severity);
  const [selectedDepts, setSelectedDepts] = useState<string[]>(initialSuggestedDepts);
  const [pendingConfirm, setPendingConfirm] = useState<ApplyTicketReevaluationInput | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);

  const deptName = (id: string) =>
    departments.find((item) => item.id === id)?.name ??
    ticket.departments.find((item) => item.departmentId === id)?.name ??
    id;

  const availableDepts = departments.filter(
    (item) => item.isActive || selectedDepts.includes(item.id),
  );
  const deptOptions = namedOptions([
    ...availableDepts,
    ...ticket.departments
      .filter(({ departmentId }) => !availableDepts.some(({ id }) => id === departmentId))
      .map(({ departmentId, name }) => ({ id: departmentId, name: name ?? departmentId })),
  ]);

  function willAutoResolve(targetDepts: string[]) {
    return (
      targetDepts.length > 0 &&
      targetDepts.every((id) =>
        ticket.departments.some((item) => item.departmentId === id && item.isCompleted),
      )
    );
  }

  async function runReanalyze() {
    if (disabled || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      await triggerTicketReevaluation(ticket.id);
      toast.success("ส่งคำขอให้ AI วิเคราะห์เรื่องใหม่แล้ว");
      reload();
    } catch (cause) {
      if (reviewerErrorIs(cause, "TICKET_IS_FINAL")) reload();
      setError(reviewerErrorMessage(cause));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function submitDecision(input: ApplyTicketReevaluationInput, confirmed = false) {
    if (!run || disabled || writing.current) return;
    setError("");
    if (input.action === "apply") {
      const nextTitle = (input.title ?? run.suggestedTitle ?? ticket.title).trim();
      const nextSummary = (input.summary ?? run.suggestedSummary ?? ticket.summary).trim();
      const nextDepts = input.departmentIds ?? initialSuggestedDepts;
      if (!nextTitle || !nextSummary) {
        setError("กรุณากรอกชื่อเรื่องและสรุปปัญหา");
        return;
      }
      if (exceedsLength(nextTitle, 200) || exceedsLength(nextSummary, 5000)) {
        setError("ชื่อเรื่องต้องไม่เกิน 200 ตัวอักษร และสรุปปัญหาต้องไม่เกิน 5,000 ตัวอักษร");
        return;
      }
      if (!nextDepts.length) {
        setError("กรุณาเลือกหน่วยงานอย่างน้อย 1 แห่ง");
        return;
      }
      if (!confirmed && willAutoResolve(nextDepts)) {
        setPendingConfirm(input);
        return;
      }
    }

    writing.current = true;
    setBusy(true);
    try {
      const result = await applyTicketReevaluation(ticket.id, run.id, input);
      if (input.action === "dismiss") {
        toast.success("คงข้อมูลเรื่องเดิมไว้แล้ว");
      } else {
        toast.success(
          result.status === "RESOLVED"
            ? "อัปเดตข้อมูลเรื่องแล้ว และระบบปิดเรื่องเป็นแก้ไขเสร็จแล้ว"
            : "อัปเดตข้อมูลเรื่องตามข้อเสนอแนะแล้ว",
        );
      }
      reload();
    } catch (cause) {
      if (
        reviewerErrorIs(cause, "STALE_REEVALUATION") ||
        reviewerErrorIs(cause, "TICKET_IS_FINAL")
      ) {
        toast.error(reviewerErrorMessage(cause));
        reload();
      }
      setError(reviewerErrorMessage(cause));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  if (!run) {
    if (disabled) return null;
    return (
      <section
        aria-labelledby={headingId}
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/25 px-4 py-3"
      >
        <div className="grid gap-0.5">
          <h2 id={headingId} className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles size={15} className="shrink-0 text-primary" aria-hidden="true" />
            วิเคราะห์และสรุปเรื่องด้วย AI
          </h2>
          <p className="text-xs text-muted-foreground">
            ระบบจะวิเคราะห์ใหม่อัตโนมัติเมื่อมีการเพิ่มหรือแก้ไขรายงาน และสามารถสั่งวิเคราะห์ใหม่ได้ทันที
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void runReanalyze()}
        >
          <RefreshCw className={busy ? "animate-spin" : undefined} aria-hidden="true" />
          {busy ? "กำลังส่งวิเคราะห์…" : "ให้ AI วิเคราะห์เรื่องใหม่"}
        </Button>
        {error && (
          <div className="w-full">
            <ErrorNotice message={error} />
          </div>
        )}
      </section>
    );
  }

  if (run.status === "PENDING") {
    return (
      <Alert data-tone="info">
        <Clock aria-hidden="true" />
        <AlertTitle>AI กำลังประเมินข้อมูลเรื่องใหม่</AlertTitle>
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>
            กำลังสังเคราะห์ชื่อเรื่อง สรุปปัญหา ความรุนแรง และหน่วยงานจากรายงานล่าสุด (รุ่นที่ {run.ticketRevision})
          </span>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={reload}>
            <RefreshCw aria-hidden="true" />
            รีเฟรชผล AI
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (run.status === "FAILED") {
    return (
      <Alert data-tone="warning">
        <AlertCircle aria-hidden="true" />
        <AlertTitle>AI ประเมินข้อมูลเรื่องใหม่ไม่สำเร็จ</AlertTitle>
        <AlertDescription className="grid gap-2.5">
          <p>{run.errorMessage ?? "บริการ AI ขัดข้องชั่วคราว — ข้อมูลเรื่องปัจจุบันยังคงเดิม"}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || busy}
              onClick={() => void runReanalyze()}
            >
              <RefreshCw className={busy ? "animate-spin" : undefined} aria-hidden="true" />
              วิเคราะห์ใหม่
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled || busy}
              onClick={() => void submitDecision({ action: "dismiss" })}
            >
              <X aria-hidden="true" />
              ปิดแจ้งเตือน
            </Button>
          </div>
          {error && <ErrorNotice message={error} />}
        </AlertDescription>
      </Alert>
    );
  }

  const suggestedDeptList = initialSuggestedDepts.map(deptName).join(" · ");
  const currentDeptList = currentDeptIds.map(deptName).join(" · ");

  return (
    <section
      aria-labelledby={headingId}
      className="campus-panel grid min-w-0 gap-3.5 border-(--color-indigo-border) p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={headingId} className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles size={16} className="shrink-0 text-primary" aria-hidden="true" />
            ข้อเสนอแนะอัปเดตเรื่องจาก AI
          </h2>
          <Badge variant="outline" data-tone="indigo" className="tabular-nums">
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

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid min-w-0 content-start gap-2 rounded-xl border border-border bg-muted/25 p-3.5 text-sm wrap-anywhere">
          <h3 className="text-xs font-semibold text-muted-foreground">ข้อมูลปัจจุบัน</h3>
          <p className="font-semibold text-foreground">{ticket.title}</p>
          <p className="whitespace-pre-wrap text-muted-foreground">{ticket.summary}</p>
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge level={ticket.severity} />
          </div>
          <p className="text-xs text-muted-foreground">หน่วยงาน: {currentDeptList}</p>
        </div>

        <div
          data-tone="indigo"
          className="grid min-w-0 content-start gap-2 rounded-xl border border-(--color-indigo-border) p-3.5 text-sm wrap-anywhere"
        >
          <h3 className="text-xs font-semibold text-muted-foreground">ข้อเสนอแนะจาก AI</h3>
          <p className="font-semibold text-foreground">{run.suggestedTitle ?? ticket.title}</p>
          <p className="whitespace-pre-wrap text-foreground/90">
            {run.suggestedSummary ?? ticket.summary}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {run.suggestedSeverity && <SeverityBadge level={run.suggestedSeverity} />}
          </div>
          <p className="text-xs text-muted-foreground">หน่วยงานที่แนะนำ: {suggestedDeptList}</p>
          {run.rationale && (
            <p className="border-t border-(--color-indigo-border)/60 pt-2 text-xs text-muted-foreground">
              เหตุผล: {run.rationale}
            </p>
          )}
        </div>
      </div>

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

      {editing && (
        <div className="grid min-w-0 gap-3 rounded-xl border border-border bg-muted/20 p-3.5">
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
          <Choice
            label="ระดับความรุนแรง"
            value={severity}
            options={labelOptions(severityLabels)}
            disabled={disabled || busy}
            onChange={(value) => setSeverity(value as Severity)}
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
            disabled={disabled || busy}
            onClick={() =>
              void submitDecision({
                action: "apply",
                title,
                summary,
                severity,
                departmentIds: selectedDepts,
              })
            }
          >
            บันทึกข้อมูลที่ทบทวน
          </Button>
        </div>
      )}

      {error && <ErrorNotice message={error} />}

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
    </section>
  );
}
