"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { MapPinned } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { Campus } from "@/types/domain";
import { Button } from "@/components/ui/button";
import { Choice, ErrorNotice } from "@/components/shared/Controls";
import { updateProfileCampus } from "@/lib/api/identity";
import { getPublicMasterData } from "@/lib/api/masterdata";
import { useApiResource } from "@/lib/api/useApiResource";
import { useLiveSession } from "../LiveSession";
import { identityErrorMessage } from "../authErrors";

export function CampusPreference({
  required = false,
  signOut,
}: {
  required?: boolean;
  signOut?: () => Promise<void>;
}) {
  const { result, reload } = useApiResource(getPublicMasterData);
  const campuses =
    result.status === "ready"
      ? (result.value.campuses?.filter((campus) => campus.isActive) ?? [])
      : [];
  return (
    <CampusPreferenceForm campuses={campuses} required={required} signOut={signOut}>
      {result.status === "loading" && (
        <div className="grid gap-2" role="status">
          <span className="sr-only">กำลังโหลดรายชื่อวิทยาเขต…</span>
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-11 w-full" />
        </div>
      )}
      {result.status === "error" && (
        <div className="grid justify-items-start gap-2">
          <ErrorNotice message="โหลดรายชื่อวิทยาเขตไม่ได้" />
          <Button type="button" variant="outline" onClick={reload}>
            ลองอีกครั้ง
          </Button>
        </div>
      )}
      {result.status === "ready" && !campuses.length && (
        <div className="grid justify-items-start gap-2">
          <p className="text-sm leading-relaxed">ยังไม่มีวิทยาเขตที่เปิดใช้งาน</p>
          <Button type="button" variant="outline" onClick={reload}>
            ลองอีกครั้ง
          </Button>
        </div>
      )}
    </CampusPreferenceForm>
  );
}

function CampusPreferenceForm({
  campuses,
  required,
  signOut,
  children,
}: {
  campuses: Campus[];
  required: boolean;
  signOut?: () => Promise<void>;
  children: ReactNode;
}) {
  const { session, replaceUser } = useLiveSession();
  const home = session.user?.campusId;
  const activeHome = campuses.find((campus) => campus.id === home)?.id ?? "";
  const [selection, setSelection] = useState<string>();
  const { busy, error: signOutError, leave } = useCampusSignOut(signOut);
  const campusId = campuses.find((campus) => campus.id === selection)?.id ?? activeHome;
  const { saving, error, save } = useCampusSave(campusId, replaceUser, required);
  const message = signOutError || error;
  return (
    <form className="grid gap-4" onSubmit={save}>
      <div className={required ? "grid gap-3 px-5 pt-5 sm:px-6" : "grid gap-3"}>
        {children}
        {!!campuses.length && (
          <>
            <InactiveHomeNotice home={home} activeHome={activeHome} />
            <Choice
              label="วิทยาเขตหลัก"
              placeholder="เลือกวิทยาเขต"
              value={campusId}
              options={campuses.map(({ id, nameTh }) => ({ value: id, label: nameTh }))}
              onChange={setSelection}
              disabled={saving || busy}
            />
          </>
        )}
        {message && <ErrorNotice message={message} />}
      </div>
      <PreferenceActions
        visible={required || campuses.length > 0}
        required={required}
        signOut={leave}
        canSignOut={Boolean(signOut)}
        signingOut={busy}
        saving={saving}
        canSave={campusId !== activeHome}
      />
    </form>
  );
}

function PreferenceActions({
  visible,
  required,
  signOut,
  canSignOut,
  signingOut,
  saving,
  canSave,
}: {
  visible: boolean;
  required: boolean;
  signOut: () => Promise<void>;
  canSignOut: boolean;
  signingOut: boolean;
  saving: boolean;
  canSave: boolean;
}) {
  if (!visible) return null;
  const action = required ? "บันทึกและดำเนินการต่อ" : "บันทึกวิทยาเขต";
  return (
    <div
      className={
        required
          ? "flex flex-col gap-2 border-t border-border px-5 py-4 sm:flex-row sm:justify-end sm:px-6"
          : "flex flex-wrap gap-2"
      }
    >
      {canSignOut && (
        <Button
          type="button"
          variant="outline"
          disabled={saving || signingOut}
          onClick={() => void signOut()}
        >
          {signingOut ? "กำลังออกจากระบบ…" : "ออกจากระบบ"}
        </Button>
      )}
      <Button type="submit" disabled={!canSave || saving || signingOut}>
        {saving ? "กำลังบันทึก…" : action}
      </Button>
    </div>
  );
}

function useCampusSignOut(signOut?: () => Promise<void>) {
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  async function leave() {
    if (!signOut || signingOut) return;
    setSignOutError("");
    setSigningOut(true);
    try {
      await signOut();
    } catch (failure) {
      setSignOutError(identityErrorMessage(failure));
    } finally {
      setSigningOut(false);
    }
  }
  return { busy: signingOut, error: signOutError, leave };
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
  onboarding: boolean,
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
      if (!onboarding) toast.success("บันทึกวิทยาเขตหลักแล้ว");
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
    <main className="grid min-h-dvh place-items-center bg-background px-4 py-8">
      <section
        className="w-full max-w-lg overflow-hidden rounded-lg border border-border border-t-2 border-t-primary bg-card"
        aria-labelledby="campus-onboarding-title"
      >
        <header className="grid gap-3 border-b border-border bg-muted/35 px-5 py-5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-primary">
              <MapPinned aria-hidden="true" /> KU Spot
            </span>
            <Badge variant="outline">{user.username ? `@${user.username}` : "@ku.th"}</Badge>
          </div>
          <h1 id="campus-onboarding-title" className="text-2xl font-semibold">
            เลือกวิทยาเขตหลัก
          </h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            วิทยาเขตหลักเป็นค่าเริ่มต้นของรายการและแผนที่ เปลี่ยนได้ภายหลังในการตั้งค่าโปรไฟล์
          </p>
        </header>
        <CampusPreference required signOut={signOut} />
      </section>
    </main>
  );
}
