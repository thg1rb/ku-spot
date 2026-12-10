import { completeSeverityFactors } from "@/lib/domain/severity";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ApiError } from "@/lib/api/client";
import {
  confirmExistingTicket,
  confirmNewTicket,
  rejectReport,
  type ReviewerQueueItem,
  type ReviewerTicketSummary,
} from "@/lib/api/reviewer";
import type { ReviewedReportFields } from "../components/ReportClassificationFields";
import { exceedsLength, reviewerErrorMessage } from "../liveReviewer";

type DecisionInput = {
  report: ReviewerQueueItem;
  mode: string;
  verified: ReviewedReportFields;
  title: string;
  summary: string;
  reason: string;
  selected: ReviewerTicketSummary | undefined;
};

export function useReportDecision(input: DecisionInput & { reloadTargets: () => void }) {
  const { report, reloadTargets } = input;
  const router = useRouter();
  const [error, setError] = useState("");
  const [stale, setStale] = useState<{ expected: number; current?: number }>();
  const [transitioned, setTransitioned] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const disabled = !!stale || transitioned || busy;
  async function decide() {
    if (disabled || writing.current) return;
    setError("");
    const validation = decisionValidation(input);
    if (validation) {
      setError(validation);
      return;
    }
    writing.current = true;
    setBusy(true);
    try {
      await commitDecision(input, router);
    } catch (cause) {
      const failure = describeDecisionFailure(cause, report.version);
      if (failure.type === "stale") {
        setStale(failure.version);
      } else {
        setError(failure.message);
        if (failure.type === "transition") setTransitioned(true);
        if (failure.type === "target") reloadTargets();
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return { error, setError, stale, transitioned, busy, disabled, decide };
}

function decisionValidation({ mode, verified, reason, selected, title, summary }: DecisionInput) {
  if (mode === "reject") return rejectionValidation(reason);
  const { severityFactors, categoryId, departmentIds, reportTitle } = verified;
  if (
    !completeSeverityFactors(severityFactors) ||
    !categoryId ||
    !departmentIds.length ||
    !reportTitle.trim()
  )
    return "กรุณากรอกชื่อรายงาน ประเภท ความรุนแรง และหน่วยงานที่รับผิดชอบ";
  if (mode === "existing" && !selected) return "กรุณาเลือกเรื่องที่เปิดอยู่";
  if (exceedsLength(reportTitle, 200)) return "ชื่อรายงานต้องไม่เกิน 200 ตัวอักษร";
  return mode === "new" ? newTicketValidation(title, summary) : "";
}

function rejectionValidation(reason: string) {
  if (!reason.trim()) return "กรุณาระบุเหตุผลที่ปฏิเสธรายงาน";
  if (exceedsLength(reason, 1000)) return "เหตุผลที่ปฏิเสธต้องไม่เกิน 1,000 ตัวอักษร";
  return "";
}

function newTicketValidation(title: string, summary: string) {
  if (exceedsLength(title, 200) || exceedsLength(summary, 5000))
    return "ชื่อเรื่องต้องไม่เกิน 200 ตัวอักษร และสรุปปัญหาต้องไม่เกิน 5,000 ตัวอักษร";
  if (!title.trim() || !summary.trim()) return "กรุณากรอกชื่อเรื่องและสรุปปัญหา";
  return "";
}

function describeDecisionFailure(cause: unknown, reportVersion: number) {
  if (cause instanceof ApiError && cause.code === "STALE_REPORT_VERSION") {
    const { expectedVersion, currentVersion } = cause.details;
    return {
      type: "stale" as const,
      version: {
        expected: typeof expectedVersion === "number" ? expectedVersion : reportVersion,
        current: typeof currentVersion === "number" ? currentVersion : undefined,
      },
    };
  }
  const message = reviewerErrorMessage(cause);
  if (!(cause instanceof ApiError)) return { type: "other" as const, message };
  if (cause.code === "TRANSITION_FORBIDDEN") return { type: "transition" as const, message };
  if (["TICKET_IS_FINAL", "SEPARATION_OF_DUTIES_VIOLATION", "NOT_FOUND"].includes(cause.code))
    return { type: "target" as const, message };
  return { type: "other" as const, message };
}

async function commitDecision(
  { report, mode, verified, reason, selected, title, summary }: DecisionInput,
  router: ReturnType<typeof useRouter>,
) {
  const { reportTitle, categoryId, severityFactors, departmentIds } = verified;
  const expectedVersion = report.version;
  if (mode === "reject") {
    await rejectReport(report.id, { expectedVersion, reason });
    toast.success("ปฏิเสธรายงานแล้ว");
    router.push("/reviewer");
  } else if (completeSeverityFactors(severityFactors)) {
    const input = { expectedVersion, reportTitle, categoryId, severityFactors, departmentIds };
    const result =
      mode === "existing" && selected
        ? await confirmExistingTicket(report.id, { ...input, targetTicketId: selected.id })
        : await confirmNewTicket(report.id, { ...input, title, summary });
    toast.success("ยืนยันรายงานแล้ว");
    router.push(`/reviewer/tickets/${result.ticketNumber}`);
  }
}
