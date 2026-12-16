"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Building2,
  Eye,
  Globe,
  LockKeyhole,
  Mail,
  Save,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { Skeleton } from "@/components/ui/skeleton";
import { AccessNotice, ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { isAnyAdmin } from "@/lib/domain/permissions";
import { type Profile, updateUsername } from "@/lib/api/identity";
import { CampusPreference } from "../components/CampusPreference";
import { getPublicMasterData } from "@/lib/api/masterdata";
import { useApiResource } from "@/lib/api/useApiResource";
import { useLiveSession } from "../LiveSession";
import { identityErrorMessage } from "../authErrors";
import { usernameError } from "@/lib/domain/validation";
import { RoleBadge } from "../components/RoleBadge";

const panelHeadingClass = "grid gap-2 border-b border-border bg-muted/35 px-5 py-3.5";

function PublicIdentity({ user }: { user: Profile }) {
  const { replaceUser } = useLiveSession();
  const action = useActionFeedback();
  const [name, setName] = useState(user.username);
  const [error, setError] = useState("");
  const validation = usernameError(name.trim());
  const preview = name.trim() || user.username;

  return (
    <section
      className="campus-panel grid min-w-0 overflow-hidden"
      aria-labelledby="public-identity-heading"
    >
      <div className={panelHeadingClass}>
        <Badge
          variant="outline"
          data-tone="success"
          className="h-auto w-fit max-w-full whitespace-normal"
        >
          <Globe aria-hidden="true" /> ข้อมูลนี้แสดงแก่ผู้ใช้ในระบบ มก.
        </Badge>
        <h2 id="public-identity-heading" className="font-semibold">
          ชื่อผู้ใช้ในระบบ มก.
        </h2>
      </div>
      <div className="grid gap-5 p-5">
        <div className="flex min-w-0 items-center gap-3 rounded-lg border border-[var(--color-brand-border)] bg-[var(--color-brand-soft)] p-3.5">
          <Avatar size="lg" aria-hidden="true">
            <AvatarFallback className="bg-primary font-semibold text-primary-foreground">
              {preview.slice(0, 1).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">ตัวอย่างชื่อที่แสดง</p>
            <p className="font-semibold text-primary [overflow-wrap:anywhere]">@{preview}</p>
          </div>
        </div>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (validation) return;
            void action.run(
              async () => {
                try {
                  replaceUser(await updateUsername(name.trim()));
                  return { ok: true as const };
                } catch (error) {
                  return { ok: false as const, message: identityErrorMessage(error) };
                }
              },
              (result) => {
                if (result.ok) {
                  setName(name.trim());
                  setError("");
                  toast.success("บันทึกชื่อผู้ใช้แล้ว");
                } else setError(result.message);
              },
            );
          }}
        >
          <Field data-invalid={!!validation}>
            <FieldLabel htmlFor="username">ชื่อผู้ใช้ในระบบ มก.</FieldLabel>
            <Input
              id="username"
              name="username"
              autoComplete="username"
              spellCheck={false}
              value={name}
              readOnly={action.pending}
              aria-invalid={!!validation}
              aria-required="true"
              aria-describedby={validation ? "username-hint username-error" : "username-hint"}
              onChange={(event) => {
                setName(event.target.value);
                setError("");
              }}
            />
            <FieldDescription id="username-hint">
              ใช้ตัวอักษรอังกฤษ ตัวเลข หรือขีดล่าง 3–30 ตัว เมื่อบันทึกแล้ว ชื่อใหม่จะแสดงในรายงานที่ยืนยันแล้วทั้งหมดของคุณ
              รวมถึงรายงานเดิม
            </FieldDescription>
            <div aria-live="polite">
              {validation && <FieldError id="username-error">{validation}</FieldError>}
            </div>
          </Field>
          {!validation && error && <ErrorNotice message={error} />}
          <Button
            type="submit"
            disabled={action.pending || !!validation || name.trim() === user.username}
            className="w-full justify-self-start sm:w-auto"
          >
            <ActionLabel pending={action.pending}>
              <Save aria-hidden="true" /> บันทึกชื่อผู้ใช้
            </ActionLabel>
          </Button>
        </form>
      </div>
    </section>
  );
}

function PrivateAccount({ user, department }: { user: Profile; department?: string }) {
  const fields = [
    { label: "ชื่อบัญชี Google", value: user.realName, icon: UserRound },
    { label: "อีเมลมหาวิทยาลัย (@ku.th)", value: user.email, icon: Mail },
    {
      label: "ผู้ให้บริการยืนยันตัวตน",
      value: user.hostedDomain ? `Google OAuth (โดเมน @${user.hostedDomain})` : user.authProvider,
      icon: LockKeyhole,
    },
    {
      label: "สถานะการยืนยันอีเมล",
      value: user.emailVerified ? "ยืนยันแล้ว" : "ยังไม่ยืนยัน",
      icon: ShieldCheck,
    },
  ];
  return (
    <section
      className="campus-panel grid min-w-0 overflow-hidden"
      aria-labelledby="private-account-heading"
    >
      <div className={panelHeadingClass}>
        <Badge
          variant="outline"
          data-tone="indigo"
          className="h-auto w-fit max-w-full whitespace-normal"
        >
          <LockKeyhole aria-hidden="true" /> ข้อมูลบัญชีส่วนตัว
        </Badge>
        <h2 id="private-account-heading" className="font-semibold">
          ข้อมูลส่วนตัวจากบัญชี @ku.th
        </h2>
      </div>
      <div className="grid gap-4 p-5">
        <dl className="grid divide-y">
          {fields.map(({ label, value, icon: Icon }) => (
            <div
              key={label}
              className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 py-3 first:pt-1 last:pb-1"
            >
              <span className="row-span-2 grid size-8 place-items-center rounded-lg bg-muted text-primary">
                <Icon size={16} aria-hidden="true" />
              </span>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="font-medium [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
        <Separator />
        <div className="grid gap-2">
          <h3 className="text-sm font-semibold">บทบาทที่ได้รับ</h3>
          <div className="flex flex-wrap gap-1.5">
            {user.roles.map((role) => (
              <RoleBadge key={role} role={role} />
            ))}
          </div>
          {department && (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <Building2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> หน่วยงานปฏิบัติงาน
              · {department}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

export default function ProfileSettingsScreen() {
  const { session, refresh } = useLiveSession();
  const user = session.user;
  const departmentId = user?.roles.includes("DEPARTMENT_STAFF") ? user.departmentId : null;
  const { result: masterData } = useApiResource(getPublicMasterData, departmentId != null);
  if (session.status === "loading")
    return (
      <PageFrame>
        <div role="status" className="grid gap-5">
          <span className="sr-only">กำลังโหลดโปรไฟล์…</span>
          <Skeleton className="h-28" />
          <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
            <Skeleton className="h-64" />
            <div className="grid gap-4">
              <Skeleton className="h-64" />
              <Skeleton className="h-44" />
            </div>
          </div>
        </div>
      </PageFrame>
    );
  if (session.status === "unavailable")
    return (
      <PageFrame>
        <ErrorNotice message={session.error} />
        <Button onClick={() => void refresh()}>ลองอีกครั้ง</Button>
      </PageFrame>
    );
  if (!user) return <AccessNotice loggedIn={false} path="/settings/profile" />;
  const admin = isAnyAdmin(user);
  const department =
    departmentId && masterData.status === "ready"
      ? masterData.value.departments.find((item) => item.id === departmentId)
      : undefined;
  return (
    <PageFrame>
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border border-l-4 border-l-primary bg-card p-5 sm:p-6">
        <div className="grid gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">ตั้งค่าโปรไฟล์</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            จัดการชื่อผู้ใช้ วิทยาเขตหลัก และข้อมูลบัญชี มก.
          </p>
          <div className="flex flex-wrap gap-2" aria-label="บทบาทที่ได้รับ">
            {user.roles.map((role) => (
              <RoleBadge key={role} role={role} />
            ))}
          </div>
        </div>
        {!admin && (
          <Button asChild variant="outline">
            <Link href={`/u/${encodeURIComponent(user.username)}`}>
              <Eye aria-hidden="true" /> ดูโปรไฟล์ผู้ใช้งาน
            </Link>
          </Button>
        )}
      </header>
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <PublicIdentity user={user} key={user.id} />
        <div className="grid gap-4">
          <PrivateAccount user={user} department={department?.name} />
          {user.campusId !== undefined && (
            <section className="campus-panel overflow-hidden" aria-labelledby="home-campus-heading">
              <div className={panelHeadingClass}>
                <Badge variant="outline" className="w-fit">
                  <LockKeyhole aria-hidden="true" /> การตั้งค่าส่วนตัว
                </Badge>
                <h2 id="home-campus-heading" className="font-semibold">
                  วิทยาเขตเริ่มต้น
                </h2>
              </div>
              <div className="grid gap-3 p-5">
                <p className="text-sm leading-relaxed text-muted-foreground">
                  ใช้เป็นค่าเริ่มต้นของรายการและแผนที่
                </p>
                <CampusPreference />
              </div>
            </section>
          )}
        </div>
      </div>
    </PageFrame>
  );
}
