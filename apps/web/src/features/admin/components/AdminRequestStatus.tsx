import { ErrorNotice } from "@/components/shared/Controls";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { identityErrorMessage } from "@/features/auth/authErrors";

export function AdminRequestStatus({
  request,
  retry,
}: {
  request: { status: "error"; error: unknown } | { status: "loading" };
  retry: () => void;
}) {
  if (request.status === "loading") {
    return (
      <div role="status" className="campus-panel grid min-w-0 gap-3 p-4">
        <span className="sr-only">กำลังโหลดข้อมูล…</span>
        <Skeleton className="h-5 w-2/5 rounded-md" />
        <Skeleton className="h-9 w-full rounded-md" />
        <Skeleton className="h-9 w-full rounded-md" />
      </div>
    );
  }
  return (
    <div className="grid justify-items-start gap-3">
      <ErrorNotice message={identityErrorMessage(request.error)} />
      <Button variant="outline" onClick={retry}>
        ลองอีกครั้ง
      </Button>
    </div>
  );
}
