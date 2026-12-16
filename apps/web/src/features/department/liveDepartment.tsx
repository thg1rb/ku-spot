"use client";

import type { ReactNode } from "react";
import { AccessNotice, ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { Button } from "@/components/ui/button";
import { useLiveSession } from "@/features/auth/LiveSession";
import { ReportLoading } from "@/features/reports/components/ReporterAccess";
import { ApiError } from "@/lib/api/client";

export function DepartmentAccess({ path, children }: { path: string; children: ReactNode }) {
  const { session, refresh } = useLiveSession();
  if (session.status === "loading") return <ReportLoading />;
  if (session.status === "unavailable") {
    return (
      <PageFrame>
        <ErrorNotice message={session.error} />
        <Button variant="outline" onClick={() => void refresh()}>
          ลองอีกครั้ง
        </Button>
      </PageFrame>
    );
  }
  const user = session.user;
  if (
    !user?.isActive ||
    !user.departmentId ||
    !user.roles.includes("DEPARTMENT_STAFF") ||
    user.roles.includes("ADMINISTRATOR") ||
    user.roles.includes("CAMPUS_ADMINISTRATOR")
  ) {
    return <AccessNotice loggedIn={!!user} path={path} />;
  }
  return <div key={`${user.id}:${user.departmentId}`}>{children}</div>;
}

const messages: Record<string, string> = {
  FORBIDDEN: "คุณไม่มีสิทธิ์ดำเนินงานในเรื่องนี้",
  ADMIN_NON_OPERATIONAL: "บัญชีผู้ดูแลระบบไม่มีสิทธิ์ดำเนินงาน",
  SEPARATION_OF_DUTIES_VIOLATION: "คุณไม่สามารถดำเนินงานในเรื่องที่ตนเองแจ้ง",
  NOT_COMPLETED: "หน่วยงานของคุณยังไม่ได้ยืนยันเสร็จสิ้น",
  ALREADY_COMPLETED: "หน่วยงานของคุณดำเนินการเสร็จแล้ว",
  TICKET_IS_FINAL: "เรื่องนี้แก้ไขเสร็จแล้ว",
  TRANSITION_FORBIDDEN: "สถานะเรื่องเปลี่ยนแล้ว กรุณาตรวจสอบสถานะล่าสุด",
  VALIDATION_ERROR: "กรุณาตรวจสอบรายละเอียดและรูปแนบ รูปที่หมดอายุต้องอัปโหลดใหม่",
  UNAUTHENTICATED: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง",
};

export function departmentError(error: unknown) {
  return (error instanceof ApiError && messages[error.code]) || "ไม่สามารถดำเนินการได้ กรุณาลองอีกครั้ง";
}
