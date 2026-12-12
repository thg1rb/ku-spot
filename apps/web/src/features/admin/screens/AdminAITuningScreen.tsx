"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Play, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { ErrorNotice } from "@/components/shared/Controls";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import { AIPolicyResults } from "@/features/admin/components/AIPolicyResults";
import {
  activateAIPolicy,
  applyAIPolicy,
  getAIPolicyState,
  optimizeAIPolicy,
  simulateAIPolicy,
  type AIPolicyRecord,
  type AIPolicyState,
  type OptimizationResult,
  type SeverityPolicy,
  type SimulationComparison,
} from "@/lib/api/aiPolicy";
import { ApiError } from "@/lib/api/client";

const PRESETS: { id: string; label: string; policy: SeverityPolicy }[] = [
  {
    id: "balanced",
    label: "สมดุล (ค่าเริ่มต้น)",
    policy: {
      weights: { safetyRisk: 0.4, operationalImpact: 0.25, affectedScope: 0.2, urgency: 0.15 },
      thresholds: { medium: 0.8, high: 1.6, critical: 2.35 },
      safetyOverride: true,
    },
  },
  {
    id: "safety-first",
    label: "เน้นความปลอดภัยสูง",
    policy: {
      weights: { safetyRisk: 0.55, operationalImpact: 0.2, affectedScope: 0.15, urgency: 0.1 },
      thresholds: { medium: 0.7, high: 1.45, critical: 2.15 },
      safetyOverride: true,
    },
  },
  {
    id: "operational",
    label: "เน้นผลกระทบการใช้งาน",
    policy: {
      weights: { safetyRisk: 0.25, operationalImpact: 0.4, affectedScope: 0.2, urgency: 0.15 },
      thresholds: { medium: 0.75, high: 1.55, critical: 2.3 },
      safetyOverride: true,
    },
  },
];

const PENALTY_MODES = [
  { label: "สมดุล (2x)", value: 2 },
  { label: "เข้มงวด (แนะนำ · 3x)", value: 3 },
  { label: "เข้มงวดมาก (4x)", value: 4 },
];

function validateDraft(policy: SeverityPolicy): string | null {
  const w = policy.weights;
  const values = [w.safetyRisk, w.operationalImpact, w.affectedScope, w.urgency];
  if (values.some((v) => !Number.isFinite(v) || v < 0)) {
    return "น้ำหนักปัจจัยต้องเป็นตัวเลขที่ไม่ติดลบ";
  }
  if (values.reduce((acc, v) => acc + v, 0) <= 0) {
    return "ผลรวมน้ำหนักปัจจัยต้องมากกว่า 0";
  }
  const t = policy.thresholds;
  if (
    !Number.isFinite(t.medium) ||
    !Number.isFinite(t.high) ||
    !Number.isFinite(t.critical) ||
    !(0 < t.medium && t.medium < t.high && t.high < t.critical && t.critical <= 3.0)
  ) {
    return "เกณฑ์คะแนนต้องเรียงลำดับ 0 < Medium < High < Critical ≤ 3.0";
  }
  return null;
}

function policiesEqual(a: SeverityPolicy, b: SeverityPolicy): boolean {
  const eq = (x: number, y: number) => Math.abs(x - y) < 0.0001;
  return (
    eq(a.weights.safetyRisk, b.weights.safetyRisk) &&
    eq(a.weights.operationalImpact, b.weights.operationalImpact) &&
    eq(a.weights.affectedScope, b.weights.affectedScope) &&
    eq(a.weights.urgency, b.weights.urgency) &&
    eq(a.thresholds.medium, b.thresholds.medium) &&
    eq(a.thresholds.high, b.thresholds.high) &&
    eq(a.thresholds.critical, b.thresholds.critical) &&
    a.safetyOverride === b.safetyOverride
  );
}

export default function AdminAITuningScreen() {
  const [state, setState] = useState<AIPolicyState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<SeverityPolicy>(PRESETS[0].policy);
  const [note, setNote] = useState("");
  const [penalty, setPenalty] = useState(3);
  const [comparison, setComparison] = useState<SimulationComparison | null>(null);
  const [optimization, setOptimization] = useState<OptimizationResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const action = useActionFeedback();

  async function load() {
    setLoadError(null);
    try {
      const data = await getAIPolicyState();
      setState(data);
      setDraft(data.activePolicy.policy);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "ไม่สามารถโหลดข้อมูลนโยบาย AI ได้");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const weightSum = useMemo(() => {
    const w = draft.weights;
    return w.safetyRisk + w.operationalImpact + w.affectedScope + w.urgency;
  }, [draft.weights]);

  const draftError = validateDraft(draft);
  const canOptimize = (state?.confirmedSampleCount ?? 0) >= (state?.minOptimizeSamples ?? 10);
  const hasChanges = state ? !policiesEqual(draft, state.activePolicy.policy) : false;

  if (loadError) {
    return (
      <div className="grid gap-4">
        <AdminPageHeader
          title="ปรับแต่งนโยบาย AI"
          description="จำลองและค้นหาน้ำหนักคะแนนความรุนแรงที่สอดคล้องกับการตัดสินใจของผู้ตรวจสอบ"
        />
        <ErrorNotice message={loadError} />
        <div>
          <Button onClick={() => void load()}>ลองอีกครั้ง</Button>
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="grid gap-6">
        <Skeleton className="h-28 w-full rounded-lg" />
        <Skeleton className="h-80 w-full rounded-lg" />
      </div>
    );
  }

  return (
    <div className="grid min-w-0 gap-6">
      <AdminPageHeader
        title="ปรับแต่งนโยบาย AI (Severity Calibration)"
        description="ทดลองปรับค่าน้ำหนักหรือให้ระบบค้นหาค่าที่เหมาะสมจากประวัติการยืนยันเรื่องจริง ก่อนเปิดใช้งาน"
      >
        <Badge variant="outline" data-tone="brand" className="tabular-nums">
          ใช้งานอยู่: v{state.activePolicy.version}
        </Badge>
        <Badge variant="outline" data-tone="neutral" className="tabular-nums">
          ข้อมูลยืนยันแล้ว: {state.confirmedSampleCount} เรื่อง
        </Badge>
      </AdminPageHeader>

      <Card className="min-w-0 border-l-4 border-l-primary">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles size={18} className="text-primary" aria-hidden="true" />
            1. ค้นหาค่าที่เหมาะสมอัตโนมัติ (แนะนำ)
          </CardTitle>
          <CardDescription>
            ระบบจะวิเคราะห์จากเรื่องที่ผู้ตรวจสอบยืนยันแล้ว
            เพื่อแนะนำค่าน้ำหนักและเกณฑ์ที่ตรงกับการตัดสินใจจริงมากที่สุดโดยไม่แก้ไขข้อมูลเก่า
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="grid gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                ระดับความเข้มงวดเมื่อทำนายต่ำกว่าความจริง (เช่น มองข้ามเรื่อง CRITICAL)
              </span>
              <div className="flex flex-wrap gap-2" role="group" aria-label="ระดับความเข้มงวด">
                {PENALTY_MODES.map((mode) => (
                  <Button
                    key={mode.value}
                    type="button"
                    size="sm"
                    variant={penalty === mode.value ? "default" : "outline"}
                    onClick={() => setPenalty(mode.value)}
                  >
                    {mode.label}
                  </Button>
                ))}
              </div>
            </div>

            <Button
              type="button"
              disabled={action.pending || !canOptimize}
              onClick={() => {
                setFormError(null);
                void action.run(
                  () =>
                    optimizeAIPolicy({ underTriagePenalty: penalty }).catch((err) => {
                      setFormError(err instanceof ApiError ? err.message : "ค้นหาค่าไม่สำเร็จ");
                      return null;
                    }),
                  (res) => {
                    if (!res) return;
                    setDraft(res.recommendedPolicy);
                    setOptimization(res);
                    setComparison(res.allComparison);
                    toast.success("พบค่าพารามิเตอร์ที่เหมาะสมที่สุดแล้ว — ตรวจสอบผลด้านล่างก่อนบันทึก");
                  },
                );
              }}
            >
              <Sparkles size={16} aria-hidden="true" />
              <ActionLabel pending={action.pending}>หาค่าที่เหมาะสมอัตโนมัติ</ActionLabel>
            </Button>
          </div>

          {!canOptimize && (
            <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
              ต้องมีเรื่องที่ผู้ตรวจสอบยืนยันแล้วอย่างน้อย {state.minOptimizeSamples} เรื่องเพื่อใช้โหมดค้นหาค่าอัตโนมัติ
              (ปัจจุบันมี {state.confirmedSampleCount} เรื่อง — คุณยังสามารถทดลองปรับค่าและกดจำลองผลด้านล่างได้)
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="min-w-0">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <SlidersHorizontal size={18} className="text-primary" aria-hidden="true" />
                2. ปรับแต่งค่าน้ำหนักและเกณฑ์คะแนนด้วยตนเอง
              </CardTitle>
              <CardDescription>
                เลือกชุดค่าตั้งต้นหรือเลื่อนปรับค่าทีละส่วน จากนั้นกด &ldquo;จำลองผล&rdquo; เพื่อดูผลเปรียบเทียบ
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setDraft(preset.policy);
                    setFormError(null);
                  }}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>

        <CardContent className="grid gap-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <WeightSlider
              id="w-safety"
              label="ความปลอดภัย (Safety Risk)"
              hint="ความเสี่ยงต่อชีวิต ร่างกาย ไฟฟ้า รั่วไหล"
              value={draft.weights.safetyRisk}
              weightSum={weightSum}
              onChange={(val) =>
                setDraft((prev) => ({ ...prev, weights: { ...prev.weights, safetyRisk: val } }))
              }
            />
            <WeightSlider
              id="w-impact"
              label="ผลกระทบการดำเนินงาน"
              hint="การหยุดชะงักของการเรียนการสอนหรือระบบอาคาร"
              value={draft.weights.operationalImpact}
              weightSum={weightSum}
              onChange={(val) =>
                setDraft((prev) => ({
                  ...prev,
                  weights: { ...prev.weights, operationalImpact: val },
                }))
              }
            />
            <WeightSlider
              id="w-scope"
              label="ขอบเขตผู้ได้รับผลกระทบ"
              hint="จำนวนคน พื้นที่ หรืออาคารที่ได้รับผลกระทบ"
              value={draft.weights.affectedScope}
              weightSum={weightSum}
              onChange={(val) =>
                setDraft((prev) => ({ ...prev, weights: { ...prev.weights, affectedScope: val } }))
              }
            />
            <WeightSlider
              id="w-urgency"
              label="ความเร่งด่วน (Urgency)"
              hint="ความจำเป็นที่ต้องเข้าแก้ไขทันที"
              value={draft.weights.urgency}
              weightSum={weightSum}
              onChange={(val) =>
                setDraft((prev) => ({ ...prev, weights: { ...prev.weights, urgency: val } }))
              }
            />
          </div>

          <div className="grid gap-4 rounded-lg border border-border bg-muted/20 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium">แถบเกณฑ์แบ่งระดับความรุนแรง (คะแนน 0.00 – 3.00)</p>
                <p className="text-xs text-muted-foreground">
                  คะแนนรวมที่คำนวณได้จะถูกเทียบกับเกณฑ์ทั้ง 3 จุดนี้
                </p>
              </div>
              <ScoreScaleBar thresholds={draft.thresholds} />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <ThresholdField
                id="t-medium"
                label="เกณฑ์ MEDIUM (มากกว่า 0)"
                value={draft.thresholds.medium}
                onChange={(val) =>
                  setDraft((prev) => ({ ...prev, thresholds: { ...prev.thresholds, medium: val } }))
                }
              />
              <ThresholdField
                id="t-high"
                label="เกณฑ์ HIGH"
                value={draft.thresholds.high}
                onChange={(val) =>
                  setDraft((prev) => ({ ...prev, thresholds: { ...prev.thresholds, high: val } }))
                }
              />
              <ThresholdField
                id="t-critical"
                label="เกณฑ์ CRITICAL (≤ 3.0)"
                value={draft.thresholds.critical}
                onChange={(val) =>
                  setDraft((prev) => ({
                    ...prev,
                    thresholds: { ...prev.thresholds, critical: val },
                  }))
                }
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border px-4 py-3">
            <Label className="min-h-10 cursor-pointer">
              <Switch
                checked={draft.safetyOverride}
                onCheckedChange={(checked) =>
                  setDraft((prev) => ({ ...prev, safetyOverride: checked }))
                }
              />
              <span>Safety Override: หากปัจจัยความปลอดภัย = 3 ให้จัดเป็น CRITICAL ทันที</span>
            </Label>
            <div className="flex flex-wrap items-center gap-2">
              {hasChanges && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDraft(state.activePolicy.policy);
                    setFormError(null);
                  }}
                >
                  คืนค่าตามที่ใช้อยู่ (v{state.activePolicy.version})
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={action.pending || !!draftError}
                onClick={() => {
                  setFormError(null);
                  void action.run(
                    () =>
                      simulateAIPolicy({ ...draft, underTriagePenalty: penalty }).catch((err) => {
                        setFormError(err instanceof ApiError ? err.message : "จำลองผลไม่สำเร็จ");
                        return null;
                      }),
                    (res) => {
                      if (!res) return;
                      setOptimization(null);
                      setComparison(res);
                    },
                  );
                }}
              >
                <Play size={16} aria-hidden="true" />
                <ActionLabel pending={action.pending}>จำลองผล (Simulate)</ActionLabel>
              </Button>
            </div>
          </div>

          {(draftError || formError) && <ErrorNotice message={draftError ?? formError ?? ""} />}

          <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-[1fr_auto] sm:items-end">
            <Field>
              <FieldLabel htmlFor="policy-note">
                3. หมายเหตุก่อนบันทึกใช้งานจริง (ไม่บังคับ)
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
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
            <Button
              type="button"
              disabled={action.pending || !!draftError}
              onClick={() => {
                setFormError(null);
                void action.run(
                  () =>
                    applyAIPolicy({
                      ...draft,
                      note: note.trim() || undefined,
                      metricsSnapshot: comparison?.candidateMetrics,
                    }).catch((err) => {
                      setFormError(err instanceof ApiError ? err.message : "บันทึกนโยบายไม่สำเร็จ");
                      return null;
                    }),
                  (res) => {
                    if (!res) return;
                    toast.success(`บันทึกและเปิดใช้งานนโยบาย v${res.version} แล้ว`);
                    setNote("");
                    void load();
                  },
                );
              }}
            >
              <CheckCircle2 size={16} aria-hidden="true" />
              <ActionLabel pending={action.pending}>บันทึกและใช้งานจริง</ActionLabel>
            </Button>
          </div>
        </CardContent>
      </Card>

      {comparison && <AIPolicyResults comparison={comparison} optimization={optimization} />}

      <PolicyHistoryCard
        history={state.history}
        pending={action.pending}
        onActivate={(record) => {
          setFormError(null);
          void action.run(
            () =>
              activateAIPolicy(record.id).catch((err) => {
                setFormError(err instanceof ApiError ? err.message : "สลับเวอร์ชันไม่สำเร็จ");
                return null;
              }),
            (res) => {
              if (!res) return;
              toast.success(`สลับกลับไปใช้นโยบาย v${res.version} แล้ว`);
              void load();
            },
          );
        }}
      />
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

  return (
    <div className="flex h-3 w-full max-w-xs overflow-hidden rounded-full border border-border bg-muted">
      <div style={{ width: `${lowPct}%` }} className="bg-emerald-500/70" title="LOW" />
      <div style={{ width: `${medPct}%` }} className="bg-amber-400/80" title="MEDIUM" />
      <div style={{ width: `${highPct}%` }} className="bg-orange-500/80" title="HIGH" />
      <div style={{ width: `${critPct}%` }} className="bg-rose-600/80" title="CRITICAL" />
    </div>
  );
}

function PolicyHistoryCard({
  history,
  pending,
  onActivate,
}: {
  history: AIPolicyRecord[];
  pending: boolean;
  onActivate: (record: AIPolicyRecord) => void;
}) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>ประวัติเวอร์ชันนโยบาย AI</CardTitle>
        <CardDescription>
          สามารถสลับกลับไปใช้เวอร์ชันก่อนหน้าได้ทันที (บันทึกใน Audit Log ทุกครั้ง)
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>เวอร์ชัน</TableHead>
              <TableHead>ค่าน้ำหนัก (S / O / A / U)</TableHead>
              <TableHead>เกณฑ์ (M / H / C)</TableHead>
              <TableHead>หมายเหตุ</TableHead>
              <TableHead>สถานะ</TableHead>
              <TableHead>จัดการ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {history.map((item) => {
              const w = item.policy.weights;
              const t = item.policy.thresholds;
              return (
                <TableRow key={item.id}>
                  <TableCell className="font-medium tabular-nums">v{item.version}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {w.safetyRisk} / {w.operationalImpact} / {w.affectedScope} / {w.urgency}
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {t.medium} / {t.high} / {t.critical}
                  </TableCell>
                  <TableCell className="min-w-40 text-sm text-muted-foreground">
                    {item.note || "—"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {item.isActive ? (
                      <Badge variant="outline" data-tone="brand">
                        ใช้งานอยู่
                      </Badge>
                    ) : (
                      <Badge variant="outline" data-tone="neutral">
                        ไม่ได้ใช้งาน
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {!item.isActive && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => onActivate(item)}
                      >
                        <RotateCcw size={14} aria-hidden="true" />
                        สลับมาใช้นี้
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
