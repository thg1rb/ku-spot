import { completeSeverityFactors, type PartialSeverityFactors } from "@/lib/domain/severity";
import { useCallback, useRef, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { getPublicMasterData } from "@/lib/api/masterdata";
import {
  getReviewerTicket,
  splitReviewerTicket,
  type SplitPreview,
  type ReviewerTicketDetail,
  type SplitTicketInput,
} from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { reviewerErrorIs, reviewerErrorMessage, validReviewerNumber } from "../liveReviewer";

import { isSplitSourceConflict, useSplitPreview } from "./useSplitPreview";

function useSplitFields() {
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [category, setCategory] = useState("");
  const [severityFactors, setSeverityFactors] = useState<PartialSeverityFactors>({});
  const [departments, setDepartments] = useState<string[]>([]);
  return {
    title,
    setTitle,
    summary,
    setSummary,
    category,
    setCategory,
    severityFactors,
    setSeverityFactors,
    departments,
    setDepartments,
  };
}

export function useSplitWorkspace(ticketNumber: string) {
  const router = useRouter();
  const { validNumber, resource, master, ticket, active } = useSplitSource(ticketNumber);
  const sourcePath = `/reviewer/tickets/${ticketNumber}`;

  const [selection, setSelection] = useState<string[]>([]);
  const [primary, setPrimary] = useState("");
  const fields = useSplitFields();
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const { reports, selected, primaryID, primaryReport, remainingCount } = splitSelection(
    ticket,
    selection,
    primary,
  );
  const { currentPreview, clearPreview, loadPreview } = useSplitPreview({
    ticket,
    selected,
    ready: resource.result.status === "ready",
    writing,
    resetSource,
    setError,
  });
  const target = splitTargetFields(
    master,
    fields,
    currentPreview,
    primaryID,
    active && resource.result.status === "ready",
  );
  const { references, valid } = target;

  function toggle(id: string) {
    clearPreview();
    setError("");
    const next = selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id];
    setSelection(next);
    setPrimary(next.includes(primaryID) ? primaryID : (next[0] ?? ""));
  }

  function resetSource() {
    setSelection([]);
    setPrimary("");
    resource.reload();
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { title, summary, category, severityFactors, departments } = fields;
    if (!ticket || !valid || !completeSeverityFactors(severityFactors) || busy || writing.current)
      return;
    await submitSplit(
      ticket.id,
      {
        reportIds: selected,
        primaryLocationReportId: primaryID,
        title: title.trim(),
        summary: summary.trim(),
        categoryId: category,
        severityFactors,
        departmentIds: departments,
      },
      {
        writing,
        clearPreview,
        setBusy,
        setError,
        router,
        sourcePath,
        resetSource,
        reloadMaster: master.reload,
      },
    );
  }

  return {
    validNumber,
    sourcePath,
    resource,
    ticket,
    active,
    reports,
    selected,
    remainingCount,
    valid,
    busy,
    error,
    submit,
    selector: { busy, selected, reports, primaryID, toggle, setPrimary },
    preview: {
      busy,
      isRefreshing: resource.isRefreshing,
      selectedCount: selected.length,
      currentPreview,
      suggestedCategory: target.suggestedCategory,
      suggestedDepartments: target.suggestedDepartments,
      references,
      loadPreview,
      applySuggestion: (data: SplitPreview) =>
        applySplitSuggestion(data, fields, target, writing.current),
    },
    target: { master, primaryReport, busy, ...fields, ...target },
  };
}

function splitTargetFields(
  master: ReturnType<typeof useApiResource<Awaited<ReturnType<typeof getPublicMasterData>>>>,
  { title, summary, severityFactors, category, departments }: ReturnType<typeof useSplitFields>,
  currentPreview: ReturnType<typeof useSplitPreview>["currentPreview"],
  primaryID: string,
  ready: boolean,
) {
  const references = master.result.status === "ready" ? master.result.value : undefined;
  const categories = references?.categories.filter((item) => item.isActive) ?? [];
  const activeDepartments = references?.departments.filter((item) => item.isActive) ?? [];
  const advice = currentPreview?.status === "ready" ? currentPreview.data : undefined;
  const suggestedCategory = categories.find((item) => item.id === advice?.suggestedCategoryId);
  const suggestedDepartments = activeDepartments.filter((item) =>
    advice?.recommendedDepartmentIds.includes(item.id),
  );
  const titleLength = Array.from(title.trim()).length;
  const summaryLength = Array.from(summary.trim()).length;
  const canSubmit = ready && !!primaryID;
  const valid =
    canSubmit &&
    validSplitFields(
      { titleLength, summaryLength, severityFactors, category, departments },
      categories,
      activeDepartments,
    );
  return {
    references,
    categories,
    activeDepartments,
    suggestedCategory,
    suggestedDepartments,
    aiFactors: advice?.severityDetails.factors,
    titleLength,
    summaryLength,
    valid,
  };
}

async function submitSplit(
  ticketID: string,
  input: SplitTicketInput,
  {
    writing,
    clearPreview,
    setBusy,
    setError,
    router,
    sourcePath,
    resetSource,
    reloadMaster,
  }: {
    writing: RefObject<boolean>;
    clearPreview: () => void;
    setBusy: (busy: boolean) => void;
    setError: (message: string) => void;
    router: ReturnType<typeof useRouter>;
    sourcePath: string;
    resetSource: () => void;
    reloadMaster: () => void;
  },
) {
  writing.current = true;
  clearPreview();
  setBusy(true);
  setError("");
  try {
    const result = await splitReviewerTicket(ticketID, input);
    toast.success(`สร้างเรื่อง ${result.newTicketNumber} แล้ว`, {
      action: { label: "กลับเรื่องเดิม", onClick: () => router.push(sourcePath) },
    });
    router.push(`/reviewer/tickets/${result.newTicketNumber}`);
  } catch (cause) {
    if (isSplitSourceConflict(cause)) resetSource();
    if (
      ["CATEGORY_UNAVAILABLE", "DEPARTMENT_UNAVAILABLE"].some((code) =>
        reviewerErrorIs(cause, code),
      )
    )
      reloadMaster();
    setError(reviewerErrorMessage(cause));
    setBusy(false);
  } finally {
    writing.current = false;
  }
}

function applySplitSuggestion(
  data: SplitPreview,
  fields: ReturnType<typeof useSplitFields>,
  { references, categories, activeDepartments }: ReturnType<typeof splitTargetFields>,
  writing: boolean,
) {
  if (!references || writing) return;
  fields.setTitle(data.suggestedTitle);
  fields.setSummary(data.suggestedSummary);
  fields.setSeverityFactors(data.severityDetails.factors);
  if (data.suggestedCategoryId && categories.some((item) => item.id === data.suggestedCategoryId)) {
    fields.setCategory(data.suggestedCategoryId);
  }
  const suggestedDepartments = data.recommendedDepartmentIds.filter((id) =>
    activeDepartments.some((item) => item.id === id),
  );
  if (suggestedDepartments.length > 0) fields.setDepartments(suggestedDepartments);
}

function validSplitFields(
  {
    titleLength,
    summaryLength,
    severityFactors,
    category,
    departments,
  }: Pick<ReturnType<typeof useSplitFields>, "severityFactors" | "category" | "departments"> & {
    titleLength: number;
    summaryLength: number;
  },
  categories: Awaited<ReturnType<typeof getPublicMasterData>>["categories"],
  activeDepartments: Awaited<ReturnType<typeof getPublicMasterData>>["departments"],
) {
  const hasValidText =
    titleLength > 0 && titleLength <= 200 && summaryLength > 0 && summaryLength <= 5000;
  const hasValidClassification =
    completeSeverityFactors(severityFactors) &&
    categories.some((item) => item.id === category) &&
    departments.length > 0 &&
    departments.every((id) => activeDepartments.some((item) => item.id === id));
  return hasValidText && hasValidClassification;
}

function splitSelection(
  ticket: ReviewerTicketDetail | undefined,
  selection: string[],
  primary: string,
) {
  const reports = ticket?.reports ?? [];
  const selected = selection
    .filter((id) => reports.some((item) => item.id === id))
    .slice(0, Math.max(0, reports.length - 1));
  const primaryID = selected.includes(primary) ? primary : (selected[0] ?? "");
  const primaryReport = reports.find((report) => report.id === primaryID);
  const remainingCount = reports.length - selected.length;
  return { reports, selected, primaryID, primaryReport, remainingCount };
}

function useSplitSource(ticketNumber: string) {
  const validNumber = validReviewerNumber(ticketNumber, "TKT");
  const resource = useApiResource(
    useCallback((signal: AbortSignal) => getReviewerTicket(ticketNumber, signal), [ticketNumber]),
    validNumber,
  );
  const master = useApiResource(getPublicMasterData, validNumber);
  const ticket =
    resource.result.status === "ready" ? resource.result.value : resource.previousValue;
  const active = !!ticket && !ticket.isSelfReported && isActiveTicket(ticket.status);
  return { validNumber, resource, master, ticket, active };
}
