"use client";

import { useCallback, useState } from "react";
import { UserCog } from "lucide-react";
import { toast } from "sonner";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { TableRow } from "@/components/ui/table";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { AdminPageHeader } from "../components/AdminPageHeader";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { allResults, ResultFilters } from "@/components/shared/ResultFilters";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { usePagination } from "@/hooks/usePagination";
import { AccountStatus, AdminCell, AdminTable, statusOptions } from "../components/AdminTable";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Choice, ErrorNotice, labelOptions, namedOptions } from "@/components/shared/Controls";
import { MultiChoice } from "@/components/shared/FormControls";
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
import type { Department, Role } from "@/types/domain";

const noDepartment = { value: "none", label: "ไม่สังกัดหน่วยงาน" };

type Account = Profile;
type SaveUser = (
  person: Account,
  changes: Required<UserUpdate>,
) => Promise<{ ok: true } | { ok: false; message: string }>;

function UserDialog({
  person,
  departments,
  save,
  disabled,
}: {
  person: Account;
  departments: Department[];
  save: SaveUser;
  disabled: boolean;
}) {
  const action = useActionFeedback();
  const [open, setOpen] = useState(false);
  const [roles, setRoles] = useState<string[]>(person.roles);
  const [departmentId, setDepartmentId] = useState(person.departmentId ?? "none");
  const [isActive, setActive] = useState(person.isActive);
  const [error, setError] = useState("");
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) {
          setRoles(person.roles);
          setDepartmentId(person.departmentId ?? "none");
          setActive(person.isActive);
          setError("");
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          disabled={disabled}
          variant="outline"
          className="w-full md:w-auto"
          aria-label={`แก้ไขสิทธิ์ @${person.username}`}
        >
          <UserCog aria-hidden="true" /> แก้ไขสิทธิ์
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] min-w-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden p-0">
        <DialogHeader className="min-w-0 px-4 pt-4 pr-16 [overflow-wrap:anywhere]">
          <DialogTitle>แก้ไขสิทธิ์ @{person.username}</DialogTitle>
          <DialogDescription>กำหนดบทบาท สถานะบัญชี และหน่วยงานที่สังกัด</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 min-w-0 overflow-y-auto">
          <div className="grid min-w-0 gap-4 p-4 pt-0">
            <MultiChoice
              legend="บทบาท"
              options={labelOptions(roleLabels)}
              selected={roles}
              onChange={setRoles}
            />
            <Choice
              label="หน่วยงานที่สังกัด"
              searchable
              searchPlaceholder="ค้นหาหน่วยงาน…"
              options={[
                noDepartment,
                ...namedOptions(
                  departments.filter((item) => item.isActive || item.id === person.departmentId),
                ),
              ]}
              value={departmentId}
              onChange={setDepartmentId}
            />
            <Label className="min-h-11">
              <Switch checked={isActive} onCheckedChange={setActive} /> เปิดใช้งานบัญชี
            </Label>
            {error && <ErrorNotice message={error} />}
          </div>
          <DialogFooter className="mx-0 mb-0">
            <Button
              disabled={disabled || action.pending}
              onClick={() => {
                void action.run(
                  () =>
                    save(person, {
                      roles: roles as Role[],
                      departmentId: departmentId === "none" ? null : departmentId,
                      isActive,
                    }),
                  (result) => {
                    if (result.ok) {
                      setOpen(false);
                      toast.success("บันทึกสิทธิ์ผู้ใช้แล้ว");
                    } else setError(result.message);
                  },
                );
              }}
            >
              <ActionLabel pending={action.pending}>บันทึกสิทธิ์</ActionLabel>
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function AdminUsersScreen() {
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
    const patch: UserUpdate = {};
    if (
      changes.roles.length !== person.roles.length ||
      changes.roles.some((value) => !person.roles.includes(value))
    ) {
      patch.roles = changes.roles;
    }
    if (changes.departmentId !== person.departmentId) patch.departmentId = changes.departmentId;
    if (changes.isActive !== person.isActive) patch.isActive = changes.isActive;
    if (!Object.keys(patch).length) return { ok: true };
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
      <AdminRequestStatus request={remote} retry={usersRequest.reload} hasData={!!page} />
      {page && departmentRequest.result.status === "error" && (
        <AdminRequestStatus
          request={departmentRequest.result}
          retry={departmentRequest.reload}
          hasData
        />
      )}
      {page && (
        <div
          className="grid min-w-0 gap-4 motion-safe:transition-opacity aria-busy:opacity-80"
          aria-busy={usersRequest.isRefreshing}
        >
          <AdminTable
            label="ผู้ใช้และสิทธิ์"
            headings={["บัญชีผู้ใช้", "บทบาท", "หน่วยงาน", "สถานะ", "จัดการ"]}
            className="md:min-w-[48rem]"
            empty={!page.items.length ? "ไม่พบผู้ใช้ที่ตรงกับตัวกรอง" : undefined}
          >
            {page.items.map((person) => (
              <TableRow key={person.id} role="row">
                <AdminCell label="บัญชีผู้ใช้" className="md:w-1/3">
                  <div className="flex min-w-0 items-start gap-2 font-medium">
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
                <AdminCell label="สถานะ" className="md:w-px">
                  <AccountStatus active={person.isActive} />
                </AdminCell>
                <AdminCell label="จัดการ" className="md:w-px">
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
      )}
    </>
  );
}
