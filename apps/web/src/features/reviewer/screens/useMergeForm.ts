"use client";

import { useMemo, useState } from "react";
import { type PublicMasterData } from "@/lib/api/masterdata";
import { type MergeTicketsPreview, type ReviewerTicketSummary } from "@/lib/api/reviewer";
import { isSeverity } from "@/lib/domain/validation";
import type { Severity } from "@/types/domain";

export type MergeFormState = {
  title: string;
  summary: string;
  categoryId: string;
  severity: Severity | "";
  departmentIds: string[];
};

function initialFormFromTickets(
  source: ReviewerTicketSummary,
  target: ReviewerTicketSummary,
  master: PublicMasterData,
): MergeFormState {
  const activeCatIds = new Set(master.categories.filter((c) => c.isActive).map((c) => c.id));
  const activeDeptIds = new Set(master.departments.filter((d) => d.isActive).map((d) => d.id));
  const mergedDepts: string[] = [];
  for (const dept of [...target.departments, ...source.departments]) {
    if (activeDeptIds.has(dept.departmentId) && !mergedDepts.includes(dept.departmentId)) {
      mergedDepts.push(dept.departmentId);
    }
  }
  return {
    title: target.title,
    summary: target.summary,
    categoryId: activeCatIds.has(target.categoryId) ? target.categoryId : "",
    severity: target.severity,
    departmentIds: mergedDepts,
  };
}

function mapSuggestionToForm(
  suggestion: MergeTicketsPreview,
  src: ReviewerTicketSummary,
  tgt: ReviewerTicketSummary,
  masterInfo: PublicMasterData,
): MergeFormState {
  const activeCats = new Set(masterInfo.categories.filter((c) => c.isActive).map((c) => c.id));
  const activeDepts = new Set(masterInfo.departments.filter((d) => d.isActive).map((d) => d.id));
  const suggestedDepts = suggestion.recommendedDepartmentIds.filter((id) => activeDepts.has(id));
  const fallback = initialFormFromTickets(src, tgt, masterInfo);
  return {
    title: suggestion.suggestedTitle || fallback.title,
    summary: suggestion.suggestedSummary || fallback.summary,
    categoryId:
      suggestion.suggestedCategoryId && activeCats.has(suggestion.suggestedCategoryId)
        ? suggestion.suggestedCategoryId
        : fallback.categoryId,
    severity: isSeverity(suggestion.suggestedSeverity)
      ? suggestion.suggestedSeverity
      : fallback.severity,
    departmentIds: suggestedDepts.length ? suggestedDepts : fallback.departmentIds,
  };
}

export function useMergeForm(
  source: ReviewerTicketSummary | undefined,
  target: ReviewerTicketSummary | undefined,
  masterData: PublicMasterData | undefined,
  pairKey: string,
  clearSubmitError: () => void,
) {
  const [formEdit, setFormEdit] = useState<{
    pairKey: string;
    state: MergeFormState;
    dirty: boolean;
    aiApplied: boolean;
  }>();
  const baselineForm = useMemo<MergeFormState>(() => {
    if (!source || !target || !masterData) {
      return { title: "", summary: "", categoryId: "", severity: "", departmentIds: [] };
    }
    return initialFormFromTickets(source, target, masterData);
  }, [source, target, masterData]);

  const activeEdit = formEdit?.pairKey === pairKey ? formEdit : undefined;
  const form = activeEdit?.state ?? baselineForm;
  const dirty = activeEdit?.dirty ?? false;
  const aiApplied = activeEdit?.aiApplied ?? false;

  function applyAISuggestion(suggestion: MergeTicketsPreview) {
    if (!masterData || !source || !target || !pairKey) return;
    setFormEdit({
      pairKey,
      state: mapSuggestionToForm(suggestion, source, target, masterData),
      dirty: false,
      aiApplied: true,
    });
    clearSubmitError();
  }

  function updateForm(patch: Partial<MergeFormState>) {
    if (!pairKey) return;
    setFormEdit({
      pairKey,
      state: { ...form, ...patch },
      dirty: true,
      aiApplied: false,
    });
  }

  function resetToTargetBaseline() {
    if (!pairKey) return;
    setFormEdit({
      pairKey,
      state: baselineForm,
      dirty: true,
      aiApplied: false,
    });
    clearSubmitError();
  }

  const willAutoResolveTarget = useMemo(() => {
    if (!target || form.departmentIds.length === 0) return false;
    return form.departmentIds.every((id) =>
      target.departments.some((dept) => dept.departmentId === id && dept.isCompleted),
    );
  }, [target, form.departmentIds]);

  const activeCategories = useMemo(
    () => masterData?.categories.filter((c) => c.isActive) ?? [],
    [masterData],
  );
  const activeDepartments = useMemo(
    () => masterData?.departments.filter((d) => d.isActive) ?? [],
    [masterData],
  );

  return {
    form,
    dirty,
    aiApplied,
    applyAISuggestion,
    updateForm,
    resetToTargetBaseline,
    activeCategories,
    activeDepartments,
    willAutoResolveTarget,
    acceptPreview: (
      previewPairKey: string,
      data: MergeTicketsPreview,
      src: ReviewerTicketSummary,
      tgt: ReviewerTicketSummary,
      md: PublicMasterData,
    ) => {
      setFormEdit((prev) =>
        prev?.pairKey === previewPairKey && prev.dirty
          ? prev
          : {
              pairKey: previewPairKey,
              state: mapSuggestionToForm(data, src, tgt, md),
              dirty: false,
              aiApplied: true,
            },
      );
    },
  };
}
