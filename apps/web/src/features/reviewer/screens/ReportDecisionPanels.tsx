"use client";

import { Copy, RotateCcw } from "lucide-react";
import { TextField } from "@/components/shared/FormControls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { TabsContent } from "@/components/ui/tabs";
import { type PublicMasterData } from "@/lib/api/masterdata";
import { type ReviewerQueueItem, type ReviewerTicketSummary } from "@/lib/api/reviewer";
import {
  ReportClassificationFields,
  type ReviewedReportFields,
} from "../components/ReportClassificationFields";
import {
  RejectionReasonPresets,
  SelectedTicketSummaryBanner,
} from "../components/ReviewDecisionPrimitives";

import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { EligibleTargets } from "./EligibleReviewTargets";

type SharedClassification = {
  usableAI: boolean;
  aiOverridden: boolean;
  disabled: boolean;
  resetClassificationFromAI: () => void;
  completedAI: ReviewerQueueItem["latestAiRun"];
  verified: ReviewedReportFields;
  data: PublicMasterData;
  setVerified: Dispatch<SetStateAction<ReviewedReportFields>>;
};

export function NewDecisionTab({
  usableAI,
  aiOverridden,
  disabled,
  resetClassificationFromAI,
  title,
  setTitle,
  summary,
  setSummary,
  completedAI,
  verified,
  data,
  setVerified,
}: SharedClassification & {
  title: string;
  setTitle: Dispatch<SetStateAction<string>>;
  summary: string;
  setSummary: Dispatch<SetStateAction<string>>;
}) {
  return (
    <TabsContent value="new" className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <h3 className="text-sm font-semibold">ข้อมูล Ticket ใหม่ที่จะสร้าง</h3>
          <p className="text-xs text-muted-foreground">
            กำหนดชื่อเรื่อง สรุปปัญหา ประเภท ความรุนแรง และหน่วยงานที่รับผิดชอบสำหรับเรื่องใหม่
          </p>
        </div>
        {usableAI &&
          (aiOverridden ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={resetClassificationFromAI}
            >
              <RotateCcw aria-hidden="true" />
              คืนค่าตามที่ AI แนะนำ
            </Button>
          ) : (
            <Badge variant="outline" data-tone="neutral">
              เติมค่าจาก AI แล้ว
            </Badge>
          ))}
      </div>
      <FieldGroup className="gap-3.5">
        <TextField
          label="ชื่อเรื่องใหม่"
          required
          value={title}
          onChange={setTitle}
          disabled={disabled}
        />
        <TextField
          label="สรุปปัญหา"
          required
          multiline
          value={summary}
          onChange={setSummary}
          disabled={disabled}
        />
      </FieldGroup>
      <div className="border-t border-border pt-4">
        <ReportClassificationFields
          run={completedAI}
          fields={verified}
          categories={data.categories}
          departments={data.departments}
          disabled={disabled}
          onChange={(patch) => setVerified((current) => ({ ...current, ...patch }))}
        />
      </div>
    </TabsContent>
  );
}

export function ExistingDecisionTab({
  selected,
  targetRefresh,
  currentAIRun,
  aiCandidates,
  recommendedTargets,
  hint,
  unavailableTargets,
  toggleTarget,
  disabled,
  applySelectedTicketDefaults,
  usableAI,
  aiOverridden,
  resetClassificationFromAI,
  completedAI,
  verified,
  data,
  setVerified,
}: SharedClassification &
  Omit<ComponentProps<typeof EligibleTargets>, "onSelect" | "disabled"> & {
    targetRefresh: number;
    toggleTarget: (ticket: ReviewerTicketSummary) => void;
    applySelectedTicketDefaults: (ticket: ReviewerTicketSummary) => void;
  }) {
  return (
    <TabsContent value="existing" className="grid min-w-0 gap-4">
      <div className="grid min-w-0 gap-3">
        <h3 className="text-sm font-semibold">1. เลือกเรื่องที่เปิดอยู่</h3>
        {selected && (
          <SelectedTicketSummaryBanner
            ticketNumber={selected.ticketNumber}
            title={selected.title}
            status={selected.status}
            severity={selected.severity}
            categoryName={selected.categoryName}
            departmentNames={selected.departments.map((item) => item.name)}
          />
        )}
        <EligibleTargets
          key={targetRefresh}
          currentAIRun={currentAIRun}
          aiCandidates={aiCandidates}
          recommendedTargets={recommendedTargets}
          hint={hint}
          unavailableTargets={unavailableTargets}
          selected={selected}
          onSelect={toggleTarget}
          disabled={disabled}
        />
      </div>

      <div className="grid min-w-0 gap-3 border-t border-border pt-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="grid gap-1">
            <h3 className="text-sm font-semibold">2. ข้อมูลจำแนกรายงาน (บันทึกประวัติเท่านั้น)</h3>
            <p className="text-xs text-muted-foreground">
              ประเภทปัญหา ความรุนแรง และหน่วยงานที่ยืนยันจะบันทึกในประวัติการตรวจสอบรายงาน
              โดยเรื่องเดิมยังใช้ข้อมูลเดิม
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {selected && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => applySelectedTicketDefaults(selected)}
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
                disabled={disabled}
                onClick={resetClassificationFromAI}
              >
                <RotateCcw aria-hidden="true" />
                คืนค่าตาม AI
              </Button>
            )}
          </div>
        </div>
        <ReportClassificationFields
          run={completedAI}
          fields={verified}
          categories={data.categories}
          departments={data.departments}
          disabled={disabled}
          reportTitleHint="ชื่อรายงานย่อยที่จะบันทึกภายใต้เรื่องเดิมที่เลือก"
          onChange={(patch) => setVerified((current) => ({ ...current, ...patch }))}
        />
      </div>
    </TabsContent>
  );
}

export function RejectDecisionTab({
  reason,
  disabled,
  setReason,
}: {
  reason: string;
  disabled: boolean;
  setReason: (value: string) => void;
}) {
  return (
    <TabsContent value="reject" className="grid min-w-0 gap-3.5">
      <div className="grid gap-0.5">
        <h3 className="text-sm font-semibold">ระบุเหตุผลที่ไม่รับรายงานนี้</h3>
        <p className="text-xs text-muted-foreground">
          รายงานจะถูกเปลี่ยนสถานะเป็นไม่ผ่านการตรวจสอบ และแสดงเหตุผลนี้ให้ผู้แจ้งทราบ
        </p>
      </div>
      <RejectionReasonPresets value={reason} disabled={disabled} onSelect={setReason} />
      <TextField
        label="เหตุผลที่ปฏิเสธ"
        multiline
        required
        value={reason}
        onChange={setReason}
        disabled={disabled}
      />
    </TabsContent>
  );
}

export function ReportDecisionFooter({
  mode,
  selected,
  disabled,
  busy,
  decide,
}: {
  mode: string;
  selected: ReviewerTicketSummary | undefined;
  disabled: boolean;
  busy: boolean;
  decide: () => Promise<void>;
}) {
  function decisionLabel() {
    if (busy) return "กำลังบันทึก…";
    if (mode === "reject") return "ปฏิเสธรายงาน";
    if (mode === "existing") return "ยืนยันเข้าเรื่องเดิม";
    return "ยืนยันเปิดเรื่องใหม่";
  }

  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-b-lg border-t border-border bg-card/95 px-4 py-3 sm:px-5">
      {mode === "existing" ? (
        <p className="text-xs text-muted-foreground">
          {selected ? (
            <>
              เลือก:{" "}
              <span className="font-mono font-medium text-foreground tabular-nums">
                {selected.ticketNumber}
              </span>
            </>
          ) : (
            "ยังไม่ได้เลือกเรื่อง"
          )}
        </p>
      ) : (
        <span />
      )}
      <Button
        variant={mode === "reject" ? "destructive" : "default"}
        disabled={disabled}
        onClick={() => void decide()}
      >
        {decisionLabel()}
      </Button>
    </div>
  );
}
