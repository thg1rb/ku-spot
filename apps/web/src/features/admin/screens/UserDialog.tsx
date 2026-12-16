import { useState, type ReactNode } from "react";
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
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Choice, ErrorNotice } from "@/components/shared/Controls";
import { roleLabels } from "@/features/auth";
import type { GlobalUserUpdate, Profile, UserUpdate } from "@/lib/api/identity";
import type { Campus } from "@/types/domain";
import type { SaveUser } from "../components/UsersDirectory";

type AdminLevel = NonNullable<GlobalUserUpdate["roles"]>[0];
const adminLevels = [
  { value: "REPORTER", label: "ผู้ใช้ทั่วไป (ไม่ใช่ผู้ดูแลระบบ)" },
  { value: "CAMPUS_ADMINISTRATOR", label: "ผู้ดูแลวิทยาเขต (Campus Admin)" },
  { value: "ADMINISTRATOR", label: "ผู้ดูแลระบบส่วนกลาง (Global Admin)" },
];

function adminLevel(person: Profile): AdminLevel {
  if (person.roles.includes("ADMINISTRATOR")) return "ADMINISTRATOR";
  if (person.roles.includes("CAMPUS_ADMINISTRATOR")) return "CAMPUS_ADMINISTRATOR";
  return "REPORTER";
}

type GlobalEditorProps = {
  person: Profile;
  campuses?: Campus[];
  save: SaveUser;
  disabled: boolean;
  self: boolean;
};

export function UserDialog(props: GlobalEditorProps) {
  return (
    <UserAccessDialog
      person={props.person}
      disabled={props.disabled}
      description="กำหนดบทบาทผู้ดูแลและสถานะบัญชี"
    >
      {(close) => <GlobalAccessForm {...props} close={close} />}
    </UserAccessDialog>
  );
}

function GlobalAccessForm({
  person,
  campuses,
  save,
  disabled,
  self,
  close,
}: GlobalEditorProps & { close: () => void }) {
  const originalLevel = adminLevel(person);
  const [level, setLevel] = useState(originalLevel);
  const [campusId, setCampusId] = useState(person.adminCampusId ?? "");
  const [active, setActive] = useState(person.isActive);
  const [confirmed, setConfirmed] = useState(false);
  const clearedRoles = person.roles.filter(
    (role) => role === "REVIEWER" || role === "DEPARTMENT_STAFF",
  );
  const confirmPromotion =
    originalLevel === "REPORTER" && level !== "REPORTER" && clearedRoles.length > 0;

  function changes(): GlobalUserUpdate | string {
    if (level === "CAMPUS_ADMINISTRATOR" && !campusId) return "กรุณาเลือกวิทยาเขตที่ดูแล";
    if (confirmPromotion && !confirmed) return "กรุณายืนยันการถอนสิทธิ์ปฏิบัติงาน";
    const patch: GlobalUserUpdate = {};
    if (level !== originalLevel) patch.roles = [level];
    if (level === "CAMPUS_ADMINISTRATOR" && campusId !== person.adminCampusId)
      patch.adminCampusId = campusId;
    if (active !== person.isActive) patch.isActive = active;
    return patch;
  }

  return (
    <UserAccessForm {...{ person, changes, save, disabled, close }}>
      <Choice
        label="บทบาทผู้ดูแล"
        options={adminLevels}
        value={level}
        disabled={self}
        onChange={(value) => {
          setLevel(value as AdminLevel);
          setConfirmed(false);
        }}
      />
      {level === "CAMPUS_ADMINISTRATOR" && (
        <Choice
          label="วิทยาเขตที่ดูแล"
          value={campusId}
          onChange={setCampusId}
          options={(campuses ?? []).map(({ id, nameTh }) => ({ value: id, label: nameTh }))}
        />
      )}
      <Label className="min-h-11">
        <Switch checked={active} onCheckedChange={setActive} disabled={self} /> เปิดใช้งานบัญชี
      </Label>
      {self && (
        <p className="text-sm text-muted-foreground">
          บัญชีของคุณได้รับการคุ้มครองจากการลดบทบาทและปิดใช้งาน
        </p>
      )}
      {confirmPromotion && (
        <div className="grid gap-2 rounded-md border border-border bg-muted/45 p-3 text-sm">
          <p>
            เมื่อแต่งตั้งเป็นผู้ดูแล ระบบจะถอนบทบาท{" "}
            {clearedRoles.map((role) => roleLabels[role]).join(" และ ")} พร้อมขอบเขตที่ได้รับมอบหมาย
          </p>
          <Label className="min-h-10">
            <Switch checked={confirmed} onCheckedChange={setConfirmed} /> ยืนยันการถอนสิทธิ์ปฏิบัติงาน
          </Label>
        </div>
      )}
    </UserAccessForm>
  );
}

export function UserAccessDialog({
  person,
  disabled,
  description,
  children,
}: {
  person: Profile;
  disabled: boolean;
  description: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          disabled={disabled}
          variant="outline"
          className="w-full px-3.5 md:w-auto"
          aria-label={`แก้ไขสิทธิ์ @${person.username}`}
        >
          <UserCog aria-hidden="true" /> แก้ไขสิทธิ์
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] min-w-0 flex-col gap-0 p-0 sm:max-w-[min(32rem,calc(100%-2rem))]">
        <DialogHeader className="min-w-0 shrink-0 rounded-t-lg border-b border-border bg-muted/30 px-5 py-4 pr-14 [overflow-wrap:anywhere]">
          <DialogTitle>แก้ไขสิทธิ์ @{person.username}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {open && children(() => setOpen(false))}
      </DialogContent>
    </Dialog>
  );
}

export function UserAccessForm({
  person,
  disabled,
  changes,
  save,
  close,
  children,
}: {
  person: Profile;
  disabled: boolean;
  changes: () => UserUpdate | string;
  save: SaveUser;
  close: () => void;
  children: ReactNode;
}) {
  const action = useActionFeedback();
  const [error, setError] = useState("");
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        const patch = changes();
        if (typeof patch === "string") {
          setError(patch);
          return;
        }
        setError("");
        void action.run(
          () => save(person.id, patch),
          (result) => {
            if (result.ok) {
              close();
              if (Object.keys(patch).length) toast.success("บันทึกสิทธิ์ผู้ใช้แล้ว");
            } else setError(result.message);
          },
        );
      }}
    >
      <div className="grid min-h-0 min-w-0 flex-1 content-start gap-4 overflow-y-auto px-5 py-4">
        {children}
        {error && <ErrorNotice message={error} />}
      </div>
      <DialogFooter className="mx-0 mb-0 shrink-0 rounded-b-lg px-5 py-3.5">
        <Button type="submit" disabled={disabled || action.pending}>
          <ActionLabel pending={action.pending}>บันทึกสิทธิ์</ActionLabel>
        </Button>
      </DialogFooter>
    </form>
  );
}
