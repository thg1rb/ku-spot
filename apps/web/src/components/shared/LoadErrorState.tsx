"use client";

import type { ReactNode } from "react";
import { ErrorNotice } from "@/components/shared/Controls";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/client";
import { loadErrorMessage, type LoadErrorResource } from "@/lib/api/errors";

export function LoadErrorState({
  error,
  resource,
  reload,
  header,
}: {
  error: unknown;
  resource: LoadErrorResource;
  reload: () => void;
  header?: ReactNode;
}) {
  const requestId = error instanceof ApiError ? error.requestId : null;
  return (
    <div className="grid w-full min-w-0 gap-3">
      {header}
      <ErrorNotice message={loadErrorMessage(error, resource)} />
      {requestId && (
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          รหัสอ้างอิง: <code className="select-text font-mono">{requestId}</code>
        </p>
      )}
      <Button variant="outline" className="justify-self-start" onClick={reload}>
        ลองอีกครั้ง
      </Button>
    </div>
  );
}
