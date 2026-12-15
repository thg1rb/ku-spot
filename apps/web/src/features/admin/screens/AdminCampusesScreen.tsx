"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorNotice } from "@/components/shared/Controls";
import { getPublicMasterData, saveAdminCampus, toggleAdminCampus } from "@/lib/api/masterdata";
import { useApiResource } from "@/lib/api/useApiResource";
import type { Campus } from "@/types/domain";
import { identityErrorMessage } from "@/features/auth/authErrors";
import { AdminPageHeader } from "../components/AdminPageHeader";

const nameFields = [
  ["code", "รหัสวิทยาเขต"],
  ["nameTh", "ชื่อภาษาไทย"],
  ["nameEn", "ชื่อภาษาอังกฤษ"],
] as const;

const mapFields = [
  ["centerLat", "ละติจูดจุดกึ่งกลาง"],
  ["centerLng", "ลองจิจูดจุดกึ่งกลาง"],
  ["minLat", "ละติจูดต่ำสุด"],
  ["maxLat", "ละติจูดสูงสุด"],
  ["minLng", "ลองจิจูดต่ำสุด"],
  ["maxLng", "ลองจิจูดสูงสุด"],
  ["defaultZoom", "ระดับซูมเริ่มต้น"],
] as const;

export default function AdminCampusesScreen() {
  const { result, reload } = useApiResource(getPublicMasterData);
  const [editing, setEditing] = useState<Campus | "new">();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(write: () => Promise<Campus>) {
    setBusy(true);
    setError("");
    try {
      await write();
      setEditing(undefined);
      reload();
    } catch (cause) {
      setError(identityErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-4">
      <AdminPageHeader title="วิทยาเขต" description="จัดการขอบเขตแผนที่และวิทยาเขตที่เปิดรับรายงาน" />
      <Button className="justify-self-start" onClick={() => setEditing("new")} disabled={busy}>
        เพิ่มวิทยาเขต
      </Button>
      {result.status === "loading" && <p role="status">กำลังโหลดวิทยาเขต…</p>}
      {result.status === "error" && <Button onClick={reload}>ลองโหลดวิทยาเขตอีกครั้ง</Button>}
      {error && <ErrorNotice message={error} />}
      {editing && (
        <CampusEditor
          key={editing === "new" ? "new" : editing.id}
          campus={editing === "new" ? undefined : editing}
          busy={busy}
          cancel={() => setEditing(undefined)}
          run={run}
        />
      )}
      <ul className="grid gap-2">
        {result.status === "ready" &&
          result.value.campuses?.map((campus) => (
            <li
              key={campus.id}
              className="campus-panel flex flex-wrap items-center justify-between gap-3 p-4"
            >
              <div>
                <p className="font-semibold">{campus.nameTh}</p>
                <p className="text-sm text-muted-foreground">
                  {campus.code} · {campus.isActive ? "เปิดใช้งาน" : "ปิดใช้งาน"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy} onClick={() => setEditing(campus)}>
                  แก้ไข
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void run(() => toggleAdminCampus(campus.id, !campus.isActive))}
                >
                  {campus.isActive ? "ปิดใช้งาน" : "เปิดใช้งาน"}
                </Button>
              </div>
            </li>
          ))}
      </ul>
    </div>
  );
}

function CampusEditor({
  campus,
  busy,
  cancel,
  run,
}: {
  campus?: Campus;
  busy: boolean;
  cancel: () => void;
  run: (write: () => Promise<Campus>) => Promise<void>;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const names = Object.fromEntries(nameFields.map(([key]) => [key, String(data.get(key))]));
    const points = Object.fromEntries(mapFields.map(([key]) => [key, Number(data.get(key))]));
    const input = { ...names, ...points } as Omit<Campus, "id" | "isActive">;
    void run(() => saveAdminCampus(input, campus?.id));
  }
  return (
    <form className="campus-panel grid gap-4 p-4 sm:grid-cols-2" onSubmit={submit}>
      {nameFields.map(([key, label]) => (
        <label key={key} className="grid gap-1 text-sm font-medium">
          {label}
          <Input name={key} defaultValue={campus?.[key]} required />
        </label>
      ))}
      {mapFields.map(([key, label]) => (
        <label key={key} className="grid gap-1 text-sm font-medium">
          {label}
          <Input
            type="number"
            step={key === "defaultZoom" ? 1 : "any"}
            name={key}
            defaultValue={campus?.[key]}
            required
          />
        </label>
      ))}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy}>
          บันทึกวิทยาเขต
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
          ยกเลิก
        </Button>
      </div>
    </form>
  );
}
