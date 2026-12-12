"use client";

import { Field, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import type { SeverityPolicy } from "@/lib/api/aiPolicy";

type RubricKey = "low" | "medium" | "high" | "critical";

const RUBRIC_FIELDS: { key: RubricKey; label: string; placeholder: string }[] = [
  {
    key: "low",
    label: "เกณฑ์ระดับ LOW",
    placeholder: "เช่น ปัญหาเล็กน้อย ไม่กระทบความปลอดภัยหรือการใช้งานหลัก",
  },
  {
    key: "medium",
    label: "เกณฑ์ระดับ MEDIUM",
    placeholder: "เช่น กระทบการใช้งานบางส่วน แต่ยังใช้งานต่อได้และไม่เร่งด่วน",
  },
  {
    key: "high",
    label: "เกณฑ์ระดับ HIGH",
    placeholder: "เช่น กระทบอาคารหลักหรือผู้ใช้จำนวนมาก ต้องเร่งแก้ไข",
  },
  {
    key: "critical",
    label: "เกณฑ์ระดับ CRITICAL",
    placeholder: "เช่น อันตรายต่อชีวิต ไฟไหม้ ไฟรั่ว หรือระบบสำคัญล่มทั้งหมด",
  },
];

export function AIPolicyRubricSection({
  draft,
  onDraftChange,
}: {
  draft: SeverityPolicy;
  onDraftChange: (next: SeverityPolicy) => void;
}) {
  const rubric = draft.rubric ?? {};

  const updateField = (key: RubricKey, value: string) => {
    onDraftChange({
      ...draft,
      rubric: {
        ...rubric,
        [key]: value,
      },
    });
  };

  return (
    <div className="grid gap-3 border-t border-border/70 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-foreground">
          คำอธิบายเกณฑ์ระดับความรุนแรงสำหรับ AI (Severity Rubric · ไม่บังคับ)
        </p>
        <span className="text-xs text-muted-foreground">สูงสุด 400 ตัวอักษรต่อระดับ</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {RUBRIC_FIELDS.map(({ key, label, placeholder }) => {
          const val = rubric[key] ?? "";
          return (
            <Field key={key}>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor={`rubric-${key}`}>{label}</FieldLabel>
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {val.length}/400
                </span>
              </div>
              <Textarea
                id={`rubric-${key}`}
                rows={2}
                maxLength={400}
                value={val}
                placeholder={placeholder}
                onChange={(e) => updateField(key, e.target.value)}
              />
            </Field>
          );
        })}
      </div>
    </div>
  );
}
