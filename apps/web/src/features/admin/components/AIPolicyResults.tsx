"use client";

import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SeverityBadge } from "@/components/shared/Badges";
import type {
  EvaluationMetrics,
  OptimizationResult,
  SimulationComparison,
} from "@/lib/api/aiPolicy";
import type { Severity } from "@/types/domain";

const LEVELS: Severity[] = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function pct(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

function deltaText(before: number, after: number, isPercent = true) {
  const diff = after - before;
  if (Math.abs(diff) < 0.0005) return "ไม่เปลี่ยนแปลง";
  const sign = diff > 0 ? "+" : "";
  return isPercent ? `${sign}${(diff * 100).toFixed(1)}%` : `${sign}${diff}`;
}

export function AIPolicyResults({
  comparison,
  optimization,
}: {
  comparison: SimulationComparison;
  optimization: OptimizationResult | null;
}) {
  const base = comparison.baselineMetrics;
  const cand = comparison.candidateMetrics;

  return (
    <div className="grid min-w-0 gap-6">
      {optimization && (
        <Card className="min-w-0 border-l-4 border-l-primary">
          <CardHeader>
            <CardTitle>ผลตรวจสอบแบบแบ่งช่วงเวลา (Chronological 70/30 Split)</CardTitle>
            <CardDescription>
              ค้นหาค่าจาก {optimization.trainSamples} เรื่องแรก และทดสอบกับ{" "}
              {optimization.validationSamples} เรื่องล่าสุดเพื่อป้องกันการปรับเข้ากับข้อมูลเก่าเกินไป
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <SplitSummary
              title={`ชุดฝึก (${optimization.trainSamples} เรื่อง)`}
              before={optimization.trainBaseline}
              after={optimization.trainRecommended}
            />
            <SplitSummary
              title={`ชุดทดสอบ (${optimization.validationSamples} เรื่องล่าสุด)`}
              before={optimization.validationBaseline}
              after={optimization.validationRecommended}
            />
          </CardContent>
        </Card>
      )}

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>เปรียบเทียบผลลัพธ์ ({cand.totalSamples} เรื่องที่ยืนยันแล้ว)</CardTitle>
          <CardDescription>
            มีผลทำนายเปลี่ยนระดับความรุนแรง {comparison.changedCount} เรื่องจากทั้งหมด {cand.totalSamples}{" "}
            เรื่อง
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCompareCard
            label="คะแนนความเหมาะสมรวม (Safety)"
            before={pct(base.safetyWeightedScore)}
            after={pct(cand.safetyWeightedScore)}
            delta={deltaText(base.safetyWeightedScore, cand.safetyWeightedScore)}
          />
          <MetricCompareCard
            label="ตรงกับผู้ตรวจสอบ"
            before={pct(base.accuracy)}
            after={pct(cand.accuracy)}
            delta={deltaText(base.accuracy, cand.accuracy)}
          />
          <MetricCompareCard
            label="ความสมดุลทุกระดับ (Macro-F1)"
            before={pct(base.macroF1)}
            after={pct(cand.macroF1)}
            delta={deltaText(base.macroF1, cand.macroF1)}
          />
          <MetricCompareCard
            label="ประเมินต่ำกว่าจริง (Critical)"
            before={`${base.underTriageCount} (${base.criticalUnderTriageCount})`}
            after={`${cand.underTriageCount} (${cand.criticalUnderTriageCount})`}
            delta={deltaText(base.underTriageCount, cand.underTriageCount, false)}
          />
        </CardContent>
      </Card>

      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <ConfusionMatrixCard title="Confusion Matrix — นโยบายที่ทดลอง" metrics={cand} />
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>ตัวอย่างเรื่องที่ระดับความรุนแรงเปลี่ยน</CardTitle>
            <CardDescription>แสดงสูงสุด 25 เรื่องแรกที่ผลทำนายเปลี่ยนเมื่อเทียบกับนโยบายปัจจุบัน</CardDescription>
          </CardHeader>
          <CardContent>
            {comparison.sampleDiffs.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                ไม่มีเรื่องที่เปลี่ยนระดับความรุนแรงภายใต้ค่าพารามิเตอร์นี้
              </p>
            ) : (
              <div className="max-h-72 overflow-y-auto rounded-md border border-border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>เลขเรื่อง</TableHead>
                      <TableHead>ยืนยันจริง</TableHead>
                      <TableHead>ผลทำนาย</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {comparison.sampleDiffs.map((diff) => (
                      <TableRow key={diff.ticketNumber}>
                        <TableCell className="font-medium tabular-nums">
                          {diff.ticketNumber}
                        </TableCell>
                        <TableCell>
                          <SeverityBadge level={diff.confirmedSeverity} />
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <SeverityBadge level={diff.baselinePredicted} />
                            <ArrowRight
                              size={14}
                              className="text-muted-foreground"
                              aria-hidden="true"
                            />
                            <SeverityBadge level={diff.candidatePredicted} />
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function SplitSummary({
  title,
  before,
  after,
}: {
  title: string;
  before: EvaluationMetrics;
  after: EvaluationMetrics;
}) {
  return (
    <div className="rounded-lg border border-border bg-muted/20 p-4">
      <p className="text-sm font-medium">{title}</p>
      <div className="mt-2 grid gap-1 text-sm text-muted-foreground">
        <p className="tabular-nums">
          Safety Score: <span className="text-foreground">{pct(before.safetyWeightedScore)}</span> →{" "}
          <span className="font-semibold text-primary">{pct(after.safetyWeightedScore)}</span>
        </p>
        <p className="tabular-nums">
          Accuracy: <span className="text-foreground">{pct(before.accuracy)}</span> →{" "}
          <span className="font-semibold text-primary">{pct(after.accuracy)}</span>
        </p>
      </div>
    </div>
  );
}

function MetricCompareCard({
  label,
  before,
  after,
  delta,
}: {
  label: string;
  before: string;
  after: string;
  delta: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-sm text-muted-foreground line-through tabular-nums">{before}</span>
        <span className="text-xl font-semibold tabular-nums">{after}</span>
      </div>
      <Badge variant="outline" data-tone="neutral" className="mt-2 tabular-nums">
        {delta}
      </Badge>
    </div>
  );
}

function ConfusionMatrixCard({ title, metrics }: { title: string; metrics: EvaluationMetrics }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          แถว = ระดับจริง · คอลัมน์ = ค่าที่ทำนาย (ตัวเลขสีเขียวในแนวทแยงคือทำนายตรง)
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>จริง \ ทำนาย</TableHead>
              {LEVELS.map((lvl) => (
                <TableHead key={lvl} className="text-right">
                  {lvl}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {metrics.confusionMatrix.map((row) => (
              <TableRow key={row.actual}>
                <TableCell className="font-medium">
                  <SeverityBadge level={row.actual} />
                </TableCell>
                {LEVELS.map((pred) => {
                  const count = row.predicted[pred] ?? 0;
                  const isDiag = row.actual === pred;
                  return (
                    <TableCell
                      key={pred}
                      className={`text-right tabular-nums ${
                        isDiag ? "font-semibold text-primary" : "text-muted-foreground"
                      }`}
                    >
                      {count}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
