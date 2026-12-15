"use client";

import { useMemo } from "react";
import { CheckCircle2, Play, RotateCcw, SlidersHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ActionLabel } from "@/components/shared/ActionFeedback";
import { ErrorNotice } from "@/components/shared/Controls";
import { POLICY_PRESETS, policiesEqual } from "@/features/admin/components/aiPolicyUtils";
import type { AIPolicyState, SeverityPolicy } from "@/lib/api/aiPolicy";

export function ManualTuningCard({
  draft,
  onDraftChange,
}: {
  draft: SeverityPolicy;
  onDraftChange: (next: SeverityPolicy) => void;
}) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <SlidersHorizontal size={18} className="text-primary" aria-hidden="true" />
              1. การคำนวณระดับความรุนแรง (Severity Scoring)
            </CardTitle>
            <CardDescription>
              เลือกชุดค่าตั้งต้นหรือปรับค่าน้ำหนักและเกณฑ์คะแนนทั้ง 3 จุด เพื่อใช้คำนวณระดับความรุนแรงของเรื่อง
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            {POLICY_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onDraftChange({ ...draft, ...preset.policy })}
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </div>
      </CardHeader>

      <CardContent className="grid gap-5">
        <WeightSlidersGrid draft={draft} onDraftChange={onDraftChange} />
        <ThresholdSection draft={draft} onDraftChange={onDraftChange} />
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-4 py-3">
          <Label className="min-h-10 cursor-pointer">
            <Switch
              checked={draft.safetyOverride}
              onCheckedChange={(checked) => onDraftChange({ ...draft, safetyOverride: checked })}
            />
            <span>Safety Override: หากปัจจัยความปลอดภัย = 3 ให้จัดเป็น CRITICAL ทันที</span>
          </Label>
          <Badge variant="outline" data-tone="brand">
            บังคับ
          </Badge>
        </div>
      </CardContent>
    </Card>
  );
}

export function PolicySubmitCard({
  state,
  draft,
  note,
  draftError,
  formError,
  pending,
  onDraftChange,
  onNoteChange,
  onSimulate,
  onApply,
}: {
  state: AIPolicyState;
  draft: SeverityPolicy;
  note: string;
  draftError: string | null;
  formError: string | null;
  pending: boolean;
  onDraftChange: (next: SeverityPolicy) => void;
  onNoteChange: (note: string) => void;
  onSimulate: () => void;
  onApply: () => void;
}) {
  const activeVersion = state.activePolicy.version;
  const activePolicy = state.activePolicy.policy;
  const hasChanges = !policiesEqual(draft, activePolicy);

  return (
    <Card className="min-w-0 border-primary/25">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2 size={18} className="text-primary" aria-hidden="true" />
              4. ทดลองจำลองผลและบันทึกใช้งานจริง (Simulate &amp; Apply)
            </CardTitle>
            <CardDescription>
              กด &ldquo;จำลองผล (Simulate)&rdquo; เพื่อทดสอบค่าน้ำหนักและเกณฑ์คะแนนกับข้อมูลจริงย้อนหลังก่อนบันทึก
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasChanges && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onDraftChange(activePolicy)}
              >
                <RotateCcw size={14} aria-hidden="true" />
                คืนค่าตามที่ใช้อยู่ (v{activeVersion})
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={pending || !!draftError}
              onClick={onSimulate}
            >
              <Play size={16} aria-hidden="true" />
              <ActionLabel pending={pending}>จำลองผล (Simulate)</ActionLabel>
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="grid gap-4">
        {(draftError || formError) && <ErrorNotice message={draftError ?? formError ?? ""} />}

        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <Field>
            <FieldLabel htmlFor="policy-note">
              หมายเหตุก่อนบันทึกใช้งานจริง (ไม่บังคับ)
              {!hasChanges && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  · ค่าตรงกับเวอร์ชันปัจจุบัน
                </span>
              )}
            </FieldLabel>
            <Input
              id="policy-note"
              placeholder="เช่น ปรับเพิ่มน้ำหนักความปลอดภัยตามสถิติเดือนธันวาคม"
              value={note}
              onChange={(e) => onNoteChange(e.target.value)}
            />
          </Field>
          <Button type="button" disabled={pending || !!draftError} onClick={onApply}>
            <CheckCircle2 size={16} aria-hidden="true" />
            <ActionLabel pending={pending}>บันทึกและใช้งานจริง</ActionLabel>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function WeightSlidersGrid({
  draft,
  onDraftChange,
}: {
  draft: SeverityPolicy;
  onDraftChange: (next: SeverityPolicy) => void;
}) {
  const weightSum = useMemo(() => {
    const w = draft.weights;
    return w.safetyRisk + w.operationalImpact + w.affectedScope + w.urgency;
  }, [draft.weights]);

  const updateWeight = (key: keyof SeverityPolicy["weights"], val: number) =>
    onDraftChange({ ...draft, weights: { ...draft.weights, [key]: val } });

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-foreground">ค่าน้ำหนักปัจจัยทั้ง 4 ด้าน</p>
        <Badge variant="outline" data-tone="brand">
          บังคับ (ผลรวม &gt; 0)
        </Badge>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <WeightSlider
          id="w-safety"
          label="ความปลอดภัย (Safety Risk)"
          hint="ความเสี่ยงต่อชีวิต ร่างกาย ไฟฟ้า รั่วไหล"
          value={draft.weights.safetyRisk}
          weightSum={weightSum}
          onChange={(val) => updateWeight("safetyRisk", val)}
        />
        <WeightSlider
          id="w-impact"
          label="ผลกระทบการดำเนินงาน (Operational Impact)"
          hint="การหยุดชะงักของการเรียนการสอนหรือระบบอาคาร"
          value={draft.weights.operationalImpact}
          weightSum={weightSum}
          onChange={(val) => updateWeight("operationalImpact", val)}
        />
        <WeightSlider
          id="w-scope"
          label="ขอบเขตผู้ได้รับผลกระทบ (Affected Scope)"
          hint="จำนวนคน พื้นที่ หรืออาคารที่ได้รับผลกระทบ"
          value={draft.weights.affectedScope}
          weightSum={weightSum}
          onChange={(val) => updateWeight("affectedScope", val)}
        />
        <WeightSlider
          id="w-urgency"
          label="ความเร่งด่วน (Urgency)"
          hint="ความจำเป็นที่ต้องเข้าแก้ไขทันที"
          value={draft.weights.urgency}
          weightSum={weightSum}
          onChange={(val) => updateWeight("urgency", val)}
        />
      </div>
    </div>
  );
}

function ThresholdSection({
  draft,
  onDraftChange,
}: {
  draft: SeverityPolicy;
  onDraftChange: (next: SeverityPolicy) => void;
}) {
  const updateThreshold = (key: keyof SeverityPolicy["thresholds"], val: number) =>
    onDraftChange({ ...draft, thresholds: { ...draft.thresholds, [key]: val } });

  return (
    <div className="grid gap-4 rounded-lg border border-border bg-muted/20 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            แถบเกณฑ์แบ่งระดับความรุนแรง (คะแนน 0.00 – 3.00)
            <Badge variant="outline" data-tone="brand">
              บังคับ
            </Badge>
          </p>
          <p className="text-xs text-muted-foreground">คะแนนรวมที่คำนวณได้จะถูกเทียบกับเกณฑ์ทั้ง 3 จุดนี้</p>
        </div>
        <ScoreScaleBar thresholds={draft.thresholds} />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <ThresholdField
          id="t-medium"
          label="เกณฑ์ MEDIUM (มากกว่า 0)"
          value={draft.thresholds.medium}
          onChange={(val) => updateThreshold("medium", val)}
        />
        <ThresholdField
          id="t-high"
          label="เกณฑ์ HIGH"
          value={draft.thresholds.high}
          onChange={(val) => updateThreshold("high", val)}
        />
        <ThresholdField
          id="t-critical"
          label="เกณฑ์ CRITICAL (≤ 3.0)"
          value={draft.thresholds.critical}
          onChange={(val) => updateThreshold("critical", val)}
        />
      </div>
    </div>
  );
}

function WeightSlider({
  id,
  label,
  hint,
  value,
  weightSum,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: number;
  weightSum: number;
  onChange: (value: number) => void;
}) {
  const share = weightSum > 0 ? `${((value / weightSum) * 100).toFixed(0)}%` : "0%";
  return (
    <div className="grid gap-2 rounded-lg border border-border p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <FieldLabel htmlFor={id}>{label}</FieldLabel>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        <Badge variant="outline" data-tone="brand" className="shrink-0 tabular-nums">
          {share}
        </Badge>
      </div>
      <div className="flex items-center gap-3">
        <input
          type="range"
          aria-label={`${label} slider`}
          min={0}
          max={1}
          step={0.05}
          value={Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0}
          style={
            {
              "--range-progress": `${(Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0) * 100}%`,
            } as React.CSSProperties
          }
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-2 w-full cursor-pointer accent-primary"
        />
        <Input
          id={id}
          type="number"
          min={0}
          max={1}
          step={0.05}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-20 shrink-0 tabular-nums"
        />
      </div>
    </div>
  );
}

function ThresholdField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type="number"
        min={0.05}
        max={3}
        step={0.05}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="tabular-nums"
      />
    </Field>
  );
}

function ScoreScaleBar({
  thresholds,
}: {
  thresholds: { medium: number; high: number; critical: number };
}) {
  const m = Math.max(0, Math.min(3, thresholds.medium));
  const h = Math.max(m, Math.min(3, thresholds.high));
  const c = Math.max(h, Math.min(3, thresholds.critical));
  const lowPct = (m / 3) * 100;
  const medPct = ((h - m) / 3) * 100;
  const highPct = ((c - h) / 3) * 100;
  const critPct = ((3 - c) / 3) * 100;

  const segments = [
    { label: "LOW", width: lowPct, colorClass: "bg-emerald-500/70" },
    { label: "MEDIUM", width: medPct, colorClass: "bg-amber-400/80" },
    { label: "HIGH", width: highPct, colorClass: "bg-orange-500/80" },
    { label: "CRITICAL", width: critPct, colorClass: "bg-rose-600/80" },
  ];

  return (
    <div className="flex w-full max-w-xs flex-col gap-1.5">
      <div className="flex h-3 w-full overflow-hidden rounded-full border border-border bg-muted">
        {segments.map((seg) => (
          <div
            key={seg.label}
            style={{ width: `${seg.width}%` }}
            className={seg.colorClass}
            title={seg.label}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        {segments.map((seg) => (
          <span key={seg.label} className="inline-flex items-center gap-1">
            <span
              className={`inline-block size-2 rounded-full ${seg.colorClass}`}
              aria-hidden="true"
            />
            <span>{seg.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
