import { useState } from "react";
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
import { Choice, ErrorNotice, labelOptions, namedOptions } from "@/components/shared/Controls";
import { MultiChoice } from "@/components/shared/FormControls";
import { roleLabels } from "@/features/auth";
import { type Profile, type UserUpdate } from "@/lib/api/identity";
import type { Department, Role } from "@/types/domain";

const noDepartment = { value: "none", label: "ไม่สังกัดหน่วยงาน" };

type Account = Profile;

export type SaveUser = (
  person: Account,
  changes: Required<UserUpdate>,
) => Promise<{ ok: true } | { ok: false; message: string }>;

export function UserDialog({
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
          className="w-full px-3.5 whitespace-nowrap! md:w-auto"
          aria-label={`แก้ไขสิทธิ์ @${person.username}`}
        >
          <UserCog aria-hidden="true" /> แก้ไขสิทธิ์
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] min-w-0 flex-col gap-0 p-0 sm:max-w-[min(32rem,calc(100%-2rem))]">
        <DialogHeader className="min-w-0 shrink-0 rounded-t-lg border-b border-border bg-muted/30 px-5 py-4 pr-14 [overflow-wrap:anywhere]">
          <DialogTitle>แก้ไขสิทธิ์ @{person.username}</DialogTitle>
          <DialogDescription>กำหนดบทบาท สถานะบัญชี และหน่วยงานที่สังกัด</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 min-w-0 flex-1 content-start gap-4 overflow-y-auto px-5 py-4">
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
        <DialogFooter className="mx-0 mb-0 shrink-0 rounded-b-lg px-5 py-3.5">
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
      </DialogContent>
    </Dialog>
  );
}
