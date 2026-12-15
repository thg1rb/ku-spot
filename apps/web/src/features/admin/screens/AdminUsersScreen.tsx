"use client";

import type { Dispatch, SetStateAction } from "react";

import type { PageResult } from "@/lib/api/client";

import type { PageSize } from "@/components/shared/PaginationBar";

import { useCallback, useState } from "react";
import { TableRow } from "@/components/ui/table";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { AdminPageHeader } from "../components/AdminPageHeader";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { allResults, ResultFilters } from "@/components/shared/ResultFilters";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { usePagination } from "@/hooks/usePagination";
import { AccountStatus, AdminCell, AdminTable, statusOptions } from "../components/AdminTable";
import { Choice, labelOptions } from "@/components/shared/Controls";
import { RoleBadge, roleLabels } from "@/features/auth";
import { useLiveSession } from "@/features/auth/LiveSession";
import { identityErrorMessage } from "@/features/auth/authErrors";
import {
  listAdminDepartments,
  listAdminUsers,
  updateAdminUser,
  type Profile,
  type UserUpdate,
} from "@/lib/api/identity";
import { useApiResource } from "@/lib/api/useApiResource";
import { AdminRequestStatus } from "../components/AdminRequestStatus";
import { isCampusAdmin } from "@/lib/domain/permissions";
import CampusAdminUsers from "./CampusAdminUsers";
import type { Department, Role } from "@/types/domain";
import { type SaveUser, UserDialog } from "./UserDialog";

export default function AdminUsersScreen() {
  const { session } = useLiveSession();
  const user = session.user;
  if (isCampusAdmin(user) && user?.adminCampusId) {
    return <CampusAdminUsers campusId={user.adminCampusId} />;
  }
  return <GlobalAdminUsers />;
}

function userAccessChanges(person: Profile, changes: Parameters<SaveUser>[1]): UserUpdate {
  const patch: UserUpdate = {
    adminCampusId: changes.adminCampusId,
    reviewerCampusIds: changes.reviewerCampusIds,
  };
  if (
    changes.roles.length !== person.roles.length ||
    changes.roles.some((value) => !person.roles.includes(value))
  ) {
    patch.roles = changes.roles;
  }
  if (changes.departmentId !== person.departmentId) patch.departmentId = changes.departmentId;
  if (changes.isActive !== person.isActive) patch.isActive = changes.isActive;
  return patch;
}

function GlobalAdminUsers() {
  const { session, refresh } = useLiveSession();
  const authorized = session.status === "authenticated";
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("all");
  const debouncedQuery = useDebouncedValue(query.trim().replace(/^@/, ""));
  const pager = usePagination(JSON.stringify([debouncedQuery, role, status]));
  const { requestedPage, size, setPage } = pager;
  const fetchUsers = useCallback(
    async (signal: AbortSignal) => {
      const result = await listAdminUsers(
        {
          q: debouncedQuery,
          role: role === "all" ? undefined : (role as Role),
          isActive: status === "all" ? undefined : status === "active",
          page: requestedPage,
          pageSize: size,
        },
        signal,
      );
      if (!signal.aborted && requestedPage > 1 && result.items.length === 0) {
        setPage(Math.max(1, Math.min(requestedPage - 1, result.pagination.totalPages)));
      }
      return result;
    },
    [debouncedQuery, role, status, requestedPage, size, setPage],
  );
  const usersRequest = useApiResource(fetchUsers, authorized);
  const departmentRequest = useApiResource(listAdminDepartments, authorized);
  const departmentItems =
    departmentRequest.result.status === "ready" ? departmentRequest.result.value : [];
  const departments = new Map(departmentItems.map((item) => [item.id, item.name]));
  const remote = usersRequest.result;
  const remotePage = remote.status === "ready" ? remote.value : usersRequest.previousValue;
  const stale = remote.status !== "ready";
  const page = remotePage
    ? {
        items: remotePage.items,
        controls: pager.controls(remotePage.pagination.totalItems, remotePage.pagination.page),
      }
    : undefined;

  const save: SaveUser = async (person, changes) => {
    const patch = userAccessChanges(person, changes);
    if (Object.values(patch).every((field) => field === undefined)) return { ok: true };
    try {
      await updateAdminUser(person.id, patch);
      if (person.id === session.user?.id) await refresh();
      usersRequest.reload();
      return { ok: true };
    } catch (error) {
      return { ok: false, message: identityErrorMessage(error) };
    }
  };

  return (
    <>
      <AdminPageHeader
        title="จัดการผู้ใช้และสิทธิ์"
        description="ค้นหาบัญชีและจัดการบทบาท หน่วยงาน และสถานะการใช้งาน"
        total={page?.controls.total}
      />
      <UserFilters
        query={query}
        setQuery={setQuery}
        setRole={setRole}
        setStatus={setStatus}
        role={role}
        status={status}
      />
      <AdminRequestStatus request={remote} retry={usersRequest.reload} hasData={!!page} />
      {page && departmentRequest.result.status === "error" && (
        <AdminRequestStatus
          request={departmentRequest.result}
          retry={departmentRequest.reload}
          hasData
        />
      )}
      {page && (
        <UsersTable
          usersRequest={usersRequest}
          page={page}
          departments={departments}
          departmentRequest={departmentRequest}
          departmentItems={departmentItems}
          save={save}
          stale={stale}
        />
      )}
    </>
  );
}

function UserFilters({
  query,
  setQuery,
  setRole,
  setStatus,
  role,
  status,
}: {
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  setRole: Dispatch<SetStateAction<string>>;
  setStatus: Dispatch<SetStateAction<string>>;
  role: string;
  status: string;
}) {
  return (
    <ResultFilters
      label="ค้นหาผู้ใช้"
      placeholder={"ค้นหาชื่อผู้ใช้ ชื่อจริง หรืออีเมล…"}
      query={query}
      onQuery={setQuery}
      onClear={() => {
        setQuery("");
        setRole("all");
        setStatus("all");
      }}
    >
      <div className="w-full lg:w-52">
        <Choice
          label="บทบาท"
          value={role}
          options={[allResults, ...labelOptions(roleLabels)]}
          onChange={(value) => {
            setRole(value);
          }}
        />
      </div>
      <div className="w-full lg:w-48">
        <Choice
          label="สถานะบัญชี"
          value={status}
          options={statusOptions}
          onChange={(value) => {
            setStatus(value);
          }}
        />
      </div>
    </ResultFilters>
  );
}

function UsersTable({
  usersRequest,
  page,
  departments,
  departmentRequest,
  departmentItems,
  save,
  stale,
}: {
  usersRequest: ReturnType<typeof useApiResource<PageResult<Profile>>>;
  page: {
    items: Profile[];
    controls: {
      page: number;
      size: PageSize;
      total: number;
      onPage: (page: number) => void;
      onSize: (nextSize: PageSize) => void;
    };
  };
  departments: Map<string, string>;
  departmentRequest: ReturnType<typeof useApiResource<Department[]>>;
  departmentItems: Department[];
  save: SaveUser;
  stale: boolean;
}) {
  return (
    <div
      className="grid min-w-0 gap-4 motion-safe:transition-opacity aria-busy:opacity-80"
      aria-busy={usersRequest.isRefreshing}
    >
      <AdminTable
        label="ผู้ใช้และสิทธิ์"
        headings={["บัญชีผู้ใช้", "บทบาท", "หน่วยงาน", "สถานะ", "จัดการ"]}
        empty={!page.items.length ? "ไม่พบผู้ใช้ที่ตรงกับตัวกรอง" : undefined}
      >
        {page.items.map((person) => (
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
              {departments.get(person.departmentId ?? "") ?? "—"}
            </AdminCell>
            <AdminCell
              label="สถานะ"
              className="md:w-px md:whitespace-nowrap md:[overflow-wrap:normal]"
            >
              <AccountStatus active={person.isActive} />
            </AdminCell>
            <AdminCell
              label="จัดการ"
              className="md:w-px md:whitespace-nowrap md:[overflow-wrap:normal]"
            >
              {departmentRequest.result.status === "ready" && (
                <UserDialog
                  person={person}
                  departments={departmentItems}
                  save={save}
                  disabled={stale}
                />
              )}
            </AdminCell>
          </TableRow>
        ))}
      </AdminTable>
      <PaginationBar {...page.controls} disabled={stale} />
    </div>
  );
}
