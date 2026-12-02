"use client";

import { BackButton } from "@/components/shared/BackButton";
import { PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { ReviewerAccess } from "../liveReviewer";
import { LiveReviewerMerge } from "./LiveReviewerMerge";

function PrototypeMergeNotice() {
  return (
    <PageFrame>
      <BackButton href="/reviewer" label="กลับคิวตรวจสอบ" />
      <EmptyState title="การรวมเคสซ้ำซ้อนใช้งานได้ในโหมดเชื่อมต่อเซิร์ฟเวอร์จริง" />
    </PageFrame>
  );
}

export default function ReviewerMergeScreen({
  initialSource,
  initialTarget,
}: {
  initialSource?: string;
  initialTarget?: string;
}) {
  return (
    <ReviewerAccess
      path="/reviewer/tickets/merge"
      live={(userId) => (
        <LiveReviewerMerge
          key={`${userId}:${initialSource ?? ""}:${initialTarget ?? ""}`}
          initialSource={initialSource}
          initialTarget={initialTarget}
        />
      )}
      prototype={<PrototypeMergeNotice />}
    />
  );
}
