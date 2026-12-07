"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowUpDown,
  Bot,
  CheckCircle2,
  ExternalLink,
  GitMerge,
  Layers,
  MapPin,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BackButton } from "@/components/shared/BackButton";
import { SeverityBadge, severityLabels, StatusBadge } from "@/components/shared/Badges";
import {
  Choice,
  ErrorNotice,
  labelOptions,
  namedOptions,
  PageFrame,
} from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { TextField } from "@/components/shared/FormControls";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { usePagination } from "@/hooks/usePagination";
import { getPublicMasterData, type PublicMasterData } from "@/lib/api/masterdata";
import {
  getReviewerTicket,
  listReviewerTickets,
  mergeTickets,
  previewMergeTickets,
  type MergeTicketsPreview,
  type ReviewerTicketSummary,
} from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { isSeverity } from "@/lib/domain/validation";
import { formatThaiDateTime } from "@/lib/format";
import type { Severity } from "@/types/domain";
import { ReviewDepartmentPicker } from "../components/ReviewDepartmentPicker";
import {
  exceedsLength,
  ReviewerError,
  reviewerErrorIs,
  reviewerErrorMessage,
  validReviewerNumber,
} from "../liveReviewer";

type MergeRole = "source" | "target";

type MergeFormState = {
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

function isPairConflictError(cause: unknown) {
  return (
    reviewerErrorIs(cause, "TICKET_IS_FINAL") ||
    reviewerErrorIs(cause, "SEPARATION_OF_DUTIES_VIOLATION") ||
    reviewerErrorIs(cause, "NOT_FOUND")
  );
}

function isBlockingPreviewError(cause: unknown) {
  return (
    isPairConflictError(cause) ||
    reviewerErrorIs(cause, "UNAUTHENTICATED") ||
    reviewerErrorIs(cause, "FORBIDDEN") ||
    reviewerErrorIs(cause, "ADMIN_NON_OPERATIONAL") ||
    reviewerErrorIs(cause, "VALIDATION_ERROR")
  );
}

function SelectedSlotCard({
  role,
  ticket,
  activeSlot,
  onActivate,
  onClear,
}: {
  role: MergeRole;
  ticket?: ReviewerTicketSummary;
  activeSlot: boolean;
  onActivate: () => void;
  onClear: () => void;
}) {
  const isSource = role === "source";
  const heading = isSource ? "เคสต้นทาง (จะถูกลบ)" : "เคสปลายทาง (เคสหลักที่จะคงอยู่)";
  const hint = isSource
    ? "รายงานที่ยืนยันแล้วและผู้ได้รับผลกระทบทั้งหมดจะถูกย้ายไปยังเคสปลายทาง แล้วลบเคสนี้"
    : "เคสนี้จะรับรายงานจากต้นทางและอัปเดตข้อมูลตามแบบฟอร์มด้านขวา";

  return (
    <section
      aria-label={heading}
      className={`grid min-w-0 gap-2.5 rounded-lg border bg-card p-4 ${
        activeSlot ? "border-primary ring-1 ring-primary/25" : "border-border"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <h2 className="text-sm font-semibold text-foreground">{heading}</h2>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        <div className="flex items-center gap-1.5">
          {ticket && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`ล้าง${heading}`}
              onClick={onClear}
            >
              <X aria-hidden="true" />
              ล้าง
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant={activeSlot ? "default" : "outline"}
            onClick={onActivate}
          >
            {activeSlot ? "กำลังเลือกช่องนี้" : "เปลี่ยนเคส"}
          </Button>
        </div>
      </div>

      {ticket ? (
        <div className="grid min-w-0 gap-2 rounded-md border border-border bg-muted/35 p-3 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="font-mono text-xs font-semibold text-foreground tabular-nums"
              translate="no"
            >
              {ticket.ticketNumber}
            </span>
            <StatusBadge status={ticket.status} />
            <SeverityBadge level={ticket.severity} />
          </div>
          <p className="text-sm font-semibold text-foreground">{ticket.title}</p>
          <p className="line-clamp-2 text-xs text-muted-foreground">{ticket.summary}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span>{ticket.categoryName}</span>
            <span className="inline-flex items-center gap-1">
              <MapPin size={12} aria-hidden="true" />
              {ticket.location.locationName}
            </span>
            <span>{ticket.confirmedReportCount} รายงาน</span>
            <Link
              href={`/reviewer/tickets/${ticket.ticketNumber}`}
              className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
            >
              เปิดดูเคส
              <ExternalLink size={12} aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : (
        <div className="rounded-md border border-dashed border-border/80 bg-muted/20 p-4 text-center text-xs text-muted-foreground">
          {activeSlot
            ? "เลือกเคสที่เปิดอยู่จากรายการด้านล่างเพื่อกำหนดให้ช่องนี้"
            : `กด "เปลี่ยนเคส" แล้วเลือกเคสจากรายการด้านล่าง`}
        </div>
      )}
    </section>
  );
}

function MergeTicketPicker({
  activeSlot,
  source,
  target,
  refreshKey,
  onPick,
}: {
  activeSlot: MergeRole;
  source?: ReviewerTicketSummary;
  target?: ReviewerTicketSummary;
  refreshKey: number;
  onPick: (ticket: ReviewerTicketSummary) => void;
}) {
  const searchId = useId();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim());
  const { requestedPage, size, controls } = usePagination(JSON.stringify([q, refreshKey]));
  const load = useCallback(
    (signal: AbortSignal) =>
      listReviewerTickets({ q, page: requestedPage, pageSize: size }, signal),
    [q, requestedPage, size],
  );
  const resource = useApiResource(load);
  const { reload } = resource;
  useEffect(() => {
    if (refreshKey > 0) reload();
  }, [refreshKey, reload]);
  const pageData =
    resource.result.status === "ready" ? resource.result.value : resource.previousValue;

  return (
    <section aria-label="เลือกเคสที่เปิดอยู่" className="campus-panel grid min-w-0 gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <h2 className="text-sm font-semibold text-foreground">
            เลือกเคสสำหรับ{activeSlot === "source" ? "เคสต้นทาง" : "เคสปลายทาง"}
          </h2>
          <p className="text-xs text-muted-foreground">
            แสดงเฉพาะเคสที่เปิดอยู่และคุณไม่ได้เป็นผู้แจ้งตามหลัก Separation of Duties
          </p>
        </div>
        {pageData && (
          <Badge variant="outline" data-tone="neutral" className="tabular-nums">
            {pageData.pagination.totalItems} เคส
          </Badge>
        )}
      </div>

      <div className="grid gap-1.5">
        <label htmlFor={searchId} className="text-xs font-medium text-foreground">
          ค้นหาเคสที่เปิดอยู่
        </label>
        <Input
          id={searchId}
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="ค้นหาเลขเคส หัวข้อ สถานที่ หรือชื่อผู้แจ้ง…"
        />
      </div>

      {resource.result.status === "loading" && !pageData && (
        <Skeleton role="status" aria-label="กำลังโหลดเคสที่เปิดอยู่" className="h-32 rounded-md" />
      )}
      {resource.result.status === "error" && (
        <ReviewerError
          message={reviewerErrorMessage(resource.result.error)}
          retry={resource.reload}
        />
      )}
      {resource.result.status === "ready" && pageData?.items.length === 0 && (
        <EmptyState title="ไม่พบเคสที่เปิดอยู่ตามคำค้น" />
      )}

      {!!pageData?.items.length && (
        <ul className="grid max-h-[28rem] gap-2 overflow-y-auto overscroll-contain pr-1 [scrollbar-gutter:stable]">
          {pageData.items.map((item) => {
            const isSource = source?.id === item.id;
            const isTarget = target?.id === item.id;
            const sameAsOther =
              (activeSlot === "source" && isTarget) || (activeSlot === "target" && isSource);
            const selectedCurrent =
              (activeSlot === "source" && isSource) || (activeSlot === "target" && isTarget);

            function slotActionLabel() {
              if (selectedCurrent) return "เลือกอยู่";
              if (sameAsOther) {
                if (activeSlot === "source") return "ถูกใช้เป็นปลายทาง";
                return "ถูกใช้เป็นต้นทาง";
              }
              if (activeSlot === "source") return "ตั้งเป็นต้นทาง";
              return "ตั้งเป็นปลายทาง";
            }

            return (
              <li
                key={item.id}
                className={`grid gap-2 rounded-md border p-3 ${
                  selectedCurrent
                    ? "border-primary bg-[var(--color-brand-soft)]/35"
                    : "border-border bg-card"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="font-mono text-xs font-medium text-muted-foreground tabular-nums"
                        translate="no"
                      >
                        {item.ticketNumber}
                      </span>
                      <StatusBadge status={item.status} />
                      <SeverityBadge level={item.severity} />
                      {isSource && <Badge variant="outline">ต้นทาง</Badge>}
                      {isTarget && <Badge variant="outline">ปลายทาง</Badge>}
                    </div>
                    <p className="text-sm font-medium text-foreground">{item.title}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {item.location.locationName} · {item.confirmedReportCount} รายงาน ·{" "}
                      {formatThaiDateTime(item.confirmedAt)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={selectedCurrent ? "default" : "outline"}
                    disabled={sameAsOther || !isActiveTicket(item.status) || item.isSelfReported}
                    onClick={() => onPick(item)}
                  >
                    {slotActionLabel()}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {pageData && pageData.pagination.totalPages > 1 && (
        <PaginationBar
          disabled={resource.isRefreshing}
          {...controls(pageData.pagination.totalItems, pageData.pagination.page)}
        />
      )}
    </section>
  );
}

export function LiveReviewerMerge({
  initialSource,
  initialTarget,
}: {
  initialSource?: string;
  initialTarget?: string;
}) {
  const router = useRouter();
  const master = useApiResource(getPublicMasterData);
  const masterData = master.result.status === "ready" ? master.result.value : undefined;

  const [manualSource, setManualSource] = useState<ReviewerTicketSummary | null>();
  const [manualTarget, setManualTarget] = useState<ReviewerTicketSummary | null>();
  const [manualSlot, setManualSlot] = useState<MergeRole>();
  const [refreshKey, setRefreshKey] = useState(0);

  const [formEdit, setFormEdit] = useState<{
    pairKey: string;
    state: MergeFormState;
    dirty: boolean;
    aiApplied: boolean;
  }>();
  const [previewState, setPreviewState] = useState<{
    key: string;
    nonce: number;
    status: "ready" | "error";
    data?: MergeTicketsPreview;
    error?: string;
    aiUnavailable?: boolean;
  }>();
  const [previewNonce, setPreviewNonce] = useState(0);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pairConflictError, setPairConflictError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const conflictSeqRef = useRef(0);
  const latestContextRef = useRef<{
    source?: ReviewerTicketSummary;
    target?: ReviewerTicketSummary;
    masterData?: PublicMasterData;
  }>({});

  const loadPrefill = useCallback(
    async (signal: AbortSignal) => {
      const fetchOne = async (num: string | undefined, label: string) => {
        if (!num || !validReviewerNumber(num, "TKT")) return { ticket: undefined, error: "" };
        try {
          const detail = await getReviewerTicket(num, signal);
          if (!isActiveTicket(detail.status)) {
            return {
              ticket: undefined,
              error: `เรื่อง ${num} (${label}) อยู่ในสถานะแก้ไขเสร็จแล้ว ไม่สามารถนำมารวมได้`,
            };
          }
          return { ticket: detail, error: "" };
        } catch (cause) {
          if (reviewerErrorIs(cause, "SEPARATION_OF_DUTIES_VIOLATION")) {
            return {
              ticket: undefined,
              error: `คุณเป็นผู้แจ้งในเรื่อง ${num} จึงไม่สามารถนำมารวมได้ตามหลัก Separation of Duties`,
            };
          }
          return { ticket: undefined, error: reviewerErrorMessage(cause) };
        }
      };

      const [srcRes, tgtRes] = await Promise.all([
        fetchOne(initialSource, "ต้นทาง"),
        fetchOne(initialTarget, "ปลายทาง"),
      ]);
      return { srcRes, tgtRes };
    },
    [initialSource, initialTarget],
  );

  const prefill = useApiResource(loadPrefill, Boolean(initialSource || initialTarget));
  const { reload: reloadPrefill } = prefill;
  useEffect(() => {
    if (refreshKey > 0 && (initialSource || initialTarget)) reloadPrefill();
  }, [refreshKey, initialSource, initialTarget, reloadPrefill]);
  const prefillValue = prefill.result.status === "ready" ? prefill.result.value : undefined;
  const prefillError = prefillValue
    ? [prefillValue.srcRes.error, prefillValue.tgtRes.error].filter(Boolean).join(" · ")
    : "";

  const source = manualSource === null ? undefined : (manualSource ?? prefillValue?.srcRes.ticket);
  const rawPrefillTarget = prefillValue?.tgtRes.ticket;
  const eligiblePrefillTarget =
    rawPrefillTarget && rawPrefillTarget.id !== source?.id ? rawPrefillTarget : undefined;
  const target = manualTarget === null ? undefined : (manualTarget ?? eligiblePrefillTarget);

  const activeSlot: MergeRole = manualSlot ?? (source && !target ? "target" : "source");

  const pairKey = source && target && source.id !== target.id ? `${source.id}:${target.id}` : "";
  const readyPair = Boolean(pairKey && masterData);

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

  const sourceId = source?.id ?? "";
  const targetId = target?.id ?? "";
  const hasMasterData = Boolean(masterData);

  useEffect(() => {
    latestContextRef.current = { source, target, masterData };
  }, [source, target, masterData]);

  const handlePairConflict = useCallback(
    (cause: unknown, srcTicket?: ReviewerTicketSummary, tgtTicket?: ReviewerTicketSummary) => {
      setPairConflictError(reviewerErrorMessage(cause));
      setRefreshKey((k) => k + 1);
      const seq = ++conflictSeqRef.current;
      const revalidateSlot = async (ticket?: ReviewerTicketSummary) => {
        if (!ticket) return null;
        try {
          const fresh = await getReviewerTicket(ticket.ticketNumber);
          return isActiveTicket(fresh.status) ? fresh : null;
        } catch {
          return null;
        }
      };
      void Promise.all([revalidateSlot(srcTicket), revalidateSlot(tgtTicket)]).then(
        ([freshSrc, freshTgt]) => {
          if (conflictSeqRef.current !== seq) return;
          if (srcTicket) setManualSource(freshSrc);
          if (tgtTicket) setManualTarget(freshTgt);
        },
      );
    },
    [],
  );

  useEffect(() => {
    if (!pairKey || !sourceId || !targetId || !hasMasterData) return;

    const controller = new AbortController();
    void previewMergeTickets(
      { sourceTicketId: sourceId, targetTicketId: targetId },
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        const { source: src, target: tgt, masterData: md } = latestContextRef.current;
        setPreviewState({ key: pairKey, nonce: previewNonce, status: "ready", data });
        if (!src || !tgt || !md) return;
        setFormEdit((prev) =>
          prev?.pairKey === pairKey && prev.dirty
            ? prev
            : {
                pairKey,
                state: mapSuggestionToForm(data, src, tgt, md),
                dirty: false,
                aiApplied: true,
              },
        );
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        const blocking = isBlockingPreviewError(cause);
        setPreviewState({
          key: pairKey,
          nonce: previewNonce,
          status: "error",
          error: reviewerErrorMessage(cause),
          aiUnavailable: !blocking,
        });
        if (isPairConflictError(cause)) {
          const { source: src, target: tgt } = latestContextRef.current;
          handlePairConflict(cause, src, tgt);
        }
      });

    return () => controller.abort();
  }, [pairKey, sourceId, targetId, hasMasterData, previewNonce, handlePairConflict]);

  const currentPreview = (function currentPreview() {
    if (previewState?.key === pairKey && previewState?.nonce === previewNonce) return previewState;
    if (readyPair) return { key: pairKey, nonce: previewNonce, status: "loading" as const };
    return { key: "", nonce: previewNonce, status: "idle" as const };
  })();
  const blockingPreviewError = currentPreview.status === "error" && !currentPreview.aiUnavailable;

  function applyAISuggestion(suggestion: MergeTicketsPreview) {
    if (!masterData || !source || !target || !pairKey) return;
    setFormEdit({
      pairKey,
      state: mapSuggestionToForm(suggestion, source, target, masterData),
      dirty: false,
      aiApplied: true,
    });
    setSubmitError("");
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

  function pickTicket(picked: ReviewerTicketSummary) {
    conflictSeqRef.current += 1;
    setPairConflictError("");
    setSubmitError("");
    if (activeSlot === "source") {
      if (target?.id === picked.id) return;
      setManualSource(picked);
      if (!target) setManualSlot("target");
    } else {
      if (source?.id === picked.id) return;
      setManualTarget(picked);
      if (!source) setManualSlot("source");
    }
  }

  function swapPair() {
    if (!source || !target) return;
    conflictSeqRef.current += 1;
    setPairConflictError("");
    setManualSource(target);
    setManualTarget(source);
    setSubmitError("");
  }

  function resetToTargetBaseline() {
    if (!pairKey) return;
    setFormEdit({
      pairKey,
      state: baselineForm,
      dirty: true,
      aiApplied: false,
    });
    setSubmitError("");
  }

  const willAutoResolveTarget = useMemo(() => {
    if (!target || form.departmentIds.length === 0) return false;
    return form.departmentIds.every((id) =>
      target.departments.some((dept) => dept.departmentId === id && dept.isCompleted),
    );
  }, [target, form.departmentIds]);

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
    if (!form.categoryId || !isSeverity(form.severity) || form.departmentIds.length === 0) {
      setSubmitError("กรุณาเลือกประเภทปัญหา ความรุนแรง และหน่วยงานที่รับผิดชอบอย่างน้อย 1 แห่ง");
      return false;
    }
    return true;
  }

  async function executeMerge() {
    if (busy || writing.current || !source || !target || !isSeverity(form.severity)) return;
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
        severity: form.severity,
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

  const activeCategories = useMemo(
    () => masterData?.categories.filter((c) => c.isActive) ?? [],
    [masterData],
  );
  const activeDepartments = useMemo(
    () => masterData?.departments.filter((d) => d.isActive) ?? [],
    [masterData],
  );

  return (
    <PageFrame wide>
      <BackButton
        href="/reviewer"
        label="กลับคิวตรวจสอบ"
        breadcrumb={{ parent: "คิวตรวจสอบ", current: "รวมเคสที่ซ้ำซ้อน" }}
      />

      <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid gap-1.5">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
              <GitMerge size={14} className="shrink-0" aria-hidden="true" />
              <span>จัดการเคสซ้ำซ้อน</span>
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem]">
              รวมเคสที่เปิดอยู่เข้าด้วยกัน
            </h1>
            <p className="text-sm text-muted-foreground">
              ย้ายรายงานที่ยืนยันแล้วและผู้ได้รับผลกระทบจากเคสต้นทางไปยังเคสปลายทาง แล้วลบเคสต้นทางออกจากระบบ
            </p>
          </div>
          {source && target && (
            <Button type="button" variant="outline" onClick={swapPair} disabled={busy}>
              <ArrowUpDown aria-hidden="true" />
              สลับต้นทาง ↔ ปลายทาง
            </Button>
          )}
        </div>
      </header>

      {prefillError && <ErrorNotice message={prefillError} />}
      {pairConflictError && <ErrorNotice message={pairConflictError} />}

      {master.result.status === "error" && (
        <ReviewerError message={reviewerErrorMessage(master.result.error)} retry={master.reload} />
      )}

      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,11fr)_minmax(0,13fr)]">
        <div className="grid min-w-0 gap-4">
          <SelectedSlotCard
            role="source"
            ticket={source}
            activeSlot={activeSlot === "source"}
            onActivate={() => setManualSlot("source")}
            onClear={() => {
              conflictSeqRef.current += 1;
              setPairConflictError("");
              setManualSource(null);
              setManualSlot("source");
            }}
          />

          <div
            className="flex items-center justify-center text-muted-foreground"
            aria-hidden="true"
          >
            <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs">
              <span>ต้นทาง</span>
              <ArrowRight size={13} />
              <span>ปลายทาง</span>
            </div>
          </div>

          <SelectedSlotCard
            role="target"
            ticket={target}
            activeSlot={activeSlot === "target"}
            onActivate={() => setManualSlot("target")}
            onClear={() => {
              conflictSeqRef.current += 1;
              setPairConflictError("");
              setManualTarget(null);
              setManualSlot("target");
            }}
          />

          <MergeTicketPicker
            activeSlot={activeSlot}
            source={source}
            target={target}
            refreshKey={refreshKey}
            onPick={pickTicket}
          />
        </div>

        <section className="campus-panel grid min-w-0 content-start overflow-clip">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
              <Layers size={16} className="shrink-0 text-primary" aria-hidden="true" />
              ข้อมูลเคสปลายทางหลังรวม
            </h2>
            {aiApplied && (
              <Badge variant="outline" data-tone="neutral">
                เติมค่าจาก AI แล้ว
              </Badge>
            )}
          </div>

          <div className="grid min-w-0 gap-4 p-4 sm:p-5">
            {!readyPair ? (
              <EmptyState title="เลือกเคสต้นทางและเคสปลายทางให้ครบ 2 เคสก่อนเริ่มรวม">
                <p className="text-xs text-muted-foreground">
                  เมื่อเลือกครบทั้งสองเคส ระบบจะเรียก AI ช่วยสรุปรวมข้อมูลให้อัตโนมัติ
                  และคุณสามารถแก้ไขได้ทุกช่องก่อนยืนยัน
                </p>
              </EmptyState>
            ) : (
              <>
                {currentPreview.status === "loading" && (
                  <Alert data-tone="info">
                    <Bot aria-hidden="true" />
                    <AlertTitle>AI กำลังวิเคราะห์สรุปรวมข้อมูลของทั้งสองเคส…</AlertTitle>
                    <AlertDescription>
                      ระหว่างรอคุณสามารถดูหรือปรับแก้ไขข้อมูลเบื้องต้นด้านล่างได้ทันที
                    </AlertDescription>
                  </Alert>
                )}

                {currentPreview.status === "error" &&
                  (currentPreview.aiUnavailable ? (
                    <Alert data-tone="warning">
                      <Bot aria-hidden="true" />
                      <AlertTitle>AI ไม่พร้อมใช้งานชั่วคราว — สามารถรวมเคสด้วยตนเองได้ตามปกติ</AlertTitle>
                      <AlertDescription className="grid gap-2">
                        <span>{currentPreview.error}</span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="justify-self-start"
                          onClick={() => {
                            setPairConflictError("");
                            setPreviewNonce((n) => n + 1);
                          }}
                        >
                          <RefreshCw aria-hidden="true" />
                          ลองขอคำแนะนำจาก AI อีกครั้ง
                        </Button>
                      </AlertDescription>
                    </Alert>
                  ) : (
                    currentPreview.error && <ErrorNotice message={currentPreview.error} />
                  ))}

                {currentPreview.status === "ready" && currentPreview.data && (
                  <section
                    aria-label="คำแนะนำการรวมเคสจาก AI"
                    className="grid gap-2.5 rounded-lg border border-border bg-muted/35 p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Bot size={15} className="shrink-0 text-primary" aria-hidden="true" />
                        <span className="text-sm font-semibold text-foreground">คำแนะนำจาก AI</span>
                        {currentPreview.data.modelVersion && (
                          <Badge variant="outline" className="font-mono text-[11px]">
                            {currentPreview.data.modelVersion}
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => setPreviewNonce((n) => n + 1)}
                        >
                          <RefreshCw aria-hidden="true" />
                          วิเคราะห์ใหม่
                        </Button>
                        {dirty && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              currentPreview.data && applyAISuggestion(currentPreview.data)
                            }
                          >
                            <RotateCcw aria-hidden="true" />
                            ใช้ค่าที่ AI แนะนำ
                          </Button>
                        )}
                      </div>
                    </div>
                    {currentPreview.data.rationale && (
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        เหตุผลความรุนแรง: {currentPreview.data.rationale}
                      </p>
                    )}
                    {currentPreview.data.keywords.length > 0 && (
                      <ul className="flex flex-wrap gap-1.5" aria-label="คำสำคัญที่ AI สกัดได้">
                        {currentPreview.data.keywords.map((kw) => (
                          <li key={kw}>
                            <Badge variant="secondary" className="rounded-sm text-xs">
                              {kw}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">
                    เคสปลายทาง:{" "}
                    <span className="font-mono font-medium text-foreground tabular-nums">
                      {target?.ticketNumber}
                    </span>
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={resetToTargetBaseline}
                  >
                    คืนค่าเดิมของเคสปลายทาง
                  </Button>
                </div>

                <FieldGroup className="gap-3.5">
                  <TextField
                    label="ชื่อเรื่องหลังรวม"
                    required
                    value={form.title}
                    disabled={busy}
                    onChange={(title) => updateForm({ title })}
                  />
                  <TextField
                    label="สรุปปัญหาหลังรวม"
                    required
                    multiline
                    value={form.summary}
                    disabled={busy}
                    onChange={(summary) => updateForm({ summary })}
                  />
                  <div className="grid min-w-0 gap-3.5 sm:grid-cols-2">
                    <Choice
                      label="ประเภทปัญหา"
                      value={form.categoryId}
                      options={namedOptions(activeCategories)}
                      disabled={busy}
                      onChange={(categoryId) => updateForm({ categoryId })}
                    />
                    <Choice
                      label="ระดับความรุนแรง"
                      value={form.severity}
                      options={labelOptions(severityLabels)}
                      disabled={busy}
                      onChange={(value) => {
                        if (isSeverity(value)) updateForm({ severity: value });
                      }}
                    />
                  </div>
                  <ReviewDepartmentPicker
                    label="หน่วยงานที่รับผิดชอบ"
                    options={activeDepartments}
                    selected={form.departmentIds}
                    disabled={busy}
                    onChange={(departmentIds) => updateForm({ departmentIds })}
                  />
                </FieldGroup>

                {willAutoResolveTarget && (
                  <Alert data-tone="info">
                    <CheckCircle2 aria-hidden="true" />
                    <AlertTitle>เคสปลายทางจะถูกปิดงานทันทีหลังรวม</AlertTitle>
                    <AlertDescription>
                      หน่วยงานที่เลือกทั้งหมดได้ยืนยันเสร็จสิ้นในเคสปลายทางแล้ว
                      ระบบจะเปลี่ยนสถานะเคสปลายทางเป็นแก้ไขเสร็จแล้วทันที
                    </AlertDescription>
                  </Alert>
                )}

                {submitError && <ErrorNotice message={submitError} />}

                <Separator />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">
                    เคสต้นทาง{" "}
                    <span className="font-mono font-medium text-foreground">
                      {source?.ticketNumber}
                    </span>{" "}
                    จะถูกลบออกจากระบบหลังย้ายข้อมูลแล้ว
                  </p>
                  <Button
                    type="button"
                    disabled={busy || blockingPreviewError}
                    onClick={() => {
                      if (validateBeforeConfirm()) setConfirmOpen(true);
                    }}
                  >
                    <GitMerge aria-hidden="true" />
                    {busy ? "กำลังรวมเคส…" : "ยืนยันรวมเคส"}
                  </Button>
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              ยืนยันรวม {source?.ticketNumber} เข้ากับ {target?.ticketNumber}
            </AlertDialogTitle>
            <AlertDialogDescription>
              รายงานที่ยืนยันแล้ว ({source?.confirmedReportCount ?? 0} รายงาน) และผู้ได้รับผลกระทบจาก{" "}
              {source?.ticketNumber} จะถูกย้ายไปยัง {target?.ticketNumber} และ {source?.ticketNumber}{" "}
              จะถูกลบออกจากระบบอย่างถาวร (ไม่สามารถย้อนกลับได้)
              {willAutoResolveTarget
                ? " นอกจากนี้หน่วยงานที่เลือกบนเคสปลายทางเสร็จสิ้นครบแล้ว เคสปลายทางจะถูกปิดเป็นแก้ไขเสร็จแล้วทันที"
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
            <AlertDialogAction onClick={() => void executeMerge()}>ยืนยันการรวมเคส</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageFrame>
  );
}
