"use client";

import { ReviewerAccess } from "../liveReviewer";
import { LiveReviewerReport } from "./LiveReviewerReport";

import { BackButton } from "@/components/shared/BackButton";
import { CampusHeading } from "@/components/shared/CampusHeading";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { ClipboardCheck, Copy, Info, RotateCcw } from "lucide-react";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { AccessNotice, ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { TextField } from "@/components/shared/FormControls";
import { EmptyState } from "@/components/shared/EmptyState";
import { ReportStatusBadge } from "@/components/shared/Badges";
import { SoDGuardBanner } from "@/components/shared/SoDGuardBanner";
import { EvidenceGallery } from "@/features/reports";
import { CampusMap } from "@/features/map";
import { rankSimilarActiveTickets } from "@/lib/ai/mockAiService";
import {
  canReviewReport,
  canReviewOrManageTicket,
  isActiveTicket,
  isExclusiveAdmin,
} from "@/lib/domain/permissions";
import { isSeverity } from "@/lib/domain/validation";
import { formatThaiDateTime } from "@/lib/format";
import { usePrototype } from "@/lib/store/PrototypeStore";
import type { StoreAction } from "@/lib/store/mutations";
import type { AIAnalysisRun, Report, Ticket } from "@/types/domain";
import { AIRecommendationStrip } from "../components/AIRecommendationStrip";
import {
  ReportClassificationFields,
  hasAIOverrides,
  hasUsableAISuggestions,
  type ReviewedReportFields,
} from "../components/ReportClassificationFields";
import {
  DecisionTabsList,
  RejectionReasonPresets,
  SelectedTicketSummaryBanner,
} from "../components/ReviewDecisionPrimitives";
import { SimilarTicketCard } from "../components/SimilarTicketCard";

type ReviewDecision = Extract<StoreAction, { type: "review" }>["decision"];

function suggestedFields(report: Report, run?: AIAnalysisRun): ReviewedReportFields {
  return {
    reportTitle: report.title || report.aiGeneratedTitle || "",
    categoryId: run?.suggestedCategoryId ?? "",
    severity: run?.suggestedSeverity ?? "",
    departmentIds: run?.recommendedDepartmentIds ?? [],
  };
}

function PrototypeReviewWorkspace({ report, blocked }: { report: Report; blocked: boolean }) {
  const { state, user, dispatch } = usePrototype();
  const router = useRouter();
  const action = useActionFeedback();
  const run = state?.aiRuns.find(
    (item) =>
      item.reportId === report.id && item.reportVersion === report.version && !item.isOutdated,
  );
  const targets =
    state?.tickets.filter(
      (ticket) =>
        isActiveTicket(ticket.status) &&
        canReviewOrManageTicket(user, ticket, state.reports).allowed,
    ) ?? [];
  const target = [run?.candidateTicketId, report.requestedTargetTicketId].find((id) =>
    targets.some((ticket) => ticket.id === id),
  );
  const [loadedVersion, setLoadedVersion] = useState(report.version);
  const [mode, setMode] = useState(target ? "existing" : "new");
  const [ticketId, setTicketId] = useState(target ?? "");
  const [showManualTickets, setShowManualTickets] = useState(false);
  const newTabRef = useRef<HTMLButtonElement>(null);
  const [reviewed, setReviewed] = useState(() => suggestedFields(report, run));
  const [title, setTitle] = useState(
    run?.ticketCandidateDraft?.suggestedTitle ?? report.title ?? "",
  );
  const [summary, setSummary] = useState(
    run?.ticketCandidateDraft?.suggestedSummary ??
      (run?.status === "COMPLETED" ? report.description : ""),
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  if (!state) return null;

  const disabled = blocked || report.status !== "PENDING_REVIEW";
  const stale = loadedVersion !== report.version;
  const { reportTitle, severity } = reviewed;
  const activeCategory =
    state.categories.find((item) => item.id === reviewed.categoryId && item.isActive)?.id ?? "";
  const activeDepartments = reviewed.departmentIds.filter((id) =>
    state.departments.some((item) => item.id === id && item.isActive),
  );
  const categoryChanged =
    run?.status === "COMPLETED" && !!activeCategory && activeCategory !== run.suggestedCategoryId;
  const candidates =
    mode === "existing" && run?.status === "COMPLETED"
      ? categoryChanged
        ? rankSimilarActiveTickets(
            report,
            { ...state, tickets: targets },
            run.createdAt,
            activeCategory,
          )
        : (run.similarCandidates ?? rankSimilarActiveTickets(report, state, run.createdAt))
      : [];
  const similarTickets = candidates.flatMap((candidate) => {
    const ticket = targets.find((item) => item.id === candidate.ticketId);
    return ticket ? [{ ticket, similarity: candidate.similarity }] : [];
  });
  const manualTickets = targets.filter(
    (ticket) => !similarTickets.some((candidate) => candidate.ticket.id === ticket.id),
  );
  const selectedTicket = targets.find((ticket) => ticket.id === ticketId);
  const matchedCandidate = targets.find((ticket) => ticket.id === run?.candidateTicketId);
  const fieldsDisabled = disabled || stale || action.pending;
  const staleWarning = "รายงานนี้ถูกผู้แจ้งแก้ไขระหว่างที่คุณกำลังตรวจสอบ กรุณาโหลดข้อมูลล่าสุดก่อนยืนยันหรือปฏิเสธ";
  const requestedTicket = state.tickets.find(
    (ticket) => ticket.id === report.requestedTargetTicketId,
  );
  const currentFields = {
    ...reviewed,
    categoryId: activeCategory,
    departmentIds: activeDepartments,
  };
  const usableAI = hasUsableAISuggestions(run, state.categories, state.departments);
  const aiOverridden = hasAIOverrides(currentFields, run, state.categories, state.departments);

  function resetClassificationFromAI() {
    setReviewed((current) => ({
      ...suggestedFields(report, run),
      reportTitle: current.reportTitle,
    }));
    setError("");
  }

  function fillFromAIForNewTicket() {
    setReviewed((current) => ({
      ...suggestedFields(report, run),
      reportTitle: current.reportTitle,
    }));
    setTitle(run?.ticketCandidateDraft?.suggestedTitle ?? report.title ?? "");
    setSummary(run?.ticketCandidateDraft?.suggestedSummary ?? report.description ?? "");
    setMode("new");
    setError("");
    newTabRef.current?.focus();
  }

  function fillFromAIForMatchedTicket() {
    if (!matchedCandidate) return;
    setReviewed((current) => ({
      ...suggestedFields(report, run),
      reportTitle: current.reportTitle,
    }));
    setTicketId(matchedCandidate.id);
    setMode("existing");
    setError("");
  }

  function applySelectedTicketDefaults(ticket: Ticket) {
    const ticketCategory = state?.categories.some(
      (item) => item.id === ticket.categoryId && item.isActive,
    )
      ? ticket.categoryId
      : "";
    const ticketDepts = ticket.departments
      .map((item) => item.departmentId)
      .filter((id) => state?.departments.some((dept) => dept.id === id && dept.isActive));
    setReviewed((current) => ({
      ...current,
      categoryId: ticketCategory || current.categoryId,
      severity: ticket.severity,
      departmentIds: ticketDepts.length ? ticketDepts : current.departmentIds,
    }));
    setError("");
  }

  function decide(decision: ReviewDecision) {
    if (stale) {
      setError(staleWarning);
      return;
    }
    void action.run(
      () => dispatch({ type: "review", id: report.id, version: loadedVersion, decision }),
      (result) => {
        if (result.ok) {
          toast.success(
            decision.kind === "reject" ? "ปฏิเสธรายงานแล้ว" : "ยืนยันรายงานและบันทึกอีเมลจำลองแล้ว",
          );
          router.push(
            decision.kind === "reject" ? "/reviewer" : `/reviewer/tickets/${result.publicNumber}`,
          );
        } else setError(result.message);
      },
    );
  }

  function confirm(kind: "existing" | "new") {
    if (stale) {
      setError(staleWarning);
      return;
    }
    if (kind === "existing" && !selectedTicket) {
      setError("กรุณาเลือกเรื่องที่เปิดอยู่");
      return;
    }
    if (!activeCategory || !isSeverity(severity)) {
      setError("กรุณาเลือกประเภทปัญหาและความรุนแรง");
      return;
    }
    if (!activeDepartments.length) {
      setError("กรุณาเลือกหน่วยงานที่เปิดใช้งานอย่างน้อย 1 แห่ง");
      return;
    }
    const verified = {
      reportTitle,
      categoryId: activeCategory,
      severity,
      departmentIds: activeDepartments,
    };
    decide(
      kind === "existing" ? { ...verified, kind, ticketId } : { ...verified, kind, title, summary },
    );
  }

  function ticketCard(ticket: Ticket, ranking?: { rank: number; similarity: number }) {
    const confirmed =
      state?.reports.filter((item) => item.ticketId === ticket.id && item.status === "CONFIRMED") ??
      [];
    return (
      <SimilarTicketCard
        key={ticket.id}
        ticket={ticket}
        ranking={ranking}
        photo={confirmed[0]?.images[0]}
        reportCount={confirmed.length}
        category={
          state?.categories.find((item) => item.id === ticket.categoryId)?.name ?? "ไม่ระบุประเภท"
        }
        selected={ticketId === ticket.id}
        disabled={fieldsDisabled}
        onSelect={() => {
          setTicketId(ticket.id);
          setError("");
        }}
      />
    );
  }

  return (
    <>
      <AIRecommendationStrip
        run={run}
        candidateTicketNumber={matchedCandidate?.ticketNumber}
        categories={state.categories}
        departments={state.departments}
        disabled={fieldsDisabled}
        onApplyNewTicket={usableAI ? fillFromAIForNewTicket : undefined}
        onSelectMatchedTicket={
          run?.status === "COMPLETED" && matchedCandidate ? fillFromAIForMatchedTicket : undefined
        }
      />
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,11fr)_minmax(0,13fr)]">
        <section className="campus-panel grid min-w-0 content-start gap-3 p-4 sm:p-5">
          <p className="text-xs font-medium text-muted-foreground">รายละเอียดรายงานจากผู้แจ้ง</p>
          <h2 className="text-lg font-semibold leading-snug">
            {report.title || report.aiGeneratedTitle || "รายละเอียดและหลักฐาน"}
          </h2>
          <p className="text-sm text-muted-foreground">
            @{state.users.find((item) => item.id === report.reporterId)?.username} · ส่ง{" "}
            {formatThaiDateTime(report.submittedAt)} · อัปเดต {formatThaiDateTime(report.updatedAt)}
          </p>
          {requestedTicket && (
            <p data-tone="info" className="rounded-lg border px-3 py-2 text-sm">
              ผู้แจ้งเริ่มจากเรื่อง{" "}
              <span className="font-mono font-medium tabular-nums" translate="no">
                {requestedTicket.ticketNumber}
              </span>
            </p>
          )}
          <p className="whitespace-pre-wrap wrap-anywhere">{report.description}</p>
          <EvidenceGallery images={report.images} />
          {report.location && (
            <>
              <p className="text-sm font-medium">
                {[report.location.locationName, report.location.detailNote]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <CampusMap point={report.location} />
            </>
          )}
        </section>

        <section className="campus-panel grid min-w-0 content-start gap-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">การตัดสินใจของผู้ตรวจสอบ</h2>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground tabular-nums">
                กำลังตรวจสอบเวอร์ชัน <span className="font-mono">v{loadedVersion}</span>
              </span>
              {!disabled && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const result = await dispatch({ type: "simulateEdit", id: report.id });
                    if (!result.ok) setError(result.message);
                  }}
                >
                  จำลองผู้แจ้งแก้ไขรายงานตอนนี้
                </Button>
              )}
            </div>
          </div>

          {stale && (
            <div className="grid gap-2">
              <ErrorNotice message={staleWarning} />
              <Button
                variant="outline"
                className="justify-self-start"
                onClick={() => {
                  setLoadedVersion(report.version);
                  setError("");
                  setReviewed(suggestedFields(report, run));
                  setTitle(run?.ticketCandidateDraft?.suggestedTitle ?? report.title ?? "");
                  setSummary(
                    run?.ticketCandidateDraft?.suggestedSummary ??
                      (run?.status === "COMPLETED" ? report.description : ""),
                  );
                  setTicketId(target ?? "");
                }}
              >
                โหลดข้อมูลล่าสุด
              </Button>
            </div>
          )}

          {error && (!stale || error !== staleWarning) && <ErrorNotice message={error} />}

          <Tabs
            value={mode}
            onValueChange={(value) => {
              setMode(value);
              setError("");
            }}
            className="grid min-w-0 gap-4"
          >
            <DecisionTabsList disabled={fieldsDisabled} newTabRef={newTabRef} />

            <TabsContent value="new" className="grid min-w-0 gap-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="grid gap-0.5">
                  <h3 className="text-sm font-semibold">ข้อมูล Ticket ใหม่ที่จะสร้าง</h3>
                  <p className="text-xs text-muted-foreground">
                    ตรวจสอบหรือปรับแก้ข้อมูลที่จะใช้เปิด Ticket ใหม่
                  </p>
                </div>
                {usableAI &&
                  (aiOverridden ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={fieldsDisabled}
                      onClick={resetClassificationFromAI}
                    >
                      <RotateCcw aria-hidden="true" />
                      คืนค่าตามที่ AI แนะนำ
                    </Button>
                  ) : (
                    <Badge variant="outline" data-tone="indigo">
                      เติมค่าจาก AI แล้ว
                    </Badge>
                  ))}
              </div>
              <FieldGroup className="gap-3.5">
                <TextField
                  label="ชื่อเรื่อง"
                  required
                  value={title}
                  onChange={setTitle}
                  disabled={fieldsDisabled}
                />
                <TextField
                  label="สรุปเรื่อง"
                  required
                  multiline
                  value={summary}
                  onChange={setSummary}
                  disabled={fieldsDisabled}
                />
              </FieldGroup>
              <ReportClassificationFields
                run={run}
                fields={currentFields}
                categories={state.categories}
                departments={state.departments}
                disabled={fieldsDisabled}
                onChange={(patch) => {
                  setReviewed((current) => ({ ...current, ...patch }));
                  setError("");
                }}
              />
              <div className="border-t pt-3">
                <Button disabled={disabled || action.pending} onClick={() => confirm("new")}>
                  <ActionLabel pending={action.pending}>ยืนยันสร้าง Ticket ใหม่</ActionLabel>
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="existing" className="grid min-w-0 gap-4">
              <div className="grid min-w-0 gap-3">
                <h3 className="text-sm font-semibold">1. เลือกเรื่องที่เปิดอยู่</h3>
                {selectedTicket && (
                  <SelectedTicketSummaryBanner
                    ticketNumber={selectedTicket.ticketNumber}
                    title={selectedTicket.title}
                    status={selectedTicket.status}
                    severity={selectedTicket.severity}
                    categoryName={
                      state.categories.find((item) => item.id === selectedTicket.categoryId)
                        ?.name ?? "ไม่ระบุประเภท"
                    }
                    departmentNames={selectedTicket.departments
                      .map(
                        (dept) =>
                          state.departments.find((item) => item.id === dept.departmentId)?.name,
                      )
                      .filter((name): name is string => Boolean(name))}
                  />
                )}
                {similarTickets.length > 0 && (
                  <section aria-labelledby="similar-tickets-heading" className="grid min-w-0 gap-2">
                    <h4
                      id="similar-tickets-heading"
                      className="text-xs font-semibold text-muted-foreground"
                    >
                      เรื่องที่คล้ายกันที่ AI แนะนำ (สูงสุด 3 อันดับ)
                    </h4>
                    <ol className="grid min-w-0 gap-3">
                      {similarTickets.map(({ ticket, similarity }, index) =>
                        ticketCard(ticket, { rank: index + 1, similarity }),
                      )}
                    </ol>
                  </section>
                )}
                {similarTickets.length === 0 && (
                  <Alert data-tone="neutral">
                    <Info aria-hidden="true" />
                    <AlertDescription className="grid gap-2">
                      <p>
                        {run?.status === "FAILED"
                          ? "AI จัดอันดับเรื่องที่คล้ายกันไม่ได้"
                          : "ระบบไม่มีเรื่องเดิมที่จะแนะนำโดยอัตโนมัติ"}{" "}
                        หากไม่พบเรื่องที่ตรงกัน สามารถกรอกข้อมูลเพื่อสร้างเรื่องใหม่ได้
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        className="justify-self-start"
                        onClick={() => {
                          setMode("new");
                          setError("");
                          newTabRef.current?.focus();
                        }}
                      >
                        สลับไปสร้างเรื่องใหม่
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}
                {manualTickets.length > 0 && (
                  <section className="grid min-w-0 gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      className="justify-self-start"
                      aria-expanded={showManualTickets}
                      aria-controls="other-active-tickets"
                      onClick={() => setShowManualTickets((open) => !open)}
                    >
                      {showManualTickets ? "ซ่อนเรื่องที่เปิดอยู่อื่น ๆ" : "ดูเรื่องที่เปิดอยู่อื่น ๆ"}
                    </Button>
                    <div id="other-active-tickets" hidden={!showManualTickets}>
                      {showManualTickets && (
                        <ul aria-label="เรื่องที่เปิดอยู่อื่น ๆ" className="grid min-w-0 gap-3">
                          {manualTickets.map((ticket) => ticketCard(ticket))}
                        </ul>
                      )}
                    </div>
                  </section>
                )}
              </div>

              <Separator />

              <div className="grid min-w-0 gap-3 rounded-xl border border-border bg-muted/25 p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="grid gap-1">
                    <h3 className="text-sm font-semibold">2. ข้อมูลจำแนกรายงาน (บันทึกประวัติเท่านั้น)</h3>
                    <p className="text-xs text-muted-foreground">
                      ประเภทปัญหา ความรุนแรง และหน่วยงานที่ยืนยันจะบันทึกในประวัติการตรวจสอบรายงาน
                      โดยเรื่องเดิมยังใช้ข้อมูลเดิม
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {selectedTicket && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={fieldsDisabled}
                        onClick={() => applySelectedTicketDefaults(selectedTicket)}
                      >
                        <Copy aria-hidden="true" />
                        ใช้ค่าตามเรื่องที่เลือก
                      </Button>
                    )}
                    {usableAI && aiOverridden && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={fieldsDisabled}
                        onClick={resetClassificationFromAI}
                      >
                        <RotateCcw aria-hidden="true" />
                        คืนค่าตาม AI
                      </Button>
                    )}
                  </div>
                </div>
                <ReportClassificationFields
                  run={run}
                  fields={currentFields}
                  categories={state.categories}
                  departments={state.departments}
                  disabled={fieldsDisabled}
                  reportTitleHint="ชื่อรายงานย่อยที่จะบันทึกภายใต้เรื่องเดิมที่เลือก"
                  onChange={(patch) => {
                    setReviewed((current) => ({ ...current, ...patch }));
                    setError("");
                  }}
                />
              </div>

              {(similarTickets.length > 0 || showManualTickets || selectedTicket) && (
                <div className="border-t pt-3">
                  <Button disabled={disabled || action.pending} onClick={() => confirm("existing")}>
                    <ActionLabel pending={action.pending}>ยืนยันและรวมเข้า Ticket เดิม</ActionLabel>
                  </Button>
                </div>
              )}
            </TabsContent>

            <TabsContent value="reject" className="grid min-w-0 gap-3.5">
              <div className="grid gap-0.5">
                <h3 className="text-sm font-semibold">ระบุเหตุผลที่ไม่รับรายงานนี้</h3>
                <p className="text-xs text-muted-foreground">
                  รายงานจะถูกเปลี่ยนสถานะเป็นไม่ผ่านการตรวจสอบ และแสดงเหตุผลนี้ให้ผู้แจ้งทราบ
                </p>
              </div>
              <RejectionReasonPresets
                value={reason}
                disabled={fieldsDisabled}
                onSelect={setReason}
              />
              <TextField
                label="เหตุผลการปฏิเสธ"
                required
                multiline
                value={reason}
                onChange={setReason}
                disabled={fieldsDisabled}
              />
              <div className="border-t pt-3">
                <Button
                  variant="destructive"
                  disabled={disabled || action.pending}
                  onClick={() => decide({ kind: "reject", reason })}
                >
                  <ActionLabel pending={action.pending}>ปฏิเสธรายงาน</ActionLabel>
                </Button>
              </div>
            </TabsContent>
          </Tabs>
        </section>
      </div>
    </>
  );
}

function PrototypeReviewerReport({ reportNumber }: { reportNumber: string }) {
  const { state, user } = usePrototype();
  if (!state || !user?.roles.includes("REVIEWER") || isExclusiveAdmin(user))
    return <AccessNotice loggedIn={!!user} path={`/reviewer/reports/${reportNumber}`} />;
  const report = state.reports.find((item) => item.reportNumber === reportNumber);
  if (!report || !["PENDING_REVIEW", "CONFIRMED", "REJECTED"].includes(report.status))
    return (
      <PageFrame>
        <BackButton href="/reviewer" label="กลับคิวตรวจสอบ" />
        <EmptyState title="ไม่พบรายงานที่ตรวจสอบได้" />
      </PageFrame>
    );
  const guard = canReviewReport(user, report);
  return (
    <PageFrame>
      <BackButton
        href="/reviewer"
        label="กลับคิวตรวจสอบ"
        breadcrumb={{ parent: "คิวตรวจสอบ", current: reportNumber }}
      />
      <CampusHeading
        title="ตรวจสอบรายงาน"
        context="คิวตรวจสอบรายงาน"
        icon={ClipboardCheck}
        badges={
          <>
            <span className="font-mono text-sm font-medium tabular-nums" translate="no">
              {report.reportNumber}
            </span>
            <ReportStatusBadge status={report.status} />
          </>
        }
      />
      {!guard.allowed && <SoDGuardBanner reason={guard.reason} />}
      <PrototypeReviewWorkspace
        key={`${report.id}:${user.id}`}
        report={report}
        blocked={!guard.allowed}
      />
    </PageFrame>
  );
}

export default function ReviewerReportScreen({ reportNumber }: { reportNumber: string }) {
  return (
    <ReviewerAccess
      path={`/reviewer/reports/${reportNumber}`}
      live={(userId) => (
        <LiveReviewerReport reportNumber={reportNumber} key={`${userId}:${reportNumber}`} />
      )}
      prototype={<PrototypeReviewerReport reportNumber={reportNumber} />}
    />
  );
}
