"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { Campus } from "@/types/domain";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/shared/Controls";
import { updateProfileCampus } from "@/lib/api/identity";
import { getPublicMasterData } from "@/lib/api/masterdata";
import { useApiResource } from "@/lib/api/useApiResource";
import { useLiveSession } from "../LiveSession";
import { identityErrorMessage } from "../authErrors";

export function CampusPreference({ required = false }: { required?: boolean }) {
  const { result, reload } = useApiResource(getPublicMasterData);
  if (result.status === "loading") return <p role="status">กำลังโหลดรายชื่อวิทยาเขต…</p>;
  if (result.status === "error") {
    return (
      <div className="grid justify-items-start gap-2">
        <ErrorNotice message="โหลดรายชื่อวิทยาเขตไม่ได้" />
        <Button onClick={reload}>ลองอีกครั้ง</Button>
      </div>
    );
  }
  if (result.status !== "ready") return null;
  const campuses = result.value.campuses?.filter((campus) => campus.isActive) ?? [];
  if (!campuses.length) return <p>ยังไม่มีวิทยาเขตที่เปิดใช้งาน</p>;
  return <CampusPreferenceForm campuses={campuses} required={required} />;
}

function CampusPreferenceForm({ campuses, required }: { campuses: Campus[]; required: boolean }) {
  const { session, replaceUser } = useLiveSession();
  const home = session.user?.campusId;
  const activeHome = campuses.some((campus) => campus.id === home) ? home : undefined;
  const [selection, setSelection] = useState<string>();
  const selectId = useId();
  const campusId = selection ?? activeHome ?? "";
  const { saving, error, save } = useCampusSave(campusId, replaceUser);
  const action = required ? "บันทึกและดำเนินการต่อ" : "บันทึกวิทยาเขต";
  return (
    <form className="grid justify-items-start gap-3" onSubmit={save}>
      <InactiveHomeNotice home={home} activeHome={activeHome} />
      <label className="text-sm font-semibold" htmlFor={selectId}>
        วิทยาเขตหลัก
      </label>
      <select
        className="min-h-11 w-full rounded-md border bg-background px-3"
        id={selectId}
        value={campusId}
        onChange={(event) => setSelection(event.target.value)}
        disabled={saving}
        required
      >
        <option value="">เลือกวิทยาเขต</option>
        {campuses.map((campus) => (
          <option key={campus.id} value={campus.id}>
            {campus.nameTh}
          </option>
        ))}
      </select>
      {error && <ErrorNotice message={error} />}
      <Button disabled={!campusId || campusId === activeHome || saving}>
        {saving ? "กำลังบันทึก…" : action}
      </Button>
    </form>
  );
}

function InactiveHomeNotice({
  home,
  activeHome,
}: {
  home?: string | null;
  activeHome?: string | null;
}) {
  if (!home || activeHome) return null;
  return <p className="text-sm text-muted-foreground">วิทยาเขตเดิมปิดใช้งานแล้ว กรุณาเลือกวิทยาเขตใหม่</p>;
}

function useCampusSave(
  campusId: string,
  replaceUser: ReturnType<typeof useLiveSession>["replaceUser"],
) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!campusId || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      replaceUser(await updateProfileCampus(campusId));
    } catch (failure) {
      setError(identityErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  }
  return { saving, error, save };
}

export function CampusOnboarding({ children }: { children: ReactNode }) {
  const { session, signOut } = useLiveSession();
  const user = session.user;
  if (
    !user ||
    user.campusId !== null ||
    user.roles.includes("ADMINISTRATOR") ||
    user.roles.includes("CAMPUS_ADMINISTRATOR")
  )
    return children;
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-lg content-center gap-4 px-4 py-8">
      <h1 className="text-xl font-semibold">เลือกวิทยาเขตหลัก</h1>
      <p className="text-sm text-muted-foreground">
        วิทยาเขตหลักเป็นค่าเริ่มต้นของรายการและแผนที่ เปลี่ยนได้ภายหลังในตั้งค่าโปรไฟล์
      </p>
      <CampusPreference required />
      <Button variant="outline" className="justify-self-start" onClick={() => void signOut()}>
        ออกจากระบบ
      </Button>
    </main>
  );
}
