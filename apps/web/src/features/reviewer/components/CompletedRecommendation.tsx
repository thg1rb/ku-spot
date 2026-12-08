"use client";

import { useId } from "react";
import { ArrowDownToLine, ChevronDown, ChevronUp, GitMerge } from "lucide-react";
import { SeverityBadge } from "@/components/shared/Badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AIAnalysisRunDetail } from "@/lib/api/reports";
import type { Category, Department } from "@/types/domain";

import type { AIRecommendationProps, ReviewerAIRun } from "./AIRecommendationStrip";

function isDetailedRun(run: ReviewerAIRun): run is AIAnalysisRunDetail {
  return "recommendedDepartments" in run;
}

export function CompletedRecommendation({
  run,
  categories,
  departments,
  candidateTicketNumber,
  disabled,
  onApplyNewTicket,
  onSelectMatchedTicket,
  expanded,
  setExpanded,
}: {
  run: ReviewerAIRun;
  categories: Category[];
  departments: Department[];
  expanded: boolean;
  setExpanded: React.Dispatch<React.SetStateAction<boolean>>;
} & Pick<
  AIRecommendationProps,
  "candidateTicketNumber" | "disabled" | "onApplyNewTicket" | "onSelectMatchedTicket"
>) {
  const headingId = useId();
  const detailsId = useId();
  const presentation = describeRecommendation(run, categories, departments, candidateTicketNumber);
  const { isMatched, hasDetails } = presentation;
  return (
    <section aria-labelledby={headingId} className="campus-panel min-w-0 overflow-hidden">
      <RecommendationHeader
        {...{
          headingId,
          detailsId,
          isMatched,
          hasDetails,
          candidateTicketNumber,
          disabled,
          onApplyNewTicket,
          onSelectMatchedTicket,
          expanded,
          setExpanded,
        }}
      />
      <RecommendationSummary {...presentation} {...{ run, candidateTicketNumber }} />
      {hasDetails && expanded && (
        <RecommendationDetails {...presentation} {...{ detailsId, run }} />
      )}
    </section>
  );
}

function describeRecommendation(
  run: ReviewerAIRun,
  categories: Category[],
  departments: Department[],
  candidateTicketNumber?: string,
) {
  const detailed = isDetailedRun(run) ? run : undefined;
  const draftTitle =
    !detailed && "ticketCandidateDraft" in run ? run.ticketCandidateDraft?.suggestedTitle : null;
  const suggestedCategory = categories.find((item) => item.id === run.suggestedCategoryId);
  const alternativeCategory = categories.find(
    (item) => item.id === run.alternativeCategoryId && item.isActive,
  );
  const recommendedDepartments = run.recommendedDepartmentIds
    .map((id) => departments.find((item) => item.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  const detailedDepts =
    detailed?.recommendedDepartments
      .map((item) => ({
        ...item,
        name: departments.find((dept) => dept.id === item.departmentId)?.name ?? null,
      }))
      .filter((item): item is typeof item & { name: string } => Boolean(item.name)) ?? [];
  const keywords = detailed?.keywords ?? [];
  const isMatched = run.matchDecision === "MATCHED" && Boolean(candidateTicketNumber);
  const hasDetails = hasRecommendationDetails(
    detailed,
    run.severityRationale,
    alternativeCategory,
    detailedDepts,
    keywords,
    draftTitle,
  );
  return {
    detailed,
    draftTitle,
    suggestedCategory,
    alternativeCategory,
    recommendedDepartments,
    detailedDepts,
    keywords,
    isMatched,
    hasDetails,
  };
}

function RecommendationHeader({
  headingId,
  detailsId,
  isMatched,
  hasDetails,
  candidateTicketNumber,
  disabled,
  onApplyNewTicket,
  onSelectMatchedTicket,
  expanded,
  setExpanded,
}: {
  headingId: string;
  detailsId: string;
  isMatched: boolean;
  hasDetails: boolean;
  expanded: boolean;
  setExpanded: React.Dispatch<React.SetStateAction<boolean>>;
} & Pick<
  AIRecommendationProps,
  "candidateTicketNumber" | "disabled" | "onApplyNewTicket" | "onSelectMatchedTicket"
>) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/45 px-4 py-3">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <h2 id={headingId} className="text-sm font-semibold text-foreground">
          ข้อเสนอแนะจาก AI
        </h2>
        <span className="text-xs text-muted-foreground">
          ประกอบการตัดสินใจ · ผู้ตรวจสอบตัดสินใจขั้นสุดท้าย
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {isMatched && onSelectMatchedTicket && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={onSelectMatchedTicket}
          >
            <GitMerge aria-hidden="true" />
            เลือกผูกกับ {candidateTicketNumber}
          </Button>
        )}
        {onApplyNewTicket && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={onApplyNewTicket}
          >
            <ArrowDownToLine aria-hidden="true" />
            นำค่าไปกรอกเปิดเรื่องใหม่
          </Button>
        )}
        {hasDetails && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded ? (
              <>
                ซ่อนรายละเอียด <ChevronUp aria-hidden="true" />
              </>
            ) : (
              <>
                ดูเหตุผล AI <ChevronDown aria-hidden="true" />
              </>
            )}
          </Button>
        )}
      </div>
    </div>
  );
}

function RecommendationSummary({
  run,
  candidateTicketNumber,
  isMatched,
  suggestedCategory,
  recommendedDepartments,
}: {
  run: ReviewerAIRun;
  candidateTicketNumber?: string;
} & Pick<
  ReturnType<typeof describeRecommendation>,
  "isMatched" | "suggestedCategory" | "recommendedDepartments"
>) {
  return (
    <dl className="grid divide-y divide-border bg-card text-sm sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4">
      <div className="grid min-w-0 content-start gap-1 px-4 py-3">
        <dt className="text-xs font-medium text-muted-foreground">การจัดกลุ่มที่แนะนำ</dt>
        <dd className="min-w-0 font-medium wrap-anywhere">
          <MatchSummary {...{ run, isMatched, candidateTicketNumber }} />
        </dd>
      </div>

      <div className="grid min-w-0 content-start gap-1 px-4 py-3">
        <dt className="text-xs font-medium text-muted-foreground">ประเภทปัญหา</dt>
        <dd className="min-w-0 font-medium wrap-anywhere">
          {suggestedCategory ? suggestedCategory.name : "ไม่ระบุ"}
          {run.categoryConfidence != null && (
            <span className="ml-1 font-mono text-muted-foreground tabular-nums">
              ({run.categoryConfidence}%)
            </span>
          )}
        </dd>
      </div>

      <div className="grid min-w-0 content-start gap-1 px-4 py-3 sm:border-t sm:border-border xl:border-t-0">
        <dt className="text-xs font-medium text-muted-foreground">ความรุนแรง</dt>
        <dd className="flex flex-wrap items-center gap-1.5">
          {run.suggestedSeverity ? (
            <SeverityBadge level={run.suggestedSeverity} />
          ) : (
            <span className="text-muted-foreground">ไม่ระบุ</span>
          )}
        </dd>
      </div>

      <div className="grid min-w-0 content-start gap-1 px-4 py-3 sm:border-t sm:border-border xl:border-t-0">
        <dt className="text-xs font-medium text-muted-foreground">หน่วยงานที่แนะนำ</dt>
        <dd className="min-w-0 wrap-anywhere">
          {recommendedDepartments.length > 0 ? (
            recommendedDepartments.join(" · ")
          ) : (
            <span className="text-muted-foreground">ไม่มีหน่วยงานที่แนะนำ</span>
          )}
        </dd>
      </div>
    </dl>
  );
}

function RecommendationDetails({
  detailsId,
  run,
  detailed,
  alternativeCategory,
  detailedDepts,
  keywords,
  draftTitle,
}: {
  detailsId: string;
  run: ReviewerAIRun;
} & Pick<
  ReturnType<typeof describeRecommendation>,
  "detailed" | "alternativeCategory" | "detailedDepts" | "keywords" | "draftTitle"
>) {
  return (
    <div
      id={detailsId}
      className="grid gap-2 border-t border-border bg-muted/35 px-4 py-3 text-sm text-muted-foreground"
    >
      {detailed?.categoryReason && (
        <p className="wrap-anywhere">
          <span className="font-medium text-foreground">เหตุผลประเภทปัญหา:</span>{" "}
          {detailed.categoryReason}
        </p>
      )}
      {alternativeCategory && (
        <p className="wrap-anywhere">
          <span className="font-medium text-foreground">ประเภททางเลือก:</span>{" "}
          {alternativeCategory.name}
        </p>
      )}
      {run.severityRationale && (
        <p className="wrap-anywhere">
          <span className="font-medium text-foreground">เหตุผลความรุนแรง:</span>{" "}
          {run.severityRationale}
        </p>
      )}
      {detailed?.severityDetails && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium text-foreground">คะแนนความเสี่ยง:</span>
          <span className="tabular-nums">{detailed.severityDetails.riskScore.toFixed(1)}/3.0</span>
          <span className="tabular-nums">
            ความปลอดภัย {detailed.severityDetails.factors.safetyRisk}/3 · ผลกระทบ{" "}
            {detailed.severityDetails.factors.operationalImpact}/3 · ขอบเขต{" "}
            {detailed.severityDetails.factors.affectedScope}/3 · ความเร่งด่วน{" "}
            {detailed.severityDetails.factors.urgency}/3
          </span>
          {detailed.severityDetails.safetyOverrideTriggered && (
            <Badge variant="outline" data-tone="warning">
              ยกระดับด้านความปลอดภัย
            </Badge>
          )}
        </div>
      )}
      {detailedDepts.some((item) => item.reason) && (
        <div className="grid gap-1">
          <span className="font-medium text-foreground">เหตุผลการแนะนำหน่วยงาน:</span>
          <ul className="grid gap-1 pl-4 text-xs list-disc">
            {detailedDepts.map((item) => (
              <li key={item.departmentId} className="wrap-anywhere">
                <span className="font-medium text-foreground">{item.name}</span>{" "}
                <span className="font-mono tabular-nums">
                  ({Math.round(item.confidence * 100)}%)
                </span>
                {item.reason ? ` — ${item.reason}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      {keywords.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-foreground">คำสำคัญ:</span>
          {keywords.map((keyword) => (
            <Badge key={keyword} variant="outline" data-tone="neutral">
              {keyword}
            </Badge>
          ))}
        </div>
      )}
      {draftTitle && (
        <p className="wrap-anywhere">
          <span className="font-medium text-foreground">ชื่อเรื่องที่ AI ร่างไว้:</span> {draftTitle}
        </p>
      )}
    </div>
  );
}
function MatchSummary({
  run,
  isMatched,
  candidateTicketNumber,
}: {
  run: ReviewerAIRun;
  isMatched: boolean;
  candidateTicketNumber?: string;
}) {
  if (isMatched)
    return (
      <span>
        คล้าย{" "}
        <span className="font-mono tabular-nums" translate="no">
          {candidateTicketNumber}
        </span>
        {run.candidateSimilarity != null && (
          <span className="ml-1 font-mono text-muted-foreground tabular-nums">
            ({run.candidateSimilarity}%)
          </span>
        )}
      </span>
    );
  if (run.matchDecision === "NO_MATCH") return "แนะนำเปิดเรื่องใหม่";
  return <span className="text-muted-foreground">รอผู้ตรวจสอบพิจารณาจัดกลุ่ม</span>;
}

function hasRecommendationDetails(
  detailed: AIAnalysisRunDetail | undefined,
  severityRationale: ReviewerAIRun["severityRationale"],
  alternativeCategory: Category | undefined,
  detailedDepts: { reason: string | null }[],
  keywords: string[],
  draftTitle: string | null | undefined,
) {
  return Boolean(
    detailed?.categoryReason ||
    severityRationale ||
    detailed?.severityDetails ||
    alternativeCategory ||
    detailedDepts.some((item) => item.reason) ||
    keywords.length > 0 ||
    draftTitle,
  );
}
