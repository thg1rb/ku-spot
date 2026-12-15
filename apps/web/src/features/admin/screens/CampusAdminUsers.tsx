"use client";

import { useCallback, useState } from "react";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useApiResource } from "@/lib/api/useApiResource";
import { listAdminUsers, updateAdminUser, type Profile, type UserUpdate } from "@/lib/api/identity";
import { listAdminDepartmentsPage } from "@/lib/api/masterdata";
import { identityErrorMessage } from "@/features/auth/authErrors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorNotice } from "@/components/shared/Controls";
import type { Department } from "@/types/domain";
import { AdminPageHeader } from "../components/AdminPageHeader";

export default function CampusAdminUsers({ campusId }: { campusId: string }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const q = useDebouncedValue(search.trim().replace(/^@/, ""));
  const users = useApiResource(
    useCallback((signal: AbortSignal) => listAdminUsers({ q, page }, signal), [page, q]),
  );
  const departments = useApiResource(
    useCallback(
      (signal: AbortSignal) =>
        listAdminDepartmentsPage({ campusId, isActive: true, pageSize: 100 }, signal),
      [campusId],
    ),
  );
  const items = users.result.status === "ready" ? users.result.value : undefined;
  const options = departments.result.status === "ready" ? departments.result.value.items : [];
  return (
    <section className="grid gap-4">
      <AdminPageHeader title="ผู้ใช้และสิทธิ์ในวิทยาเขต" description="ค้นหาผู้ใช้ด้วยชื่อผู้ใช้หรืออีเมลมหาวิทยาลัย" />
      <Input
        aria-label="ค้นหาผู้ใช้ในมหาวิทยาลัย"
        type="search"
        value={search}
        onChange={(event) => {
          setPage(1);
          setSearch(event.target.value);
        }}
        className="max-w-sm"
      />
      {users.result.status === "loading" && <p role="status">กำลังโหลดผู้ใช้…</p>}
      {users.result.status === "error" && (
        <ErrorNotice message={identityErrorMessage(users.result.error)} />
      )}
      <ul className="grid gap-3">
        {items?.items.map((user) => (
          <CampusUserRow
            key={user.id}
            user={user}
            campusId={campusId}
            departments={options}
            reload={users.reload}
          />
        ))}
      </ul>
      {items && items.pagination.totalPages > 1 && (
        <nav aria-label="หน้ารายชื่อผู้ใช้" className="flex gap-2">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            ก่อนหน้า
          </Button>
          <Button
            variant="outline"
            disabled={page >= items.pagination.totalPages}
            onClick={() => setPage(page + 1)}
          >
            ถัดไป
          </Button>
        </nav>
      )}
    </section>
  );
}

function CampusUserRow({
  user,
  campusId,
  departments,
  reload,
}: {
  user: Profile;
  campusId: string;
  departments: Department[];
  reload: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reviewer = user.reviewerCampusIds?.includes(campusId) ?? false;
  const editable =
    user.isActive &&
    !user.roles.includes("ADMINISTRATOR") &&
    !user.roles.includes("CAMPUS_ADMINISTRATOR");
  const otherDepartment = user.departmentCampusId && user.departmentCampusId !== campusId;
  async function change(patch: UserUpdate) {
    setBusy(true);
    setError("");
    try {
      await updateAdminUser(user.id, patch);
      reload();
    } catch (cause) {
      setError(identityErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="campus-panel grid gap-3 p-4">
      <div>
        <p className="font-semibold">@{user.username}</p>
        <p className="text-sm text-muted-foreground">{user.email}</p>
      </div>
      {editable && (
        <div className="flex flex-wrap items-end gap-3">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void change({ reviewer: !reviewer })}
          >
            {reviewer ? "ถอนสิทธิ์ตรวจสอบในวิทยาเขต" : "ให้สิทธิ์ตรวจสอบในวิทยาเขต"}
          </Button>
          {otherDepartment ? (
            <p className="text-sm text-muted-foreground">สังกัดหน่วยงานในวิทยาเขตอื่น</p>
          ) : (
            <label className="grid gap-1 text-sm">
              หน่วยงาน
              <select
                className="min-h-11 rounded-md border bg-background px-3"
                disabled={busy}
                value={user.departmentId ?? ""}
                onChange={(event) => void change({ departmentId: event.target.value || null })}
              >
                <option value="">ไม่สังกัดหน่วยงาน</option>
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {error && <ErrorNotice message={error} />}
    </li>
  );
}
