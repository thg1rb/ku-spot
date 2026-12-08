"use client";

import { Bot, CheckCircle2, GitMerge, Layers, RefreshCw, RotateCcw } from "lucide-react";
import { severityLabels } from "@/components/shared/Badges";
import { Choice, ErrorNotice, labelOptions, namedOptions } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { TextField } from "@/components/shared/FormControls";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
import { isSeverity } from "@/lib/domain/validation";
import { ReviewDepartmentPicker } from "../components/ReviewDepartmentPicker";

import type { useMergeWorkspace } from "./useMergeWorkspace";

type TargetPanel = ReturnType<typeof useMergeWorkspace>["targetPanel"];

export function MergeTargetPanel({
  aiApplied,
  readyPair,
  currentPreview,
  dirty,
  busy,
  retryPreview,
  applyAISuggestion,
  target,
  resetToTargetBaseline,
  form,
  activeCategories,
  activeDepartments,
  updateForm,
  willAutoResolveTarget,
  submitError,
  source,
  blockingPreviewError,
  requestConfirmation,
}: TargetPanel) {
  return (
    <section className="campus-panel grid min-w-0 content-start overflow-clip">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
          <Layers size={16} className="shrink-0 text-primary" aria-hidden="true" />
          ข้อมูลเคสปลายทางหลังรวม
        </h2>
        {aiApplied && (
          <Badge variant="outline" data-tone="neutral">
            เติมค่าจาก AI แล้ว
          </Badge>
        )}
      </div>

      <div className="grid min-w-0 gap-4 p-4 sm:p-5">
        {!readyPair ? (
          <EmptyState title="เลือกเคสต้นทางและเคสปลายทางให้ครบ 2 เคสก่อนเริ่มรวม">
            <p className="text-xs text-muted-foreground">
              เมื่อเลือกครบทั้งสองเคส ระบบจะเรียก AI ช่วยสรุปรวมข้อมูลให้อัตโนมัติ และคุณสามารถแก้ไขได้ทุกช่องก่อนยืนยัน
            </p>
          </EmptyState>
        ) : (
          <>
            <MergePreviewFeedback
              {...{ currentPreview, dirty, busy, retryPreview, applyAISuggestion }}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                เคสปลายทาง:{" "}
                <span className="font-mono font-medium text-foreground tabular-nums">
                  {target?.ticketNumber}
                </span>
              </p>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={resetToTargetBaseline}
              >
                คืนค่าเดิมของเคสปลายทาง
              </Button>
            </div>

            <MergeFormFields {...{ form, busy, activeCategories, activeDepartments, updateForm }} />

            {willAutoResolveTarget && (
              <Alert data-tone="info">
                <CheckCircle2 aria-hidden="true" />
                <AlertTitle>เคสปลายทางจะถูกปิดงานทันทีหลังรวม</AlertTitle>
                <AlertDescription>
                  หน่วยงานที่เลือกทั้งหมดได้ยืนยันเสร็จสิ้นในเคสปลายทางแล้ว
                  ระบบจะเปลี่ยนสถานะเคสปลายทางเป็นแก้ไขเสร็จแล้วทันที
                </AlertDescription>
              </Alert>
            )}

            {submitError && <ErrorNotice message={submitError} />}

            <Separator />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                เคสต้นทาง{" "}
                <span className="font-mono font-medium text-foreground">
                  {source?.ticketNumber}
                </span>{" "}
                จะถูกลบออกจากระบบหลังย้ายข้อมูลแล้ว
              </p>
              <Button
                type="button"
                disabled={busy || blockingPreviewError}
                onClick={requestConfirmation}
              >
                <GitMerge aria-hidden="true" />
                {busy ? "กำลังรวมเคส…" : "ยืนยันรวมเคส"}
              </Button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function MergePreviewFeedback({
  currentPreview,
  dirty,
  busy,
  retryPreview,
  applyAISuggestion,
}: Pick<TargetPanel, "currentPreview" | "dirty" | "busy" | "retryPreview" | "applyAISuggestion">) {
  return (
    <>
      {currentPreview.status === "loading" && (
        <Alert data-tone="info">
          <Bot aria-hidden="true" />
          <AlertTitle>AI กำลังวิเคราะห์สรุปรวมข้อมูลของทั้งสองเคส…</AlertTitle>
          <AlertDescription>ระหว่างรอคุณสามารถดูหรือปรับแก้ไขข้อมูลเบื้องต้นด้านล่างได้ทันที</AlertDescription>
        </Alert>
      )}

      {currentPreview.status === "error" &&
        (currentPreview.aiUnavailable ? (
          <Alert data-tone="warning">
            <Bot aria-hidden="true" />
            <AlertTitle>AI ไม่พร้อมใช้งานชั่วคราว — สามารถรวมเคสด้วยตนเองได้ตามปกติ</AlertTitle>
            <AlertDescription className="grid gap-2">
              <span>{currentPreview.error}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="justify-self-start"
                onClick={() => retryPreview(true)}
              >
                <RefreshCw aria-hidden="true" />
                ลองขอคำแนะนำจาก AI อีกครั้ง
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          currentPreview.error && <ErrorNotice message={currentPreview.error} />
        ))}

      {currentPreview.status === "ready" && currentPreview.data && (
        <section
          aria-label="คำแนะนำการรวมเคสจาก AI"
          className="grid gap-2.5 rounded-lg border border-border bg-muted/35 p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Bot size={15} className="shrink-0 text-primary" aria-hidden="true" />
              <span className="text-sm font-semibold text-foreground">คำแนะนำจาก AI</span>
              {currentPreview.data.modelVersion && (
                <Badge variant="outline" className="font-mono text-[11px]">
                  {currentPreview.data.modelVersion}
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => retryPreview(false)}
              >
                <RefreshCw aria-hidden="true" />
                วิเคราะห์ใหม่
              </Button>
              {dirty && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => currentPreview.data && applyAISuggestion(currentPreview.data)}
                >
                  <RotateCcw aria-hidden="true" />
                  ใช้ค่าที่ AI แนะนำ
                </Button>
              )}
            </div>
          </div>
          {currentPreview.data.rationale && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              เหตุผลความรุนแรง: {currentPreview.data.rationale}
            </p>
          )}
          {currentPreview.data.keywords.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="คำสำคัญที่ AI สกัดได้">
              {currentPreview.data.keywords.map((kw) => (
                <li key={kw}>
                  <Badge variant="secondary" className="rounded-sm text-xs">
                    {kw}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}

function MergeFormFields({
  form,
  busy,
  activeCategories,
  activeDepartments,
  updateForm,
}: Pick<TargetPanel, "form" | "busy" | "activeCategories" | "activeDepartments" | "updateForm">) {
  return (
    <FieldGroup className="gap-3.5">
      <TextField
        label="ชื่อเรื่องหลังรวม"
        required
        value={form.title}
        disabled={busy}
        onChange={(title) => updateForm({ title })}
      />
      <TextField
        label="สรุปปัญหาหลังรวม"
        required
        multiline
        value={form.summary}
        disabled={busy}
        onChange={(summary) => updateForm({ summary })}
      />
      <div className="grid min-w-0 gap-3.5 sm:grid-cols-2">
        <Choice
          label="ประเภทปัญหา"
          value={form.categoryId}
          options={namedOptions(activeCategories)}
          disabled={busy}
          onChange={(categoryId) => updateForm({ categoryId })}
        />
        <Choice
          label="ระดับความรุนแรง"
          value={form.severity}
          options={labelOptions(severityLabels)}
          disabled={busy}
          onChange={(value) => {
            if (isSeverity(value)) updateForm({ severity: value });
          }}
        />
      </div>
      <ReviewDepartmentPicker
        label="หน่วยงานที่รับผิดชอบ"
        options={activeDepartments}
        selected={form.departmentIds}
        disabled={busy}
        onChange={(departmentIds) => updateForm({ departmentIds })}
      />
    </FieldGroup>
  );
}
