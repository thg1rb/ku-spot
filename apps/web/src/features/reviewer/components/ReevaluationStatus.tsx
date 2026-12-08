"use client";

import { AlertCircle, Bot, Clock, RefreshCw, X } from "lucide-react";
import { ErrorNotice } from "@/components/shared/Controls";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import type { useReevaluationPanel } from "./useReevaluationPanel";

export function ReevaluationStatus({
  run,
  headingId,
  busy,
  disabled,
  error,
  runReanalyze,
  reload,
  submitDecision,
}: {
  run: ReturnType<typeof useReevaluationPanel>["run"];
  headingId: string;
  busy: boolean;
  disabled: boolean;
  error: string;
  runReanalyze: () => Promise<void>;
  reload: () => void;
  submitDecision: ReturnType<typeof useReevaluationPanel>["submitDecision"];
}) {
  if (!run) {
    if (disabled) return null;
    return (
      <section
        aria-labelledby={headingId}
        className="campus-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
      >
        <div className="grid gap-0.5">
          <h2 id={headingId} className="flex items-center gap-1.5 text-sm font-semibold">
            <Bot size={15} className="shrink-0 text-primary" aria-hidden="true" />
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

  if (run.status === "FAILED")
    return <FailedReevaluation {...{ run, disabled, busy, runReanalyze, submitDecision, error }} />;
  return null;
}

function FailedReevaluation({
  run,
  disabled,
  busy,
  runReanalyze,
  submitDecision,
  error,
}: Omit<Parameters<typeof ReevaluationStatus>[0], "headingId" | "reload" | "run"> & {
  run: NonNullable<Parameters<typeof ReevaluationStatus>[0]["run"]>;
}) {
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
