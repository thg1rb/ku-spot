"use client";

import { useLiveSession } from "@/features/auth/LiveSession";
import { isCampusAdmin, isExclusiveAdmin } from "@/lib/domain/permissions";
import { UsersDirectory } from "../components/UsersDirectory";
import CampusAdminUsers from "./CampusAdminUsers";
import { UserDialog } from "./UserDialog";

export default function AdminUsersScreen() {
  const { session } = useLiveSession();
  const user = session.user;
  if (isCampusAdmin(user) && user?.adminCampusId) {
    return <CampusAdminUsers key={user.adminCampusId} campusId={user.adminCampusId} />;
  }
  if (!user || !isExclusiveAdmin(user)) return null;
  return (
    <UsersDirectory
      renderEdit={(person, { campuses, save, stale }) => (
        <UserDialog
          person={person}
          campuses={campuses}
          save={save}
          disabled={stale}
          self={user.id === person.id}
        />
      )}
    />
  );
}
