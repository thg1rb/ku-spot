"use client";

import Link from "next/link";
import { BackButton } from "@/components/shared/BackButton";
import { EmptyState } from "@/components/shared/EmptyState";
import type { ReactNode } from "react";
import { AccessNotice, ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { Button } from "@/components/ui/button";
import { useLiveSession } from "@/features/auth/LiveSession";
import { ReportLoading } from "@/features/reports/components/ReporterAccess";
import { ApiError } from "@/lib/api/client";
import type { ReportImageAttachment } from "@/lib/api/reports";
import type { ReviewerLocation } from "@/lib/api/reviewer";

export function ReviewerAccess({
  path,
  children,
}: {
  path: string;
  children: (userId: string) => ReactNode;
}) {
  const { session, refresh } = useLiveSession();
  if (session.status === "loading") return <ReportLoading />;
  if (session.status === "unavailable") {
    return (
      <PageFrame>
        <ReviewerError message={session.error} retry={() => void refresh()} />
      </PageFrame>
    );
  }
  const actor = session.user;
  if (!actor?.roles.includes("REVIEWER") || actor.roles.includes("ADMINISTRATOR")) {
    return <AccessNotice loggedIn={!!actor} path={path} />;
  }
  return children(actor.id);
}

export function ReviewerError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="grid gap-2">
      <ErrorNotice message={message} />
      <Button variant="outline" className="justify-self-start" onClick={retry}>
        ลองอีกครั้ง
      </Button>
    </div>
  );
}

const messages: Record<string, string> = {
  SEPARATION_OF_DUTIES_VIOLATION: "คุณไม่สามารถตรวจสอบรายงานหรือเรื่องที่คุณเป็นผู้แจ้งได้",
  LAST_REPORT_USE_MERGE: "รายงานนี้เป็นรายงานสุดท้ายของเรื่องนี้ กรุณาใช้ฟีเจอร์รวมเคส (Merge) แทนการย้ายรายงาน",
  LAST_REPORT_REMAINING_REQUIRED: "ต้องเหลืออย่างน้อย 1 รายงานในเรื่องเดิม กรุณาตรวจสอบรายการล่าสุด",
  CONFIRM_VOID_REQUIRED: "รายงานนี้เป็นรายงานเดียวของเรื่อง กรุณายืนยันการลบเรื่องออกจากระบบถาวร",
  STALE_REEVALUATION: "ข้อมูลเรื่องเปลี่ยนแปลงระหว่างรอผล AI กรุณาโหลดข้อมูลล่าสุดแล้วลองอีกครั้ง",
  TICKET_IS_FINAL: "เรื่องนี้แก้ไขเสร็จแล้ว กรุณาตรวจสอบสถานะล่าสุด",
  TRANSITION_FORBIDDEN: "สถานะรายงานเปลี่ยนแล้ว กรุณากลับไปตรวจสอบคิวล่าสุด",
  REJECTION_REASON_REQUIRED: "กรุณาระบุเหตุผลที่ปฏิเสธรายงาน",
  DEPARTMENT_REQUIRED: "กรุณาเลือกอย่างน้อยหนึ่งหน่วยงาน",
  DEPARTMENT_UNAVAILABLE: "หน่วยงานที่เลือกไม่พร้อมใช้งาน กรุณาเลือกหน่วยงานอื่น",
  CATEGORY_UNAVAILABLE: "ประเภทปัญหาที่เลือกไม่พร้อมใช้งาน กรุณาเลือกประเภทอื่น",
  VALIDATION_ERROR: "กรุณาตรวจสอบข้อมูลที่กรอก",
  UNAUTHENTICATED: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง",
  ADMIN_NON_OPERATIONAL: "บัญชีผู้ดูแลระบบไม่มีสิทธิ์ดำเนินการ",
  FORBIDDEN: "คุณไม่มีสิทธิ์ดำเนินการ",
  NOT_FOUND: "ไม่พบรายงานหรือเรื่องที่ระบุ",
  SERVICE_UNAVAILABLE: "บริการ AI ไม่พร้อมใช้งานชั่วคราว กรุณากรอกข้อมูลด้วยตนเอง",
};

export function reviewerErrorMessage(error: unknown) {
  return (error instanceof ApiError && messages[error.code]) || "ไม่สามารถดำเนินการได้ กรุณาลองอีกครั้ง";
}

export function reviewerImages(images: ReportImageAttachment[]) {
  return images.map(({ previewUrl, fileName, ...image }) => ({
    ...image,
    fileName,
    url: previewUrl,
    alt: fileName,
  }));
}

export function reviewerLocation(location: ReviewerLocation) {
  return { ...location, detailNote: location.detailNote ?? undefined };
}

export function validReviewerNumber(number: string, kind: "RPT" | "TKT") {
  return (kind === "RPT" ? /^RPT-[0-9]{4}-[0-9]{5}$/ : /^TKT-[0-9]{4}-[0-9]{5}$/).test(number);
}

export function ReviewerNotFound({ record }: { record: "report" | "ticket" }) {
  return (
    <PageFrame>
      <BackButton href="/reviewer" label="กลับคิวตรวจสอบ" />
      <EmptyState title={record === "report" ? "ไม่พบรายงานรอตรวจสอบ" : "ไม่พบเรื่องที่ระบุ"} />
    </PageFrame>
  );
}

export function ReviewerSelfReportedAccessDenied({ ticketNumber }: { ticketNumber?: string }) {
  return (
    <PageFrame>
      <BackButton href="/reviewer" label="กลับคิวตรวจสอบ" />
      <EmptyState
        title={
          ticketNumber
            ? "คุณไม่สามารถเข้าดูหรือจัดการเรื่องที่คุณเป็นผู้แจ้งในหน้าผู้ตรวจสอบได้"
            : "คุณไม่สามารถเข้าดูหรือตรวจสอบรายงานที่คุณเป็นผู้แจ้งได้"
        }
      >
        <Button asChild variant="outline">
          <Link href={ticketNumber ? `/tickets/${ticketNumber}` : "/my-reports"}>
            {ticketNumber ? "เปิดรายละเอียดสาธารณะ" : "ไปที่รายงานของฉัน"}
          </Link>
        </Button>
      </EmptyState>
    </PageFrame>
  );
}

export const ticketConflictCodes = [
  "NOT_FOUND",
  "TICKET_IS_FINAL",
  "SEPARATION_OF_DUTIES_VIOLATION",
] as const;

export function reviewerErrorIs(error: unknown, code: string) {
  return error instanceof ApiError && error.code === code;
}

export function exceedsLength(value: string, limit: number) {
  return [...value.trim()].length > limit;
}
