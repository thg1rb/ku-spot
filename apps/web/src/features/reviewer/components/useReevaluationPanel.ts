"use client";

import { type PartialSeverityFactors } from "@/lib/domain/severity";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { namedOptions } from "@/components/shared/Controls";
import {
  applyTicketReevaluation,
  triggerTicketReevaluation,
  type ApplyTicketReevaluationInput,
} from "@/lib/api/reviewer";
import { exceedsLength, reviewerErrorIs, reviewerErrorMessage } from "../liveReviewer";

import type { ReevaluationProps } from "./TicketReevaluationPanel";

export function useReevaluationPanel({ ticket, departments, disabled, reload }: ReevaluationProps) {
  const headingId = useId();
  const run = ticket.pendingReevaluation;
  const currentDeptIds = ticket.departments.map((item) => item.departmentId);
  const recommendedDeptIds = run?.recommendedDepartmentIds ?? [];
  const initialSuggestedDepts = recommendedDeptIds.length ? recommendedDeptIds : currentDeptIds;

  const fields = useReevaluationFields(ticket, run, initialSuggestedDepts);
  const [pendingConfirm, setPendingConfirm] = useState<ApplyTicketReevaluationInput | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);

  const { deptName, deptOptions } = reevaluationDepartments(
    ticket,
    departments,
    fields.selectedDepts,
  );
  function willAutoResolve(targetDepts: string[]) {
    return (
      targetDepts.length > 0 &&
      targetDepts.every((id) =>
        ticket.departments.some((item) => item.departmentId === id && item.isCompleted),
      )
    );
  }

  async function runMutation(work: () => Promise<void>) {
    if (disabled || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (cause) {
      if (
        reviewerErrorIs(cause, "STALE_REEVALUATION") ||
        reviewerErrorIs(cause, "TICKET_IS_FINAL")
      ) {
        toast.error(reviewerErrorMessage(cause));
        reload();
      }
      setError(reviewerErrorMessage(cause));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function runReanalyze() {
    return runMutation(async () => {
      await triggerTicketReevaluation(ticket.id);
      toast.success("ส่งคำขอให้ AI วิเคราะห์เรื่องใหม่แล้ว");
      reload();
    });
  }

  function submitDecision(input: ApplyTicketReevaluationInput, confirmed = false) {
    if (!run || disabled || writing.current) return;
    setError("");
    if (input.action === "apply") {
      const failure = validateReevaluation(ticket, run, input, initialSuggestedDepts);
      if (failure) {
        setError(failure);
        return;
      }
      const nextDepts = input.departmentIds ?? initialSuggestedDepts;
      if (!confirmed && willAutoResolve(nextDepts)) {
        setPendingConfirm(input);
        return;
      }
    }

    return runMutation(async () => {
      const result = await applyTicketReevaluation(ticket.id, run.id, input);
      if (input.action === "dismiss") {
        toast.success("คงข้อมูลเรื่องเดิมไว้แล้ว");
      } else {
        toast.success(
          result.status === "RESOLVED"
            ? "อัปเดตข้อมูลเรื่องแล้ว และระบบปิดเรื่องเป็นแก้ไขเสร็จแล้ว"
            : "อัปเดตข้อมูลเรื่องตามข้อเสนอแนะแล้ว",
        );
      }
      reload();
    });
  }

  const suggestedDeptList = initialSuggestedDepts.map(deptName).join(" · ");
  const currentDeptList = currentDeptIds.map(deptName).join(" · ");
  const departmentsChanged = haveDepartmentSetsChanged(currentDeptIds, initialSuggestedDepts);

  return {
    headingId,
    run,
    ...fields,
    pendingConfirm,
    setPendingConfirm,
    error,
    busy,
    deptOptions,
    runReanalyze,
    submitDecision,
    suggestedDeptList,
    currentDeptList,
    departmentsChanged,
  };
}

function haveDepartmentSetsChanged(currentIds: string[], suggestedIds: string[]) {
  const current = new Set(currentIds);
  const suggested = new Set(suggestedIds);
  return current.size !== suggested.size || [...suggested].some((id) => !current.has(id));
}

function validateReevaluation(
  ticket: ReevaluationProps["ticket"],
  run: NonNullable<ReevaluationProps["ticket"]["pendingReevaluation"]>,
  input: ApplyTicketReevaluationInput,
  initialSuggestedDepts: string[],
) {
  const nextTitle = (input.title ?? run.suggestedTitle ?? ticket.title).trim();
  const nextSummary = (input.summary ?? run.suggestedSummary ?? ticket.summary).trim();
  const nextDepts = input.departmentIds ?? initialSuggestedDepts;
  if (!nextTitle || !nextSummary) {
    return "กรุณากรอกชื่อเรื่องและสรุปปัญหา";
  }
  if (exceedsLength(nextTitle, 200) || exceedsLength(nextSummary, 5000)) {
    return "ชื่อเรื่องต้องไม่เกิน 200 ตัวอักษร และสรุปปัญหาต้องไม่เกิน 5,000 ตัวอักษร";
  }
  if (!nextDepts.length) {
    return "กรุณาเลือกหน่วยงานอย่างน้อย 1 แห่ง";
  }
  return "";
}

function reevaluationDepartments(
  ticket: ReevaluationProps["ticket"],
  departments: ReevaluationProps["departments"],
  selectedDepts: string[],
) {
  const deptName = (id: string) =>
    departments.find((item) => item.id === id)?.name ??
    ticket.departments.find((item) => item.departmentId === id)?.name ??
    "หน่วยงานอื่น (ไม่พร้อมใช้งาน)";

  const availableDepts = departments.filter(
    (item) => item.isActive || selectedDepts.includes(item.id),
  );
  const deptOptions = namedOptions([
    ...availableDepts,
    ...ticket.departments
      .filter(({ departmentId }) => !availableDepts.some(({ id }) => id === departmentId))
      .map(({ departmentId, name }) => ({ id: departmentId, name: name ?? departmentId })),
  ]);

  return { deptName, deptOptions };
}

function useReevaluationFields(
  ticket: ReevaluationProps["ticket"],
  run: ReevaluationProps["ticket"]["pendingReevaluation"],
  initialSuggestedDepts: string[],
) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(run?.suggestedTitle ?? ticket.title);
  const [summary, setSummary] = useState(run?.suggestedSummary ?? ticket.summary);
  const [severityFactors, setSeverityFactors] = useState<PartialSeverityFactors>(
    run?.severityDetails?.factors ?? {},
  );
  const [selectedDepts, setSelectedDepts] = useState<string[]>(initialSuggestedDepts);
  return {
    editing,
    setEditing,
    title,
    setTitle,
    summary,
    setSummary,
    severityFactors,
    setSeverityFactors,
    selectedDepts,
    setSelectedDepts,
  };
}
