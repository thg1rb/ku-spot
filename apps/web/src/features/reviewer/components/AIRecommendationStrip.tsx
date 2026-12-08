"use client";

import { useState } from "react";
import { AlertCircle, Clock, Info, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { AIAnalysisRunDetail } from "@/lib/api/reports";
import type { AIAnalysisRun, Category, Department } from "@/types/domain";

export type ReviewerAIRun = AIAnalysisRun | AIAnalysisRunDetail;

import { CompletedRecommendation } from "./CompletedRecommendation";

export type AIRecommendationProps = {
  run?: ReviewerAIRun | null;
  manual?: boolean;
  candidateTicketNumber?: string;
  categories: Category[];
  departments: Department[];
  disabled: boolean;
  refreshing?: boolean;
  onApplyNewTicket?: () => void;
  onSelectMatchedTicket?: () => void;
  onRefresh?: () => void;
};

export function AIRecommendationStrip({
  run,
  manual = false,
  candidateTicketNumber,
  categories,
  departments,
  disabled,
  refreshing = false,
  onApplyNewTicket,
  onSelectMatchedTicket,
  onRefresh,
}: AIRecommendationProps) {
  const [expanded, setExpanded] = useState(false);

  if (manual || !run) {
    return (
      <div
        role="status"
        className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/45 px-4 py-2.5 text-sm text-muted-foreground"
      >
        <Info className="size-4 shrink-0" aria-hidden="true" />
        <span>ยังไม่มีผลวิเคราะห์จาก AI สำหรับรายงานนี้ — คุณสามารถตรวจสอบและกรอกข้อมูลด้วยตนเองได้ทันที</span>
      </div>
    );
  }

  if (run.isOutdated) {
    return (
      <div
        role="status"
        className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/45 px-4 py-2.5 text-sm text-muted-foreground"
      >
        <span className="flex items-center gap-2">
          <Info className="size-4 shrink-0" aria-hidden="true" />
          ผลวิเคราะห์ AI ก่อนหน้าล้าสมัยหลังผู้แจ้งแก้ไขรายงาน — กรุณารอผลวิเคราะห์ใหม่หรือกรอกข้อมูลด้วยตนเอง
        </span>
        {onRefresh && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={refreshing}
            onClick={onRefresh}
          >
            <RefreshCw className={refreshing ? "animate-spin" : undefined} aria-hidden="true" />
            {refreshing ? "กำลังรีเฟรช…" : "รีเฟรชผล AI"}
          </Button>
        )}
      </div>
    );
  }

  if (run.status === "PENDING") {
    return <PendingRecommendation {...{ onRefresh, refreshing }} />;
  }

  if (run.status === "FAILED") {
    return (
      <Alert data-tone="warning">
        <AlertCircle aria-hidden="true" />
        <AlertDescription>AI วิเคราะห์ไม่สำเร็จ — กรุณาตรวจสอบและกรอกข้อมูลด้วยตนเอง</AlertDescription>
      </Alert>
    );
  }

  return (
    <CompletedRecommendation
      {...{
        run,
        categories,
        departments,
        candidateTicketNumber,
        disabled,
        onApplyNewTicket,
        onSelectMatchedTicket,
        expanded,
        setExpanded,
      }}
    />
  );
}

function PendingRecommendation({
  onRefresh,
  refreshing,
}: Pick<AIRecommendationProps, "onRefresh" | "refreshing">) {
  return (
    <Alert data-tone="info">
      <Clock aria-hidden="true" />
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        <span>AI กำลังวิเคราะห์รายงานนี้ — คุณสามารถตรวจสอบและดำเนินการด้วยตนเองได้ทันที</span>
        {onRefresh && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={refreshing}
            onClick={onRefresh}
          >
            <RefreshCw className={refreshing ? "animate-spin" : undefined} aria-hidden="true" />
            {refreshing ? "กำลังรีเฟรช…" : "รีเฟรชผล AI"}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
