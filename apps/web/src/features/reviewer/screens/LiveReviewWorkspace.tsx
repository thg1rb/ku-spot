"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ErrorNotice } from "@/components/shared/Controls";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { type PublicMasterData } from "@/lib/api/masterdata";
import { type ReviewerQueueItem, type ReviewerTicketSummary } from "@/lib/api/reviewer";
import { AIRecommendationStrip } from "../components/AIRecommendationStrip";
import {
  hasAIOverrides,
  hasUsableAISuggestions,
  type ReviewedReportFields,
} from "../components/ReportClassificationFields";
import { DecisionTabsList } from "../components/ReviewDecisionPrimitives";

import { useReportDecision } from "./useReportDecision";

import {
  ExistingDecisionTab,
  NewDecisionTab,
  RejectDecisionTab,
  ReportDecisionFooter,
} from "./ReportDecisionPanels";
import { ReportEvidencePanel } from "./ReportEvidencePanel";

import type { ComponentProps, RefObject } from "react";

import { useDecisionTargets } from "./useDecisionTargets";

const staleWarning = "รายงานนี้ถูกผู้แจ้งแก้ไขระหว่างที่คุณกำลังตรวจสอบ กรุณาโหลดข้อมูลล่าสุดก่อนยืนยันหรือปฏิเสธ";

function activeAIRun(report: ReviewerQueueItem) {
  const run = report.latestAiRun;
  if (!run || run.isOutdated || run.reportVersion !== report.version) return null;
  return run;
}

function suggestedFieldsFromAI(
  report: ReviewerQueueItem,
  data: PublicMasterData,
): ReviewedReportFields {
  const run = activeAIRun(report);
  if (run?.status !== "COMPLETED") {
    return {
      reportTitle: report.title,
      categoryId: "",
      severityFactors: {},
      departmentIds: [],
    };
  }
  const activeCategory = data.categories.some(
    (item) => item.id === run.suggestedCategoryId && item.isActive,
  )
    ? (run.suggestedCategoryId ?? "")
    : "";
  const activeDepartments = run.recommendedDepartmentIds.filter((id) =>
    data.departments.some((dept) => dept.id === id && dept.isActive),
  );
  return {
    reportTitle: report.title,
    categoryId: activeCategory,
    severityFactors: run.severityDetails?.factors ?? {},
    departmentIds: activeDepartments,
  };
}

export function LiveReviewWorkspace({
  report,
  data,
  reload,
  refreshing,
}: {
  report: ReviewerQueueItem;
  data: PublicMasterData;
  reload: () => void;
  refreshing: boolean;
}) {
  const newTabRef = useRef<HTMLButtonElement>(null);
  const currentAIRun = activeAIRun(report);
  const completedAI = currentAIRun?.status === "COMPLETED" ? currentAIRun : null;
  const {
    mode,
    setMode,
    verified,
    setVerified,
    title,
    setTitle,
    summary,
    setSummary,
    reason,
    setReason,
  } = useDecisionFields(report, data, completedAI);
  const targets = useDecisionTargets(report, completedAI, mode);
  const { selected, topMatchedTicket, setManualTarget } = targets;
  const { error, setError, stale, transitioned, busy, disabled, decide } = useReportDecision({
    report,
    mode,
    verified,
    title,
    summary,
    reason,
    selected,
    reloadTargets: targets.reloadTargets,
  });
  const usableAI = hasUsableAISuggestions(completedAI, data.categories, data.departments);

  function resetClassificationFromAI() {
    setVerified((current) => ({
      ...suggestedFieldsFromAI(report, data),
      reportTitle: current.reportTitle,
    }));
    setError("");
  }

  function fillFromAIForNewTicket() {
    resetClassificationFromAI();
    setTitle(report.title);
    setSummary(report.description);
    setMode("new");
    newTabRef.current?.focus();
  }

  function selectMatchedTicket() {
    setManualTarget(topMatchedTicket);
    setMode("existing");
    setError("");
  }

  function applySelectedTicketDefaults(ticket: ReviewerTicketSummary) {
    setVerified((current) => applyTicketClassification(current, ticket, data));
    setError("");
  }

  const model = {
    strip: {
      run: recommendationForVersion(report),
      candidateTicketNumber: topMatchedTicket?.ticketNumber,
      categories: data.categories,
      departments: data.departments,
      disabled,
      refreshing,
      onApplyNewTicket: usableAI ? fillFromAIForNewTicket : undefined,
      onSelectMatchedTicket: topMatchedTicket ? selectMatchedTicket : undefined,
      onRefresh: reload,
    },
    common: {
      usableAI,
      aiOverridden: hasAIOverrides(verified, completedAI, data.categories, data.departments),
      disabled,
      resetClassificationFromAI,
      completedAI,
      verified,
      data,
      setVerified,
    },
    newTicket: { title, setTitle, summary, setSummary },
    existingTicket: { currentAIRun, applySelectedTicketDefaults, ...targets },
    reject: { reason, disabled, setReason },
    footer: { mode, selected, disabled, busy, decide },
    notices: { error, stale, transitioned, reload },
    mode,
    disabled,
    newTabRef,
    changeMode: (value: string) => {
      setMode(value);
      setError("");
    },
  };
  return <ReviewDecisionLayout report={report} {...model} />;
}
function ReviewDecisionLayout({
  report,
  strip,
  common,
  newTicket,
  existingTicket,
  reject,
  footer,
  notices,
  mode,
  disabled,
  newTabRef,
  changeMode,
}: {
  report: ReviewerQueueItem;
  strip: ComponentProps<typeof AIRecommendationStrip>;
  common: Pick<
    ComponentProps<typeof NewDecisionTab>,
    | "usableAI"
    | "aiOverridden"
    | "disabled"
    | "resetClassificationFromAI"
    | "completedAI"
    | "verified"
    | "data"
    | "setVerified"
  >;
  newTicket: Pick<
    ComponentProps<typeof NewDecisionTab>,
    "title" | "setTitle" | "summary" | "setSummary"
  >;
  existingTicket: Omit<
    ComponentProps<typeof ExistingDecisionTab>,
    keyof ComponentProps<typeof NewDecisionTab>
  >;
  reject: ComponentProps<typeof RejectDecisionTab>;
  footer: ComponentProps<typeof ReportDecisionFooter>;
  notices: Pick<ReturnType<typeof useReportDecision>, "error" | "stale" | "transitioned"> & {
    reload: () => void;
  };
  mode: string;
  disabled: boolean;
  newTabRef: RefObject<HTMLButtonElement | null>;
  changeMode: (mode: string) => void;
}) {
  const { error, stale, transitioned, reload } = notices;
  return (
    <>
      <AIRecommendationStrip {...strip} />
      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,11fr)_minmax(0,13fr)]">
        <ReportEvidencePanel report={report} />
        <section className="campus-panel grid min-w-0 content-start overflow-clip">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-lg border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
            <h2 className="text-base font-semibold text-foreground">การตัดสินใจของผู้ตรวจสอบ</h2>
            <p className="text-xs text-muted-foreground tabular-nums">
              กำลังตรวจสอบเวอร์ชัน{" "}
              <span className="font-mono font-medium text-foreground tabular-nums">
                v{report.version}
              </span>
            </p>
          </div>
          <div className="grid min-w-0 gap-4 p-4 sm:p-5">
            {stale && (
              <div className="grid gap-2">
                <ErrorNotice
                  message={
                    stale.current === undefined
                      ? staleWarning
                      : `${staleWarning} คุณกำลังตรวจ v${stale.expected} แต่เวอร์ชันล่าสุดคือ v${stale.current}`
                  }
                />
                <Button variant="outline" className="justify-self-start" onClick={reload}>
                  โหลดข้อมูลล่าสุด
                </Button>
              </div>
            )}
            <Tabs value={mode} onValueChange={changeMode} className="grid min-w-0 gap-4">
              <DecisionTabsList disabled={disabled} newTabRef={newTabRef} />

              <NewDecisionTab {...common} {...newTicket} />
              <ExistingDecisionTab
                key={existingTicket.targetRefresh}
                {...common}
                {...existingTicket}
              />
              <RejectDecisionTab {...reject} />
            </Tabs>

            {error && <ErrorNotice message={error} />}
            {transitioned && (
              <Button asChild variant="outline" className="justify-self-start">
                <Link href="/reviewer">กลับคิวตรวจสอบ</Link>
              </Button>
            )}
          </div>
          <ReportDecisionFooter {...footer} />
        </section>
      </div>
    </>
  );
}

function recommendationForVersion(report: ReviewerQueueItem) {
  return report.latestAiRun && report.latestAiRun.reportVersion !== report.version
    ? { ...report.latestAiRun, isOutdated: true }
    : report.latestAiRun;
}

function applyTicketClassification(
  current: ReviewedReportFields,
  ticket: ReviewerTicketSummary,
  data: PublicMasterData,
): ReviewedReportFields {
  const activeCategory = data.categories.some(
    (item) => item.id === ticket.categoryId && item.isActive,
  )
    ? ticket.categoryId
    : "";
  const activeDepartmentIds = ticket.departments
    .map((item) => item.departmentId)
    .filter((id) => data.departments.some((dept) => dept.id === id && dept.isActive));
  return {
    ...current,
    categoryId: activeCategory || current.categoryId,
    severityFactors: ticket.severityAssessment.factors,
    departmentIds: activeDepartmentIds.length ? activeDepartmentIds : current.departmentIds,
  };
}

function useDecisionFields(
  report: ReviewerQueueItem,
  data: PublicMasterData,
  completedAI: ReviewerQueueItem["latestAiRun"],
) {
  const [mode, setMode] = useState(
    report.requestedTargetTicketNumber || completedAI?.matchDecision === "MATCHED"
      ? "existing"
      : "new",
  );
  const [reviewed, setVerified] = useState<ReviewedReportFields>(() => ({
    ...suggestedFieldsFromAI(report, data),
    severityFactors: {},
  }));
  const verified = {
    ...reviewed,
    severityFactors: Object.keys(reviewed.severityFactors).length
      ? reviewed.severityFactors
      : (completedAI?.severityDetails?.factors ?? {}),
  };
  const [title, setTitle] = useState(report.title);
  const [summary, setSummary] = useState(report.description);
  const [reason, setReason] = useState("");
  return {
    mode,
    setMode,
    verified,
    setVerified,
    title,
    setTitle,
    summary,
    setSummary,
    reason,
    setReason,
  };
}
