"use client";

import { useCallback, useState, type ReactNode } from "react";
import { TableRow } from "@/components/ui/table";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { allResults, ResultFilters } from "@/components/shared/ResultFilters";
import { Choice, labelOptions } from "@/components/shared/Controls";
import { RoleBadge, roleLabels } from "@/features/auth";
import { identityErrorMessage } from "@/features/auth/authErrors";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { usePagination } from "@/hooks/usePagination";
import {
  listAdminUsers,
  updateAdminUser,
  type PageResult,
  type Profile,
  type UserUpdate,
} from "@/lib/api/identity";
import { getPublicMasterData, type PublicMasterData } from "@/lib/api/masterdata";
import { useApiResource } from "@/lib/api/useApiResource";
import type { Role } from "@/types/domain";
import { AdminPageHeader } from "./AdminPageHeader";
import { AdminRequestStatus } from "./AdminRequestStatus";
import { AccountStatus, AdminCell, AdminTable, statusOptions } from "./AdminTable";

export const campusRoles = ["REPORTER", "REVIEWER", "DEPARTMENT_STAFF"] as const;

export type SaveUser = (
  id: string,
  patch: UserUpdate,
) => Promise<{ ok: true } | { ok: false; message: string }>;

const normalizeQuery = (query: string) => query.trim().replace(/^@/, "");

export function UsersDirectory({
  campusId,
  renderEdit,
}: {
  campusId?: string;
  renderEdit: (
    person: Profile,
    context: Pick<PublicMasterData, "campuses" | "departments"> & {
      save: SaveUser;
      stale: boolean;
    },
  ) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("all");
  const normalizedQuery = normalizeQuery(query);
  const isCampusCrossSearch = Boolean(campusId && normalizedQuery);
  const { pager, users, page, stale } = useUsersPage(normalizedQuery, role, status, campusId);
  const master = useApiResource(
    useCallback((signal: AbortSignal) => getPublicMasterData(signal, campusId), [campusId]),
  );
  const data = master.result.status === "ready" ? master.result.value : master.previousValue;
  const campusNames = new Map(data?.campuses?.map(({ id, nameTh }) => [id, nameTh]));

  const save: SaveUser = async (id, patch) => {
    if (!Object.keys(patch).length) return { ok: true };
    try {
      await updateAdminUser(id, patch);
      users.reload();
      return { ok: true };
    } catch (error) {
      return { ok: false, message: identityErrorMessage(error) };
    }
  };

  return (
    <>
      <AdminPageHeader
        title={campusId ? "ผู้ใช้และสิทธิ์ในวิทยาเขต" : "จัดการผู้ใช้และสิทธิ์"}
        description={
          campusId
            ? (campusNames.get(campusId) ?? "ค้นหาบัญชีมหาวิทยาลัยและจัดการสิทธิ์ในวิทยาเขต")
            : "ค้นหาบัญชี จัดการบทบาทผู้ดูแลและสถานะการใช้งาน"
        }
        total={page?.pagination.totalItems}
      />
      <DirectoryFilters
        campusId={campusId}
        query={query}
        role={role}
        status={status}
        isCampusCrossSearch={isCampusCrossSearch}
        onQuery={setQuery}
        onRole={setRole}
        onStatus={setStatus}
        onClear={() => {
          setQuery("");
          setRole("all");
          setStatus("all");
        }}
      />
      <AdminRequestStatus request={users.result} retry={users.reload} hasData={!!page} />
      {master.result.status === "error" && (
        <AdminRequestStatus request={master.result} retry={master.reload} hasData />
      )}
      {page && (
        <DirectoryTable
          page={page}
          pager={pager}
          refreshing={users.isRefreshing}
          stale={stale}
          campusNames={campusNames}
          edit={(person) =>
            renderEdit(person, {
              campuses: data?.campuses,
              departments: data?.departments ?? [],
              save,
              stale,
            })
          }
        />
      )}
    </>
  );
}

function DirectoryFilters({
  campusId,
  query,
  role,
  status,
  isCampusCrossSearch,
  onQuery,
  onRole,
  onStatus,
  onClear,
}: {
  campusId?: string;
  query: string;
  role: string;
  status: string;
  isCampusCrossSearch: boolean;
  onQuery: (value: string) => void;
  onRole: (value: string) => void;
  onStatus: (value: string) => void;
  onClear: () => void;
}) {
  const roleOptions = campusId
    ? campusRoles.map((value) => ({ value, label: roleLabels[value] }))
    : labelOptions(roleLabels);
  return (
    <ResultFilters
      label="ค้นหาผู้ใช้"
      placeholder="ค้นหาชื่อผู้ใช้ ชื่อจริง หรืออีเมล…"
      query={query}
      onQuery={onQuery}
      onClear={onClear}
    >
      <div className="w-full lg:w-52">
        <Choice
          label="บทบาท"
          value={role}
          options={[allResults, ...roleOptions]}
          onChange={onRole}
        />
      </div>
      <div className="w-full lg:w-48">
        <Choice
          label="สถานะบัญชี"
          value={isCampusCrossSearch ? "active" : status}
          options={statusOptions}
          onChange={onStatus}
          disabled={isCampusCrossSearch}
        />
      </div>
    </ResultFilters>
  );
}

function useUsersPage(normalizedQuery: string, role: string, status: string, campusId?: string) {
  const q = useDebouncedValue(normalizedQuery);
  const isCampusCrossSearch = Boolean(campusId && q);
  const effectiveStatus = isCampusCrossSearch ? "active" : status;
  const pager = usePagination(JSON.stringify([q, role, effectiveStatus]));
  const { requestedPage, size, setPage } = pager;
  const users = useApiResource(
    useCallback(
      async (signal: AbortSignal) => {
        const page = await listAdminUsers(
          {
            q,
            role: role === "all" ? undefined : (role as Role),
            isActive: isCampusCrossSearch || status === "all" ? undefined : status === "active",
            page: requestedPage,
            pageSize: size,
          },
          signal,
        );
        if (!signal.aborted && requestedPage > 1 && page.items.length === 0) {
          setPage(Math.max(1, Math.min(requestedPage - 1, page.pagination.totalPages)));
        }
        return page;
      },
      [q, role, status, isCampusCrossSearch, requestedPage, size, setPage],
    ),
  );

  return {
    users,
    pager,
    page: users.result.status === "ready" ? users.result.value : users.previousValue,
    stale: users.result.status !== "ready",
  };
}

function DirectoryTable({
  page,
  pager,
  stale,
  refreshing,
  campusNames,
  edit,
}: {
  page: PageResult<Profile>;
  pager: ReturnType<typeof usePagination>;
  stale: boolean;
  refreshing: boolean;
  campusNames: Map<string, string>;
  edit: (person: Profile) => ReactNode;
}) {
  return (
    <div
      className="grid min-w-0 gap-4 motion-safe:transition-opacity aria-busy:opacity-80"
      aria-busy={refreshing}
    >
      <AdminTable
        label="ผู้ใช้และสิทธิ์"
        headings={["บัญชีผู้ใช้", "บทบาท", "หน่วยงาน", "สถานะ", "จัดการ"]}
        empty={!page.items.length ? "ไม่พบผู้ใช้ที่ตรงกับตัวกรอง" : undefined}
      >
        {page.items.map((person) => {
          const campusName = campusNames.get(
            person.departmentCampusId ?? person.reviewerCampusId ?? person.adminCampusId ?? "",
          );
          return (
            <TableRow key={person.id} role="row">
              <AdminCell label="บัญชีผู้ใช้">
                <div className="flex min-w-0 items-center gap-2 font-medium">
                  <Avatar aria-hidden="true">
                    <AvatarFallback className="bg-accent text-primary">
                      {person.username.slice(0, 1).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="grid min-w-0 gap-0.5 whitespace-normal [overflow-wrap:anywhere]">
                    <span className="font-semibold">@{person.username}</span>
                    <span className="text-sm font-normal">{person.realName}</span>
                    <span className="text-xs font-normal break-all text-muted-foreground">
                      {person.email}
                    </span>
                  </div>
                </div>
              </AdminCell>
              <AdminCell label="บทบาท">
                <div className="flex flex-wrap gap-1.5">
                  {person.roles.map((role) => (
                    <RoleBadge key={role} role={role} />
                  ))}
                </div>
              </AdminCell>
              <AdminCell label="หน่วยงาน">
                {person.departmentName ?? "—"}
                {campusName && <p className="text-xs text-muted-foreground">{campusName}</p>}
              </AdminCell>
              <AdminCell
                label="สถานะ"
                className="md:w-px md:whitespace-nowrap md:[overflow-wrap:normal]"
              >
                <AccountStatus active={person.isActive} />
              </AdminCell>
              <AdminCell label="จัดการ">{edit(person)}</AdminCell>
            </TableRow>
          );
        })}
      </AdminTable>
      <PaginationBar
        {...pager.controls(page.pagination.totalItems, page.pagination.page)}
        disabled={stale}
      />
    </div>
  );
}
