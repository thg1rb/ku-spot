"use client";

import { ArrowUpDown, GitMerge } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { Button } from "@/components/ui/button";
import { ReviewerError, reviewerErrorMessage } from "../liveReviewer";

import { useMergeWorkspace } from "./useMergeWorkspace";
import { MergeSlots } from "./MergeSlots";
import { MergeTargetPanel } from "./MergeTargetPanel";
import { MergeConfirmation } from "./MergeConfirmation";

export function LiveReviewerMerge({
  initialSource,
  initialTarget,
}: {
  initialSource?: string;
  initialTarget?: string;
}) {
  const workspace = useMergeWorkspace({ initialSource, initialTarget });
  const { source, target, swapPair, busy, prefillError, pairConflictError, master } = workspace;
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
        <MergeSlots {...workspace.slots} />
        <MergeTargetPanel {...workspace.targetPanel} />
      </div>

      <MergeConfirmation {...workspace.confirmation} />
    </PageFrame>
  );
}
