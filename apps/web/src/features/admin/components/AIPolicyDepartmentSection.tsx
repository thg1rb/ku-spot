"use client";

import { Building2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
    <div className="grid gap-3 border-t border-border/70 pt-4">
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-medium text-foreground">
            <Building2 size={16} className="text-primary" aria-hidden="true" />
            การแนะนำหน่วยงานรับผิดชอบโดย AI (Department Recommendation)
          </p>
          <Badge variant="outline" data-tone="brand">
            บังคับ · มีค่าเริ่มต้น
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          กำหนดเกณฑ์เมื่อ AI แนะนำหน่วยงานรับผิดชอบในขั้นตอนวิเคราะห์และสรุปเรื่อง
          (ไม่มีผลต่อการคำนวณคะแนนความรุนแรง)
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="dept-min-confidence">
              ความมั่นใจขั้นต่ำของหน่วยงานรอง (Min Confidence)
            </FieldLabel>
            <span className="text-xs font-medium tabular-nums text-muted-foreground">
              {minConf.toFixed(2)}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <input
              aria-label="แถบปรับความมั่นใจขั้นต่ำของหน่วยงานรอง"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={minConf}
              onChange={(e) =>
                onDraftChange({ ...draft, departmentMinConfidence: Number(e.target.value) })
              }
              className="w-full accent-primary"
            />
            <Input
              id="dept-min-confidence"
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={minConf}
              onChange={(e) =>
                onDraftChange({ ...draft, departmentMinConfidence: Number(e.target.value) })
              }
              className="w-20 tabular-nums"
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            ค่า 0.00–1.00 (ค่าเริ่มต้น 0.45): คัดกรองหน่วยงานอันดับ 2 เป็นต้นไปที่มีความมั่นใจต่ำกว่าเกณฑ์
            โดยระบบจะเก็บหน่วยงานอันดับ 1 ไว้เสมอ
          </p>
        </Field>

        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="max-recommended-depts">
              จำนวนหน่วยงานที่แนะนำสูงสุด (Max Departments)
            </FieldLabel>
            <span className="text-xs font-medium tabular-nums text-muted-foreground">
              {maxDepts} หน่วยงาน
            </span>
          </div>
          <Input
            id="max-recommended-depts"
            type="number"
            min={1}
            max={10}
            step={1}
            value={maxDepts}
            onChange={(e) =>
              onDraftChange({
                ...draft,
                maxRecommendedDepartments: Math.trunc(Number(e.target.value)),
              })
            }
            className="w-28 tabular-nums"
          />
          <p className="text-[11px] text-muted-foreground">
            กำหนดได้ 1–10 หน่วยงาน (ค่าเริ่มต้น 3): จำกัดจำนวนหน่วยงานสูงสุดที่ AI แนะนำต่อ 1 รายงานหรือเรื่อง
          </p>
        </Field>
      </div>
    </div>
  );
}
