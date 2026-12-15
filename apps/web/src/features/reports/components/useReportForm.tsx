import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError } from "@/lib/api/client";
import { getPublicMasterData } from "@/lib/api/masterdata";
import type { PublicTicket } from "@/lib/api/publicTickets";
import { useApiResource } from "@/lib/api/useApiResource";
import {
  createDraftReport,
  updateDraftReport,
  submitDraftReport,
  createAndSubmitReport,
  editPendingReport,
  rephraseReportText,
} from "@/lib/api/reports";
import { rephraseErrorMessage, reportErrorMessage } from "../liveReport";
import { toast } from "sonner";
import { isActiveTicket } from "@/lib/domain/permissions";
import { inCampus, reportErrors, validLocation, type ReportFields } from "@/lib/domain/validation";
import { useLiveSession } from "@/features/auth/LiveSession";
import type { Campus, Report } from "@/types/domain";

export function useReportForm(
  existing: Report | undefined,
  liveTarget: PublicTicket | undefined,
  edit: boolean,
) {
  const router = useRouter();
  const masterData = useApiResource(getPublicMasterData);
  const [uploading, setUploading] = useState(false);
  const savingRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [targetState, setTargetState] = useState<"attached" | "final" | "detached">("attached");
  const { requestedId, blockedTarget, savedLocationNote } = resolveReportTarget(
    targetState,
    edit,
    existing,
    liveTarget,
  );
  const [fields, setFields] = useState(() => initialReportFields(existing, liveTarget));
  const master = masterData.result.status === "ready" ? masterData.result.value : undefined;
  const { campus, campusChoices, choose } = useReportCampus(master?.campuses, existing, liveTarget);
  const reportId = existing?.id;
  const [pending, setPending] = useState<"draft" | "submit" | null>(null);
  const busy = pending !== null;
  const [errors, setErrors] = useState<ReturnType<typeof reportErrors>>({
    title: undefined,
    description: undefined,
    images: undefined,
    location: undefined,
  });
  const [error, setError] = useState("");
  const locations =
    master?.locations.filter((location) => !campus || location.campusId === campus.id) ?? [];
  const locationsLoading = masterData.result.status === "loading";

  const rephraseUnavailable = busy || uploading || blockedTarget;
  const rephrase = useReportRephrase(fields, setFields, setErrors, rephraseUnavailable, campus);
  const saveBlocked = uploading || blockedTarget || locationsLoading || rephrase.rephrasing;

  async function save(draft: boolean) {
    if (savingRef.current || saveBlocked) return;
    const problems = reportErrors(fields, draft, campus);
    setErrors(problems);
    if (Object.values(problems).some(Boolean)) {
      requestAnimationFrame(() =>
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]:not([hidden])')?.focus(),
      );
      return;
    }
    setError("");
    setPending(draft ? "draft" : "submit");
    savingRef.current = true;
    try {
      await persistReport(fields, { draft, edit, reportId, targetState, liveTarget, campus });
      toast.success(saveSuccessMessage(draft, edit));
      router.replace("/my-reports");
    } catch (error) {
      if (
        requestedId &&
        error instanceof ApiError &&
        error.status === 409 &&
        error.code === "TICKET_IS_FINAL"
      ) {
        setTargetState("final");
      } else {
        setError(reportErrorMessage(error));
      }
      setPending(null);
      savingRef.current = false;
    }
  }

  return {
    campus,
    campusChoices,
    selectCampus: (id: string) => {
      choose(id);
      setFields((current) => ({ ...current, location: null }));
      setTargetState("detached");
    },
    formRef,
    targetState,
    setTargetState,
    setError,
    requestedId,
    blockedTarget,
    target: liveTarget,
    errors,
    fields,
    busy,
    setFields,
    setErrors,
    setUploading,
    locations,
    savedLocationNote,
    locationsLoading,
    masterData,
    pending,
    save,
    error,
    uploading,
    ...rephrase,
  };
}

function saveSuccessMessage(draft: boolean, edit: boolean) {
  if (draft) return "บันทึกฉบับร่างแล้ว";
  if (edit) return "บันทึกการแก้ไขแล้ว";
  return "ส่งรายงานแล้ว";
}

function buildReportInput(fields: ReportFields, campus?: Campus) {
  return {
    title: fields.title,
    description: fields.description,
    campusId: campus?.id,
    ...reportLocationInput(fields.location, campus),
    imageIds: fields.images.map((image) => image.id),
  };
}

function reportLocationInput(location: ReportFields["location"], campus?: Campus) {
  const empty = {
    locationId: null,
    locationName: null,
    locationDetailNote: null,
    lat: null,
    lng: null,
  };
  if (!location) return empty;
  const point = inCampus(location, campus) ? { lat: location.lat, lng: location.lng } : empty;
  return {
    locationId: location.locationId ?? null,
    locationName: location.locationName || null,
    locationDetailNote: location.detailNote ?? null,
    lat: point.lat,
    lng: point.lng,
  };
}

async function persistReport(
  fields: ReportFields,
  options: {
    draft: boolean;
    edit: boolean;
    reportId?: string;
    targetState: string;
    liveTarget?: PublicTicket;
    campus?: Campus;
  },
) {
  const { draft, edit, reportId, targetState, liveTarget, campus } = options;
  const location = fields.location;
  const input = buildReportInput(fields, campus);
  if (draft) {
    if (reportId) await updateDraftReport(reportId, input);
    else await createDraftReport(input);
  } else if (validLocation(location, campus)) {
    const submission = {
      ...input,
      locationName: location.locationName,
      lat: location.lat,
      lng: location.lng,
    };
    if (edit && reportId) await editPendingReport(reportId, submission);
    else {
      function buildTargetedSubmission() {
        if (targetState === "detached") return { ...submission, requestedTargetTicketId: null };
        if (liveTarget) return { ...submission, requestedTargetTicketId: liveTarget.id };
        return submission;
      }

      const targeted = buildTargetedSubmission();
      if (reportId) await submitDraftReport(reportId, targeted);
      else await createAndSubmitReport(targeted);
    }
  }
}

function rephraseInput(
  source: Pick<ReportFields, "title" | "description">,
  location: ReportFields["location"],
  campus?: Campus,
) {
  const point = location && inCampus(location, campus) ? location : null;
  return {
    campusId: campus?.id,
    title: source.title,
    description: source.description,
    locationName: location?.locationName || null,
    locationDetailNote: location?.detailNote ?? null,
    lat: point?.lat ?? null,
    lng: point?.lng ?? null,
  };
}

function useReportRephrase(
  fields: ReportFields,
  setFields: React.Dispatch<React.SetStateAction<ReportFields>>,
  setErrors: React.Dispatch<React.SetStateAction<ReturnType<typeof reportErrors>>>,
  unavailable: boolean,
  campus?: Campus,
) {
  const [rephrasing, setRephrasing] = useState(false);
  const [rephraseNotice, setRephraseNotice] = useState(false);
  const [beforeRephrase, setBeforeRephrase] = useState<{
    title: string;
    description: string;
  } | null>(null);
  const [rephraseError, setRephraseError] = useState("");
  const rephrasingRef = useRef(false);
  const rephraseController = useRef<AbortController | null>(null);
  useEffect(() => () => rephraseController.current?.abort(), []);
  const rephraseSource = beforeRephrase ?? { title: fields.title, description: fields.description };
  const trimmedTitle = rephraseSource.title.trim();
  const trimmedDescription = rephraseSource.description.trim();
  const descriptionTooLongForAI = [...trimmedDescription].length > 4000;
  const titleTooLongForAI = [...trimmedTitle].length > 200;
  const canRephrase =
    !unavailable &&
    !rephrasing &&
    !!trimmedTitle &&
    !!trimmedDescription &&
    !titleTooLongForAI &&
    !descriptionTooLongForAI;

  async function handleRephrase() {
    if (!canRephrase || rephrasingRef.current) return;
    rephrasingRef.current = true;
    setRephrasing(true);
    setRephraseError("");
    const source = beforeRephrase ?? { title: fields.title, description: fields.description };
    const controller = new AbortController();
    rephraseController.current = controller;
    try {
      const next = await rephraseReportText(
        rephraseInput(source, fields.location, campus),
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setBeforeRephrase(source);
      setFields((current) => ({ ...current, title: next.title, description: next.description }));
      setErrors((current) => ({ ...current, title: undefined, description: undefined }));
      setRephraseNotice(true);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setRephraseError(rephraseErrorMessage(cause));
    } finally {
      rephrasingRef.current = false;
      if (!controller.signal.aborted) setRephrasing(false);
    }
  }

  return {
    rephrasing,
    beforeRephrase,
    setBeforeRephrase,
    rephraseNotice,
    setRephraseNotice,
    rephraseError,
    setRephraseError,
    canRephrase,
    handleRephrase,
    descriptionTooLongForAI,
    trimmedTitle,
    trimmedDescription,
  };
}

function initialReportFields(existing?: Report, target?: PublicTicket): ReportFields {
  const savedLocationNote = existing?.location?.detailNote || undefined;
  return {
    title: existing?.title ?? "",
    description: existing?.description ?? "",
    images: existing?.images ?? [],
    location: (() => {
      const location = existing?.location ?? target?.location;
      if (!location) return null;
      const { locationId, locationName, lat, lng } = location;
      return { locationId, locationName, lat, lng, detailNote: savedLocationNote };
    })(),
  };
}

function resolveReportTarget(
  state: string,
  edit: boolean,
  existing?: Report,
  target?: PublicTicket,
) {
  return {
    requestedId:
      state === "detached" ? undefined : (target?.id ?? existing?.requestedTargetTicketId),
    blockedTarget:
      state !== "detached" &&
      (state === "final" || (!!target && !edit && !isActiveTicket(target.status))),
    savedLocationNote: existing?.location?.detailNote || undefined,
  };
}

function useReportCampus(campuses: Campus[] | undefined, existing?: Report, target?: PublicTicket) {
  const { session } = useLiveSession();
  const [selection, choose] = useState<string>();
  const active = campuses?.filter((campus) => campus.isActive) ?? [];
  const incidentId = existing?.campusId ?? target?.campusId;
  const incident = campuses?.find((campus) => campus.id === incidentId);
  const preferred = active.find((campus) => campus.id === session.user?.campusId);
  const campus =
    active.find((campus) => campus.id === selection) ?? incident ?? preferred ?? active[0];
  const campusChoices = incident && !incident.isActive ? [incident, ...active] : active;
  return { campus, campusChoices, choose };
}
