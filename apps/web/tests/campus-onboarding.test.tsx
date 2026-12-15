// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CampusOnboarding } from "@/features/auth/components/CampusPreference";

afterEach(cleanup);

const mocks = vi.hoisted(() => ({
  profile: { id: "test", campusId: null as string | null, roles: ["REPORTER"] },
  replaceUser: vi.fn(),
  save: vi.fn(),
}));

vi.mock("@/features/auth/LiveSession", () => ({
  useLiveSession: () => ({
    session: { user: mocks.profile },
    replaceUser: mocks.replaceUser,
  }),
}));

vi.mock("@/lib/api/identity", () => ({
  updateProfileCampus: mocks.save,
}));

vi.mock("@/lib/api/useApiResource", () => ({
  useApiResource: () => ({
    result: {
      status: "ready",
      value: {
        campuses: [
          { id: "src", nameTh: "วิทยาเขตศรีราชา", isActive: true },
          { id: "bkn", nameTh: "วิทยาเขตบางเขน", isActive: false },
        ],
      },
    },
  }),
}));

it("requires an active home campus before a reporter can enter the workspace", async () => {
  const profile = { ...mocks.profile, campusId: "src" };
  mocks.save.mockResolvedValueOnce(profile);
  const { rerender } = render(<CampusOnboarding>Workspace</CampusOnboarding>);
  expect(screen.queryByText("Workspace")).toBeNull();
  expect(screen.queryByRole("option", { name: "วิทยาเขตบางเขน" })).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "วิทยาเขตหลัก" }), {
    target: { value: "src" },
  });
  fireEvent.click(screen.getByRole("button", { name: "บันทึกและดำเนินการต่อ" }));
  await waitFor(() => expect(mocks.replaceUser).toHaveBeenCalledWith(profile));
  mocks.profile.campusId = profile.campusId;
  rerender(<CampusOnboarding>Workspace</CampusOnboarding>);
  expect(screen.getByText("Workspace")).toBeTruthy();
});

it("exempts a campus administrator from home campus onboarding", () => {
  mocks.profile.campusId = null;
  mocks.profile.roles = ["CAMPUS_ADMINISTRATOR"];
  render(<CampusOnboarding>Workspace</CampusOnboarding>);
  expect(screen.getByText("Workspace")).toBeTruthy();
});
