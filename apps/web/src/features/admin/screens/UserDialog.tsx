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
