"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { getPublicMasterData } from "@/lib/api/masterdata";
import { mergeTickets, type ReviewerTicketSummary } from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { completeSeverityFactors } from "@/lib/domain/severity";
import { exceedsLength, reviewerErrorMessage } from "../liveReviewer";

import { useMergeSlots, type MergePrefillInput } from "./useMergeSlots";
import { useMergeForm, type MergeFormState } from "./useMergeForm";
import { isPairConflictError, useMergePreview } from "./useMergePreview";

export function useMergeWorkspace(input: MergePrefillInput) {
  const [submitError, setSubmitError] = useState("");
  const clearSubmitError = () => setSubmitError("");
  const master = useApiResource(getPublicMasterData);
  const masterData = master.result.status === "ready" ? master.result.value : undefined;
  const slots = useMergeSlots(input, clearSubmitError);
  const { source, target, swapPair, prefillError, pairConflictError } = slots;
  const pairKey = source && target && source.id !== target.id ? `${source.id}:${target.id}` : "";
  const readyPair = Boolean(pairKey && masterData);

  const metadata = useMergeForm(source, target, masterData, pairKey, clearSubmitError);
  const { currentPreview, blockingPreviewError, retryPreview } = useMergePreview({
    ...slots,
    pairKey,
    readyPair,
    masterData,
    acceptPreview: metadata.acceptPreview,
  });
  const { busy, requestConfirmation, confirmation } = useMergeConfirmation(
    source,
    target,
    metadata.form,
    setSubmitError,
    slots.handlePairConflict,
  );

  return {
    source,
    target,
    swapPair,
    busy,
    prefillError,
    pairConflictError,
    master,
    slots,
    targetPanel: {
      ...metadata,
      readyPair,
      currentPreview,
      busy,
      retryPreview,
      target,
      submitError,
      source,
      submitDisabled:
        busy || blockingPreviewError || !completeSeverityFactors(metadata.form.severityFactors),
      aiFactors:
        currentPreview.status === "ready"
          ? currentPreview.data?.severityDetails.factors
          : undefined,
      requestConfirmation,
    },
    confirmation: {
      ...confirmation,
      source,
      target,
      willAutoResolveTarget: metadata.willAutoResolveTarget,
    },
  };
}

function useMergeConfirmation(
  source: ReviewerTicketSummary | undefined,
  target: ReviewerTicketSummary | undefined,
  form: MergeFormState,
  setSubmitError: (message: string) => void,
  handlePairConflict: ReturnType<typeof useMergeSlots>["handlePairConflict"],
) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  function validateBeforeConfirm() {
    setSubmitError("");
    if (!source || !target || source.id === target.id) {
      setSubmitError("กรุณาเลือกเคสต้นทางและเคสปลายทางให้ครบ 2 เคสที่แตกต่างกัน");
      return false;
    }
    if (!form.title.trim() || !form.summary.trim()) {
      setSubmitError("กรุณากรอกชื่อเคสและสรุปปัญหาหลังรวม");
      return false;
    }
    if (exceedsLength(form.title, 200) || exceedsLength(form.summary, 5000)) {
      setSubmitError("ชื่อเรื่องต้องไม่เกิน 200 ตัวอักษร และสรุปปัญหาต้องไม่เกิน 5,000 ตัวอักษร");
      return false;
    }
    if (
      !form.categoryId ||
      !completeSeverityFactors(form.severityFactors) ||
      form.departmentIds.length === 0
    ) {
      setSubmitError("กรุณาเลือกประเภทปัญหา ความรุนแรง และหน่วยงานที่รับผิดชอบอย่างน้อย 1 แห่ง");
      return false;
    }
    return true;
  }

  async function executeMerge() {
    if (
      busy ||
      writing.current ||
      !source ||
      !target ||
      !completeSeverityFactors(form.severityFactors)
    )
      return;
    writing.current = true;
    setBusy(true);
    setConfirmOpen(false);
    setSubmitError("");
    try {
      const result = await mergeTickets({
        sourceTicketId: source.id,
        targetTicketId: target.id,
        title: form.title.trim(),
        summary: form.summary.trim(),
        categoryId: form.categoryId,
        severityFactors: form.severityFactors,
        departmentIds: form.departmentIds,
      });
      toast.success(`รวม ${result.sourceTicketNumber} เข้ากับ ${result.targetTicketNumber} แล้ว`);
      router.push(`/reviewer/tickets/${result.targetTicketNumber}`);
    } catch (cause) {
      setSubmitError(reviewerErrorMessage(cause));
      if (isPairConflictError(cause)) {
        handlePairConflict(cause, source, target);
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function requestConfirmation() {
    if (validateBeforeConfirm()) setConfirmOpen(true);
  }

  return { busy, requestConfirmation, confirmation: { confirmOpen, setConfirmOpen, executeMerge } };
}
