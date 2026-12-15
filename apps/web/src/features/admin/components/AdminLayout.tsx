"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useLiveSession } from "@/features/auth/LiveSession";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { AccessNotice, ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { isExclusiveAdmin, isCampusAdmin } from "@/lib/domain/permissions";

export function AdminLayout({ children }: { children: ReactNode }) {
  const { session, refresh } = useLiveSession();
  const user = session.user;
  const path = usePathname();
  if (session.status === "loading")
    return (
      <PageFrame wide>
        <div role="status" className="grid min-w-0 gap-5">
          <span className="sr-only">กำลังตรวจสอบสิทธิ์…</span>
          <Skeleton className="h-36 w-full rounded-lg" />
          <Skeleton className="h-56 w-full rounded-lg" />
        </div>
      </PageFrame>
    );
  if (session.status === "unavailable")
    return (
      <PageFrame>
        <ErrorNotice message={session.error} />
        <Button onClick={() => void refresh()}>ลองอีกครั้ง</Button>
      </PageFrame>
    );
  if (!isExclusiveAdmin(user) && !allowedCampusAdminPath(user, path))
    return <AccessNotice loggedIn={!!user} path={path} />;
  return <PageFrame wide>{children}</PageFrame>;
}

function allowedCampusAdminPath(user: Parameters<typeof isCampusAdmin>[0], path: string) {
  return (
    isCampusAdmin(user) &&
    ["/admin", "/admin/users", "/admin/departments", "/admin/locations"].includes(path)
  );
}
