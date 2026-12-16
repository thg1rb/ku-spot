// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";

import { CampusOnboarding } from "@/features/auth/components/CampusPreference";

afterEach(cleanup);

const mocks = vi.hoisted(() => ({
  profile: { id: "test", campusId: null as string | null, roles: ["REPORTER"] },
  replaceUser: vi.fn(),
  save: vi.fn(),
  signOut: vi.fn(),
  reload: vi.fn(),
  unavailable: false,
}));

vi.mock("@/features/auth/LiveSession", () => ({
  useLiveSession: () => ({
    session: { user: mocks.profile },
    replaceUser: mocks.replaceUser,
    signOut: mocks.signOut,
  }),
}));

vi.mock("@/lib/api/identity", () => ({
  updateProfileCampus: mocks.save,
}));

vi.mock("@/lib/api/useApiResource", () => ({
  useApiResource: () => ({
    reload: mocks.reload,
    result: mocks.unavailable
      ? { status: "error" }
      : {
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
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  try {
    fireEvent.keyDown(screen.getByRole("combobox", { name: "วิทยาเขตหลัก" }), { key: "ArrowDown" });
    const option = await screen.findByRole("option", { name: "วิทยาเขตศรีราชา" });
    expect(screen.queryByRole("option", { name: "วิทยาเขตบางเขน" })).toBeNull();
    fireEvent.click(option);
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
  fireEvent.click(screen.getByRole("button", { name: "บันทึกและดำเนินการต่อ" }));
  await waitFor(() => expect(mocks.replaceUser).toHaveBeenCalledWith(profile));
  mocks.profile.campusId = profile.campusId;
  rerender(<CampusOnboarding>Workspace</CampusOnboarding>);
  expect(screen.getByText("Workspace")).toBeTruthy();
});

it.each(["ADMINISTRATOR", "CAMPUS_ADMINISTRATOR"])(
  "exempts %s from home campus onboarding",
  (role) => {
    mocks.profile.campusId = null;
    mocks.profile.roles = [role];
    render(<CampusOnboarding>Workspace</CampusOnboarding>);
    expect(screen.getByText("Workspace")).toBeTruthy();
  },
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.unavailable = false;
  mocks.profile.roles = ["REPORTER"];
  mocks.profile.campusId = null;
});

it("offers sign-out from the onboarding footer", () => {
  render(<CampusOnboarding>Workspace</CampusOnboarding>);
  fireEvent.click(screen.getByRole("button", { name: "ออกจากระบบ" }));
  expect(mocks.signOut).toHaveBeenCalledOnce();
});

it("keeps onboarding recoverable when campus data fails", () => {
  mocks.unavailable = true;
  const { rerender } = render(<CampusOnboarding>Workspace</CampusOnboarding>);
  expect(screen.getByRole("alert").textContent).toContain("โหลดรายชื่อวิทยาเขตไม่ได้");
  fireEvent.click(screen.getByRole("button", { name: "ลองอีกครั้ง" }));
  expect(mocks.reload).toHaveBeenCalledOnce();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "ออกจากระบบ" }).disabled).toBe(
    false,
  );
  mocks.unavailable = false;
  rerender(<CampusOnboarding>Workspace</CampusOnboarding>);
  expect(screen.getByRole("combobox", { name: "วิทยาเขตหลัก" })).toBeTruthy();
});
