"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Choice } from "@/components/shared/Controls";
import { MultiChoice } from "@/components/shared/FormControls";
import { roleLabels } from "@/features/auth";
import { isAnyAdmin } from "@/lib/domain/permissions";
import type { CampusUserUpdate, Profile } from "@/lib/api/identity";
import type { Department } from "@/types/domain";
import { campusRoles, UsersDirectory, type SaveUser } from "../components/UsersDirectory";
import { UserAccessDialog, UserAccessForm } from "./UserDialog";

export default function CampusAdminUsers({ campusId }: { campusId: string }) {
  return (
    <UsersDirectory
      campusId={campusId}
      renderEdit={(person, { departments, save, stale }) => {
        if (!person.isActive) {
          return <Badge variant="secondary">บัญชีถูกระงับ</Badge>;
        }
        if (isAnyAdmin(person)) {
          return <Badge variant="secondary">ผู้ดูแลระบบ</Badge>;
        }
        const outsideCampus = [person.reviewerCampusId, person.departmentCampusId].some(
          (id) => id && id !== campusId,
        );
        if (outsideCampus) {
          return (
            <div className="grid gap-1.5 whitespace-normal">
              <Badge variant="outline">ปฏิบัติงานในวิทยาเขตอื่น</Badge>
              <p className="max-w-52 text-xs text-muted-foreground">
                ผู้ดูแลวิทยาเขตนั้นต้องถอนสิทธิ์ก่อนจึงจะแก้ไขได้
              </p>
            </div>
          );
        }
        return (
          <UserAccessDialog
            person={person}
            disabled={stale}
            description="กำหนดบทบาทและหน่วยงานภายในวิทยาเขตที่คุณดูแล"
          >
            {(close) => (
              <CampusAccessForm
                {...{ person, departments, campusId, save, close }}
                disabled={stale}
              />
            )}
          </UserAccessDialog>
        );
      }}
    />
  );
}

function CampusAccessForm({
  person,
  departments,
  campusId,
  save,
  disabled,
  close,
}: {
  person: Profile;
  departments: Department[];
  campusId: string;
  save: SaveUser;
  disabled: boolean;
  close: () => void;
}) {
  const [roles, setRoles] = useState<string[]>(person.roles);
  const [departmentId, setDepartmentId] = useState(person.departmentId ?? "");
  const departmentsInCampus = departments.filter(
    (department) => department.isActive && department.campusId === campusId,
  );
  const options = departmentsInCampus.map(({ id, name }) => ({ value: id, label: name }));
  if (
    person.departmentId &&
    person.departmentCampusId === campusId &&
    !options.some(({ value }) => value === person.departmentId)
  ) {
    options.push({ value: person.departmentId, label: person.departmentName ?? "หน่วยงานปัจจุบัน" });
  }

  function changes(): CampusUserUpdate | string {
    if (!roles.length) return "ผู้ใช้ต้องมีอย่างน้อยหนึ่งบทบาท";
    const staff = roles.includes("DEPARTMENT_STAFF");
    if (staff && !options.some(({ value }) => value === departmentId))
      return "กรุณาเลือกหน่วยงานในวิทยาเขต";
    const patch: CampusUserUpdate = {};
    const reporter = roles.includes("REPORTER");
    const reviewer = roles.includes("REVIEWER");
    if (reporter !== person.roles.includes("REPORTER")) patch.reporter = reporter;
    if (reviewer !== person.roles.includes("REVIEWER")) patch.reviewer = reviewer;
    const department = staff ? departmentId : null;
    if (department !== person.departmentId) patch.departmentId = department;
    return patch;
  }

  return (
    <UserAccessForm {...{ person, disabled, changes, save, close }}>
      <MultiChoice
        legend="บทบาท"
        options={campusRoles.map((role) => ({ value: role, label: roleLabels[role] }))}
        selected={roles}
        onChange={setRoles}
      />
      {roles.includes("DEPARTMENT_STAFF") && (
        <Choice
          label="หน่วยงานที่สังกัด"
          searchable
          searchPlaceholder="ค้นหาหน่วยงาน…"
          value={departmentId}
          options={options}
          onChange={setDepartmentId}
        />
      )}
    </UserAccessForm>
  );
}
