"use client";

import { SeverityBadge, severityLabels } from "@/components/shared/Badges";
import { Choice, labelOptions, namedOptions } from "@/components/shared/Controls";
import { TextField } from "@/components/shared/FormControls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
import { isSeverity, sameDepartmentSelection } from "@/lib/domain/validation";
import type { Category, Department, Severity } from "@/types/domain";
import type { ReviewerAIRun } from "./AIRecommendationStrip";
import { ReviewDepartmentPicker } from "./ReviewDepartmentPicker";

export type ReviewedReportFields = {
  reportTitle: string;
  categoryId: string;
  severity: Severity | "";
  departmentIds: string[];
};

export function hasUsableAISuggestions(
  run: ReviewerAIRun | null | undefined,
  categories: Category[],
  departments: Department[],
) {
  if (!run || run.isOutdated || run.status !== "COMPLETED") return false;
  const hasActiveCategory = categories.some(
    (item) => item.id === run.suggestedCategoryId && item.isActive,
  );
  const hasActiveDepartment = run.recommendedDepartmentIds.some((id) =>
    departments.some((dept) => dept.id === id && dept.isActive),
  );
  return Boolean(hasActiveCategory || run.suggestedSeverity || hasActiveDepartment);
}

export function hasAIOverrides(
  fields: ReviewedReportFields,
  run: ReviewerAIRun | null | undefined,
  categories: Category[],
  departments: Department[],
) {
  if (!run || run.isOutdated || run.status !== "COMPLETED") return false;
  const activeDepartments = departments.filter((item) => item.isActive);
  const originalCategory = categories.find((item) => item.id === run.suggestedCategoryId);
  const categoryChanged =
    fields.categoryId !== (originalCategory?.isActive ? originalCategory.id : "");
  const severityChanged = fields.severity !== (run.suggestedSeverity ?? "");
  const departmentsChanged = !sameDepartmentSelection(
    fields.departmentIds,
    run.recommendedDepartmentIds.filter((id) => activeDepartments.some((item) => item.id === id)),
  );
  return categoryChanged || severityChanged || departmentsChanged;
}

function OverrideBadge({ changed }: { changed: boolean }) {
  return (
    <div aria-live="polite" className="justify-self-start empty:hidden">
      {changed && (
        <Badge variant="outline" data-tone="neutral">
          ปรับแก้จาก AI
        </Badge>
      )}
    </div>
  );
}

export function ReportClassificationFields({
  run,
  fields,
  categories,
  departments,
  disabled,
  reportTitleHint = "ใช้แสดงเป็นชื่อรายงานย่อยภายใต้เรื่องนี้",
  onChange,
}: {
  run?: ReviewerAIRun | null;
  fields: ReviewedReportFields;
  categories: Category[];
  departments: Department[];
  disabled: boolean;
  reportTitleHint?: string;
  onChange: (patch: Partial<ReviewedReportFields>) => void;
}) {
  const completed = run && !run.isOutdated && run.status === "COMPLETED" ? run : undefined;
  const activeCategories = categories.filter((item) => item.isActive);
  const activeDepartments = departments.filter((item) => item.isActive);
  const recommendedNames = completed?.recommendedDepartmentIds
    .map((id) => departments.find((item) => item.id === id)?.name)
    .filter(Boolean)
    .join(" · ");

  const changed = {
    severity: !!completed && fields.severity !== (completed.suggestedSeverity ?? ""),
    departments:
      !!completed &&
      !sameDepartmentSelection(
        fields.departmentIds,
        completed.recommendedDepartmentIds.filter((id) =>
          activeDepartments.some((item) => item.id === id),
        ),
      ),
  };

  return (
    <FieldGroup className="gap-3.5">
      <div className="grid min-w-0 gap-3.5 sm:grid-cols-2">
        <ClassificationCategory
          {...{ fields, categories, activeCategories, completed, disabled, onChange }}
        />
        <ClassificationSeverity
          {...{ fields, completed, disabled, onChange }}
          changed={changed.severity}
        />
      </div>

      <div className="grid min-w-0 gap-1.5">
        <ReviewDepartmentPicker
          label="หน่วยงานที่รับผิดชอบ"
          options={activeDepartments}
          selected={fields.departmentIds}
          disabled={disabled}
          onChange={(departmentIds) => onChange({ departmentIds })}
        />
        <OverrideBadge changed={changed.departments} />
        {completed && (
          <p className="text-xs text-muted-foreground wrap-anywhere">
            AI แนะนำ · {recommendedNames || "ไม่มีหน่วยงานที่แนะนำ"}
          </p>
        )}
      </div>

      <Separator />

      <div className="grid min-w-0 gap-1">
        <TextField
          label="ชื่อรายงานที่ยืนยัน"
          required
          value={fields.reportTitle}
          disabled={disabled}
          onChange={(reportTitle) => onChange({ reportTitle })}
        />
        <p className="text-xs text-muted-foreground">{reportTitleHint}</p>
      </div>
    </FieldGroup>
  );
}

function ClassificationCategory({
  fields,
  categories,
  activeCategories,
  completed,
  disabled,
  onChange,
}: {
  fields: ReviewedReportFields;
  categories: Category[];
  activeCategories: Category[];
  completed: ReviewerAIRun | undefined;
  disabled: boolean;
  onChange: (patch: Partial<ReviewedReportFields>) => void;
}) {
  const originalCategory = categories.find((item) => item.id === completed?.suggestedCategoryId);
  const alternative = activeCategories.find((item) => item.id === completed?.alternativeCategoryId);
  const changed =
    !!completed && fields.categoryId !== (originalCategory?.isActive ? originalCategory.id : "");
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <Choice
        label="ประเภทปัญหา"
        searchable
        searchPlaceholder="ค้นหาประเภทปัญหา…"
        value={fields.categoryId}
        options={namedOptions(activeCategories)}
        disabled={disabled}
        onChange={(categoryId) => onChange({ categoryId })}
      />
      <OverrideBadge changed={changed} />
      {completed?.categoryConfidence != null && (
        <p className="text-xs text-muted-foreground wrap-anywhere">
          AI แนะนำ{changed && originalCategory ? ` · ${originalCategory.name}` : ""} · ความมั่นใจ{" "}
          <span className="font-mono tabular-nums">{completed.categoryConfidence}%</span>
        </p>
      )}
      {alternative && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="justify-self-start text-start"
          disabled={disabled || fields.categoryId === alternative.id}
          onClick={() => onChange({ categoryId: alternative.id })}
        >
          ใช้ทางเลือก: {alternative.name}
        </Button>
      )}
    </div>
  );
}

function ClassificationSeverity({
  fields,
  completed,
  disabled,
  onChange,
  changed,
}: {
  fields: ReviewedReportFields;
  completed: ReviewerAIRun | undefined;
  disabled: boolean;
  onChange: (patch: Partial<ReviewedReportFields>) => void;
  changed: boolean;
}) {
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <Choice
        label="ความรุนแรง"
        value={fields.severity}
        options={labelOptions(severityLabels)}
        disabled={disabled}
        onChange={(value) => {
          if (isSeverity(value)) onChange({ severity: value });
        }}
      />
      <OverrideBadge changed={changed} />
      {completed?.suggestedSeverity && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <SeverityBadge level={completed.suggestedSeverity} />
          {completed.severityRationale && (
            <span className="wrap-anywhere">{completed.severityRationale}</span>
          )}
        </div>
      )}
    </div>
  );
}
