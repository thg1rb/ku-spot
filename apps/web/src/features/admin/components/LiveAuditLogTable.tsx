"use client";

import { useCallback, useState } from "react";
import { Choice } from "@/components/shared/Controls";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { allResults, ResultFilters } from "@/components/shared/ResultFilters";
import { TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { usePagination } from "@/hooks/usePagination";
import { listAdminAuditLogs, type AuditEntry } from "@/lib/api/identity";
import { useApiResource } from "@/lib/api/useApiResource";
import { formatThaiDateTime } from "@/lib/format";
import { AdminRequestStatus } from "./AdminRequestStatus";
import { AdminCell, AdminTable } from "./AdminTable";

const entityOptions = [
  allResults,
  { value: "USER", label: "ผู้ใช้" },
  { value: "REPORT", label: "รายงาน" },
  { value: "TICKET", label: "เรื่อง" },
  { value: "AI_RUN", label: "AI" },
  { value: "CATEGORY", label: "ประเภทปัญหา" },
  { value: "DEPARTMENT", label: "หน่วยงาน" },
  { value: "LOCATION", label: "สถานที่" },
  { value: "RETENTION", label: "การเก็บข้อมูล" },
];
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export function LiveAuditLogTable() {
  const [action, setAction] = useState("");
  const [entity, setEntity] = useState("all");
  const [actor, setActor] = useState("");
  const debouncedAction = useDebouncedValue(action.trim().toUpperCase());
  const trimmedActor = actor.trim();
  const actorUserId = uuid.test(trimmedActor) ? trimmedActor.toLowerCase() : undefined;
  const invalidActor = !!trimmedActor && !actorUserId;
  const pager = usePagination(JSON.stringify([debouncedAction, entity, actorUserId]));
  const { requestedPage, size } = pager;
  const load = useCallback(
    (signal: AbortSignal) =>
      listAdminAuditLogs(
        {
          action: debouncedAction,
          entityType: entity === "all" ? undefined : (entity as AuditEntry["entityType"]),
          actorUserId,
          page: requestedPage,
          pageSize: size,
        },
        signal,
      ),
    [debouncedAction, entity, actorUserId, requestedPage, size],
  );
  const { result, reload, previousValue, isRefreshing } = useApiResource(load, !invalidActor);
  const page = result.status === "ready" ? result.value : previousValue;
  return (
    <>
      <ResultFilters
        label="รหัสการดำเนินการ"
        placeholder="เช่น MANAGE_USER"
        query={action}
        onQuery={setAction}
        onClear={() => {
          setAction("");
          setEntity("all");
          setActor("");
        }}
      >
        <div className="w-full lg:w-48">
          <Choice label="ประเภทข้อมูล" value={entity} options={entityOptions} onChange={setEntity} />
        </div>
        <div className="w-full min-w-0 lg:w-64">
          <Field>
            <FieldLabel htmlFor="audit-actor">รหัสผู้ดำเนินการ</FieldLabel>
            <Input
              id="audit-actor"
              value={actor}
              onChange={(event) => setActor(event.target.value)}
              aria-invalid={invalidActor}
              placeholder="UUID"
            />
          </Field>
        </div>
      </ResultFilters>
      {invalidActor ? (
        <p role="status" className="text-muted-foreground">
          กรุณากรอกรหัสผู้ดำเนินการแบบ UUID
        </p>
      ) : (
        <>
          <AdminRequestStatus request={result} retry={reload} hasData={!!page} />
          {page && (
            <div
              className="grid min-w-0 gap-4 motion-safe:transition-opacity aria-busy:opacity-80"
              aria-busy={isRefreshing}
            >
              <AdminTable
                label="ประวัติการเปลี่ยนแปลง"
                headings={["เวลา", "การดำเนินการ", "รายการ", "ผู้ดำเนินการ", "รายละเอียด"]}
                className="md:min-w-[54rem]"
                empty={!page.items.length ? "ไม่พบประวัติที่ตรงกับตัวกรอง" : undefined}
              >
                {page.items.map((entry) => (
                  <TableRow key={entry.id} role="row">
                    <AdminCell label="เวลา">
                      <time
                        dateTime={entry.createdAt}
                        className="font-mono text-xs text-muted-foreground tabular-nums xl:whitespace-nowrap"
                      >
                        {formatThaiDateTime(entry.createdAt)}
                      </time>
                    </AdminCell>
                    <AdminCell label="การดำเนินการ">
                      <code className="w-fit max-w-full rounded-sm border border-border bg-muted px-2 py-0.5 font-mono text-xs font-medium [overflow-wrap:anywhere]">
                        {entry.action}
                      </code>
                    </AdminCell>
                    <AdminCell label="รายการ" className="md:w-44">
                      <div>{entry.entityType}</div>
                      <p className="font-mono text-xs break-all text-muted-foreground tabular-nums">
                        {entry.entityId}
                      </p>
                    </AdminCell>
                    <AdminCell label="ผู้ดำเนินการ" className="md:w-44">
                      <p className="font-mono text-xs break-all text-muted-foreground tabular-nums">
                        {entry.actorUserId ?? entry.actorType}
                      </p>
                      {entry.actorRoles.length > 0 && (
                        <p className="text-xs text-muted-foreground">
                          {entry.actorRoles.join(", ")}
                        </p>
                      )}
                      {entry.departmentId && (
                        <p className="font-mono text-xs break-all text-muted-foreground tabular-nums">
                          {entry.departmentId}
                        </p>
                      )}
                    </AdminCell>
                    <AdminCell label="รายละเอียด" className="md:w-2/5">
                      {Object.keys(entry.details).length > 0 && (
                        <details className="min-w-0">
                          <summary className="inline-flex min-h-11 min-w-11 cursor-pointer items-center rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring">
                            ดูรายละเอียด
                          </summary>
                          <pre className="mt-2 max-h-60 w-full max-w-full overflow-auto rounded-md border border-border bg-muted/40 p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all">
                            {JSON.stringify(entry.details, null, 2)}
                          </pre>
                        </details>
                      )}
                    </AdminCell>
                  </TableRow>
                ))}
              </AdminTable>
              <PaginationBar
                {...pager.controls(page.pagination.totalItems, page.pagination.page)}
                disabled={result.status !== "ready"}
              />
            </div>
          )}
        </>
      )}
    </>
  );
}
