"use client";

import { FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { FactorScoreGuide, SeverityFactorGuide, SeverityPolicy } from "@/lib/api/aiPolicy";

type FactorKey = keyof SeverityFactorGuide;
type ScoreKey = keyof FactorScoreGuide;

const SCORE_LEVELS: { key: ScoreKey; label: string }[] = [
  { key: "0", label: "คะแนน 0 (ไม่มี / เล็กน้อยที่สุด)" },
  { key: "1", label: "คะแนน 1 (ต่ำ)" },
  { key: "2", label: "คะแนน 2 (ปานกลาง–สูง)" },
  { key: "3", label: "คะแนน 3 (สูงสุด)" },
];

const FACTOR_CONFIG: {
  key: FactorKey;
  label: string;
  placeholders: Record<ScoreKey, string>;
}[] = [
  {
    key: "safetyRisk",
    label: "ความเสี่ยงด้านความปลอดภัย (Safety Risk)",
    placeholders: {
      "0": "ไม่มีความเสี่ยงอันตราย (ความชำรุดเล็กน้อยหรือความสวยงาม)",
      "1": "เสี่ยงเล็กน้อย (เช่น ทางเดินมืดบางจุด อุปกรณ์หลวมเล็กน้อย)",
      "2": "เสี่ยงบาดเจ็บหรือทรัพย์สินเสียหายรุนแรง (เช่น พื้นลื่นน้ำขัง ฝาท่อเผยอ ลิฟต์ค้าง)",
      "3": "อันตรายร้ายแรงต่อชีวิต/ทรัพย์สินโดยตรงทันที (เช่น ไฟฟ้าลัดวงจร/กลิ่นไหม้/ไฟรั่ว โครงสร้างเสี่ยงถล่ม น้ำท่วมอุปกรณ์ไฟฟ้า)",
    },
  },
  {
    key: "operationalImpact",
    label: "ผลกระทบต่อการใช้งาน (Operational Impact)",
    placeholders: {
      "0": "ไม่กระทบการใช้งานหลัก",
      "1": "กระทบความสะดวกบางส่วน แต่ยังมีทางเลือกทดแทน",
      "2": "กระทบการใช้งานหลักของห้องหรือโซนนั้นอย่างชัดเจน",
      "3": "ระบบหรือพื้นที่ส่วนกลางหลักใช้งานไม่ได้เลย (เช่น น้ำไม่ไหลทั้งอาคาร อินเทอร์เน็ตล่มทั้งอาคาร ลิฟต์ใช้ไม่ได้)",
    },
  },
  {
    key: "affectedScope",
    label: "ขอบเขตผู้ได้รับผลกระทบ (Affected Scope)",
    placeholders: {
      "0": "จุดเดียวหรืออุปกรณ์ชิ้นเดียว",
      "1": "ห้องเดียวหรือกลุ่มผู้ใช้ย่อย",
      "2": "ทั้งชั้นหรือหลายห้อง",
      "3": "ทั้งอาคาร พื้นที่ส่วนกลางขนาดใหญ่ หรือทางสัญจรหลัก",
    },
  },
  {
    key: "urgency",
    label: "ความเร่งด่วน (Urgency)",
    placeholders: {
      "0": "รอแก้ไขตามรอบบำรุงรักษาปกติได้",
      "1": "ควรแก้ไขภายในไม่กี่วัน",
      "2": "ควรแก้ไขภายในวันเดียวกัน",
      "3": "ต้องรับทราบหรือกั้นพื้นที่ทันที (กำลังลุกลามหรือเสี่ยงเกิดอุบัติเหตุตลอดเวลา)",
    },
  },
];

function countCustomScores(guide?: FactorScoreGuide): number {
  if (!guide) return 0;
  return SCORE_LEVELS.filter(({ key }) => (guide[key] ?? "").trim().length > 0).length;
}

function FactorScoreFields({
  factor,
  scores,
  onChange,
}: {
  factor: (typeof FACTOR_CONFIG)[number];
  scores: FactorScoreGuide;
  onChange: (scoreKey: ScoreKey, value: string) => void;
}) {
  return (
    <div className="grid gap-4 pt-2 sm:grid-cols-2">
      {SCORE_LEVELS.map(({ key, label }) => {
        const val = scores[key] ?? "";
        return (
          <Field key={`${factor.key}-${key}`}>
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor={`factor-${factor.key}-${key}`}>{label}</FieldLabel>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {val.length}/400
              </span>
            </div>
            <Textarea
              id={`factor-${factor.key}-${key}`}
              rows={2}
              maxLength={400}
              value={val}
              placeholder={factor.placeholders[key]}
              onChange={(e) => onChange(key, e.target.value)}
            />
          </Field>
        );
      })}
    </div>
  );
}

export function AIPolicyFactorGuideSection({
  draft,
  onDraftChange,
}: {
  draft: SeverityPolicy;
  onDraftChange: (next: SeverityPolicy) => void;
}) {
  const factorGuide = draft.factorGuide ?? {};

  const updateScore = (factorKey: FactorKey, scoreKey: ScoreKey, value: string) => {
    const currentFactor = factorGuide[factorKey] ?? {};
    onDraftChange({
      ...draft,
      factorGuide: {
        ...factorGuide,
        [factorKey]: {
          ...currentFactor,
          [scoreKey]: value,
        },
      },
    });
  };

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <FileText size={18} className="text-primary" aria-hidden="true" />
              2. คำอธิบายเกณฑ์ปัจจัยย่อย 4 ด้านสำหรับ AI (Severity Factor Guide)
            </CardTitle>
            <CardDescription>
              กำหนดคำอธิบายคะแนน 0–3 ของแต่ละปัจจัยที่ AI ใช้ประเมินโดยตรง (หากเว้นว่าง
              ระบบจะใช้เกณฑ์มาตรฐานของมหาวิทยาลัย · สูงสุด 400 ตัวอักษรต่อระดับ)
            </CardDescription>
          </div>
          <Badge variant="outline">ไม่บังคับ (Optional)</Badge>
        </div>
      </CardHeader>

      <CardContent>
        <Tabs defaultValue="safetyRisk" className="gap-3">
          <TabsList aria-label="เลือกปัจจัยความรุนแรง">
            {FACTOR_CONFIG.map(({ key, label }) => {
              const customCount = countCustomScores(factorGuide[key]);
              return (
                <TabsTrigger
                  key={key}
                  value={key}
                  count={customCount > 0 ? customCount : undefined}
                >
                  {label}
                </TabsTrigger>
              );
            })}
          </TabsList>
          {FACTOR_CONFIG.map((factor) => (
            <TabsContent key={factor.key} value={factor.key}>
              <FactorScoreFields
                factor={factor}
                scores={factorGuide[factor.key] ?? {}}
                onChange={(scoreKey, value) => updateScore(factor.key, scoreKey, value)}
              />
            </TabsContent>
          ))}
        </Tabs>
      </CardContent>
    </Card>
  );
}
