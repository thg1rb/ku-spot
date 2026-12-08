"use client";

import { AlertTriangle, ArrowUp, Bot, LoaderCircle, PenLine, RotateCcw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export function RephraseAssistant({
  title,
  description,
  hasPin,
  hasRequiredText,
  descriptionTooLong,
  canRephrase,
  rephrasing,
  rephraseNotice,
  hasUndo,
  rephraseError,
  disabled,
  onRephrase,
  onUndo,
  onFocusTitle,
}: {
  title: string;
  description: string;
  hasPin: boolean;
  hasRequiredText: boolean;
  descriptionTooLong: boolean;
  canRephrase: boolean;
  rephrasing: boolean;
  rephraseNotice: boolean;
  hasUndo: boolean;
  rephraseError: string;
  disabled: boolean;
  onRephrase: () => void;
  onUndo: () => void;
  onFocusTitle: () => void;
}) {
  function rephraseHint() {
    if (descriptionTooLong) return "รายละเอียดต้องไม่เกิน 4,000 ตัวอักษรสำหรับการใช้ตัวช่วย AI";
    if (!hasRequiredText)
      return "กรอกหัวข้อและรายละเอียดในขั้นตอนที่ 1 ก่อน เพื่อเปิดใช้ปุ่มเรียบเรียงข้อความด้วย AI";
    if (hasPin) return "ระบบจะใช้ตำแหน่งหมุดที่ปักช่วยเรียบเรียงข้อความให้ชัดเจนและสุภาพโดยไม่เติมข้อเท็จจริงใหม่";
    return "ปรับภาษาให้กระชับและสุภาพโดยไม่เติมข้อเท็จจริงใหม่ (ปักหมุดหรือเลือกสถานที่ด้านบนเพิ่มเพื่อให้ระบุตำแหน่งแม่นยำขึ้น)";
  }

  const hint = rephraseHint();

  return (
    <div className="grid gap-3 rounded-lg border border-border bg-muted/50 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" data-tone="neutral" className="bg-card font-medium">
              <PenLine aria-hidden="true" /> ตัวช่วยเรียบเรียง
            </Badge>
            <span className="text-sm font-medium text-foreground">
              ช่วยเรียบเรียงหัวข้อและรายละเอียดก่อนส่ง
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={!canRephrase}
          aria-busy={rephrasing}
          onClick={onRephrase}
          className="shrink-0"
        >
          {rephrasing ? (
            <>
              <LoaderCircle className="campus-spinner animate-spin" aria-hidden="true" />
              <span role="status">AI กำลังเรียบเรียงข้อความ…</span>
            </>
          ) : (
            <>
              <Bot aria-hidden="true" />
              ให้ AI ช่วยเรียบเรียง
            </>
          )}
        </Button>
      </div>
      {rephraseNotice && (
        <RephrasePreview
          title={title}
          description={description}
          disabled={disabled}
          onFocusTitle={onFocusTitle}
          hasUndo={hasUndo}
          onUndo={onUndo}
        />
      )}
      {rephraseError && (
        <Alert data-tone="warning">
          <AlertTriangle aria-hidden="true" />
          <AlertDescription>{rephraseError}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function RephrasePreview({
  title,
  description,
  disabled,
  onFocusTitle,
  hasUndo,
  onUndo,
}: {
  title: string;
  description: string;
  disabled: boolean;
  onFocusTitle: () => void;
  hasUndo: boolean;
  onUndo: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="campus-enter grid gap-3 rounded-md border border-border bg-card p-3 text-sm text-foreground"
    >
      <p className="flex min-w-0 items-start gap-2 font-medium text-foreground">
        <PenLine size={15} className="mt-1 shrink-0 text-primary" aria-hidden="true" />
        <span>ข้อความหัวข้อและรายละเอียดถูกประมวลผลโดย AI กรุณาตรวจสอบความถูกต้องอีกครั้งก่อนส่งรายงาน</span>
      </p>
      <dl className="grid gap-2 rounded-md border border-border bg-muted/40 p-2.5 text-sm [overflow-wrap:anywhere]">
        <div className="grid gap-0.5">
          <dt className="text-xs font-medium text-muted-foreground">หัวข้อที่อัปเดต</dt>
          <dd className="font-medium">{title}</dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-xs font-medium text-muted-foreground">รายละเอียดที่อัปเดต</dt>
          <dd className="whitespace-pre-wrap">{description}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={onFocusTitle}
        >
          <ArrowUp aria-hidden="true" /> แก้ไขข้อความด้านบน
        </Button>
        {hasUndo && (
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onUndo}>
            <RotateCcw aria-hidden="true" /> ใช้ข้อความเดิม
          </Button>
        )}
      </div>
    </div>
  );
}
