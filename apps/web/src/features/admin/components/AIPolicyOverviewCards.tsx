"use client";

import { RotateCcw, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ActionLabel } from "@/components/shared/ActionFeedback";
import type { AIPolicyRecord, AIPolicyState } from "@/lib/api/aiPolicy";

const PENALTY_MODES = [
  { label: "สมดุล (2x)", value: 2 },
  { label: "เข้มงวด (แนะนำ · 3x)", value: 3 },
  { label: "เข้มงวดมาก (4x)", value: 4 },
];

export function OptimizePolicyCard({
  state,
  penalty,
  pending,
  onPenaltyChange,
  onOptimize,
}: {
  state: AIPolicyState;
  penalty: number;
  pending: boolean;
  onPenaltyChange: (value: number) => void;
  onOptimize: () => void;
}) {
  const canOptimize = state.confirmedSampleCount >= state.minOptimizeSamples;
  return (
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
                  onClick={() => onPenaltyChange(mode.value)}
                >
                  {mode.label}
                </Button>
              ))}
            </div>
          </div>

          <Button type="button" disabled={pending || !canOptimize} onClick={onOptimize}>
            <Sparkles size={16} aria-hidden="true" />
            <ActionLabel pending={pending}>หาค่าที่เหมาะสมอัตโนมัติ</ActionLabel>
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
  );
}

export function PolicyHistoryCard({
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
