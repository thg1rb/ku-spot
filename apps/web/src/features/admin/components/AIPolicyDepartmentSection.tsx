"use client";

import { Building2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { SeverityPolicy } from "@/lib/api/aiPolicy";

export function AIPolicyDepartmentSection({
  draft,
  onDraftChange,
}: {
  draft: SeverityPolicy;
  onDraftChange: (next: SeverityPolicy) => void;
}) {
  const minConf = draft.departmentMinConfidence ?? 0.45;
  const maxDepts = draft.maxRecommendedDepartments ?? 3;

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Building2 size={18} className="text-primary" aria-hidden="true" />
              3. การแนะนำหน่วยงานรับผิดชอบโดย AI (Department Recommendation)
            </CardTitle>
            <CardDescription>
              กำหนดเกณฑ์การคัดเลือกหน่วยงานรับผิดชอบในขั้นตอนวิเคราะห์และสรุปเรื่อง
              (ไม่มีผลต่อการคำนวณคะแนนความรุนแรง)
            </CardDescription>
          </div>
          <Badge variant="outline" data-tone="brand">
            บังคับ · มีค่าเริ่มต้น
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="grid gap-4 sm:grid-cols-2">
        <MinConfidenceField
          value={minConf}
          onChange={(val) => onDraftChange({ ...draft, departmentMinConfidence: val })}
        />
        <MaxDepartmentsField
          value={maxDepts}
          onChange={(val) => onDraftChange({ ...draft, maxRecommendedDepartments: val })}
        />
      </CardContent>
    </Card>
  );
}

function MinConfidenceField({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <Field className="rounded-lg border border-border p-3.5">
      <div className="flex items-center justify-between gap-2">
        <FieldLabel htmlFor="dept-min-confidence">
          ความมั่นใจขั้นต่ำของหน่วยงานรอง (Min Confidence)
        </FieldLabel>
        <Badge variant="outline" data-tone="brand" className="tabular-nums">
          {value.toFixed(2)}
        </Badge>
      </div>
      <div className="flex items-center gap-3">
        <input
          aria-label="แถบปรับความมั่นใจขั้นต่ำของหน่วยงานรอง"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={value}
          style={
            {
              "--range-progress": `${(Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0) * 100}%`,
            } as React.CSSProperties
          }
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-2 w-full cursor-pointer accent-primary"
        />
        <Input
          id="dept-min-confidence"
          type="number"
          min={0}
          max={1}
          step={0.05}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-20 shrink-0 tabular-nums"
        />
      </div>
      <p className="text-xs text-muted-foreground">
        ช่วง 0.00–1.00 (ค่าเริ่มต้น 0.45): คัดกรองหน่วยงานอันดับ 2 เป็นต้นไปที่มีความมั่นใจต่ำกว่าเกณฑ์
        โดยระบบจะเก็บหน่วยงานอันดับ 1 ไว้เสมอ
      </p>
    </Field>
  );
}

function MaxDepartmentsField({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <Field className="rounded-lg border border-border p-3.5">
      <div className="flex items-center justify-between gap-2">
        <FieldLabel htmlFor="max-recommended-depts">
          จำนวนหน่วยงานที่แนะนำสูงสุด (Max Departments)
        </FieldLabel>
        <Badge variant="outline" data-tone="brand" className="tabular-nums">
          {value} หน่วยงาน
        </Badge>
      </div>
      <Input
        id="max-recommended-depts"
        type="number"
        min={1}
        max={10}
        step={1}
        value={value}
        onChange={(e) => onChange(Math.trunc(Number(e.target.value)))}
        className="w-28 tabular-nums"
      />
      <p className="text-xs text-muted-foreground">
        กำหนดได้ 1–10 หน่วยงาน (ค่าเริ่มต้น 3): จำกัดจำนวนหน่วยงานสูงสุดที่ AI แนะนำต่อ 1 รายงานหรือเรื่อง
      </p>
    </Field>
  );
}
