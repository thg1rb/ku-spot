// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AppShell } from "@/components/shared/AppShell";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import type { Role } from "@/types/domain";

const navigation = vi.hoisted(() => ({ path: "/feed", push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.path,
  useRouter: () => ({ push: navigation.push }),
}));

function openShell(roles?: Role[]) {
  vi.stubGlobal("BroadcastChannel", undefined);
  const fetch = vi.fn(async (path: string) => {
    if (path === "/api/v1/auth/logout") return new Response(null, { status: 204 });
    expect(path).toBe("/api/v1/me");
    return roles
      ? Response.json({ id: "user", username: "campus_user", roles })
      : Response.json({ error: { code: "UNAUTHENTICATED" } }, { status: 401 });
  });
  vi.stubGlobal("fetch", fetch);
  render(
    <LiveSessionProvider>
      <AppShell>
        <p>Route content</p>
      </AppShell>
    </LiveSessionProvider>,
  );
  return fetch;
}

afterEach(() => {
  cleanup();
  navigation.path = "/feed";
  navigation.push.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("renders a development guest's route without reporting or simulation controls", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const fetch = openShell();
  expect(within(screen.getByRole("main")).getByText("Route content")).toBeTruthy();
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/v1/me", expect.anything()));
  expect(screen.getByRole("link", { name: /เข้าสู่ระบบด้วยบัญชี Google/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "แจ้งปัญหา" })).toBeNull();
  expect(screen.queryByText(/โหมดจำลอง/)).toBeNull();
});

it.each<{ role: Role; links: string[]; canReport: boolean }>([
  { role: "REPORTER", links: ["รายงานของฉัน"], canReport: true },
  { role: "REVIEWER", links: ["คิวตรวจสอบ"], canReport: false },
  { role: "DEPARTMENT_STAFF", links: ["งานหน่วยงาน", "สถิติหน่วยงาน"], canReport: false },
  { role: "ADMINISTRATOR", links: [], canReport: false },
])("renders live desktop and mobile navigation for $role", async ({ role, links, canReport }) => {
  openShell([role]);
  await waitFor(() =>
    expect(screen.queryByRole("link", { name: /เข้าสู่ระบบด้วยบัญชี Google/ })).toBeNull(),
  );
  for (const name of links) expect(screen.getByRole("link", { name })).toBeTruthy();
  expect(!!screen.queryByRole("link", { name: "แจ้งปัญหา" })).toBe(canReport);
  if (role === "ADMINISTRATOR") {
    fireEvent.keyDown(screen.getByRole("button", { name: "ผู้ดูแลระบบ" }), { key: "ArrowDown" });
    const menu = within(await screen.findByRole("menu"));
    for (const name of ["ประเภทปัญหา", "หน่วยงาน", "สถานที่"]) {
      expect(menu.getByRole("menuitem", { name })).toBeTruthy();
    }
    fireEvent.keyDown(menu.getByRole("menuitem", { name: "สถานที่" }), { key: "Escape" });
  }
  fireEvent.click(screen.getByRole("button", { name: /เมนู/ }));
  const mobile = within(await screen.findByRole("dialog"));
  for (const name of links) expect(mobile.getByRole("link", { name })).toBeTruthy();
  expect(!!mobile.queryByRole("link", { name: "แจ้งปัญหา" })).toBe(canReport);
});

it("renders /login in the portal without the site navigation", () => {
  navigation.path = "/login";
  openShell();
  expect(screen.getByRole("main").textContent).toContain("Route content");
  expect(screen.queryByRole("banner")).toBeNull();
});

it("revokes the session before routing to the public feed", async () => {
  const fetch = openShell(["REPORTER"]);
  await screen.findByRole("link", { name: "แจ้งปัญหา" });
  fireEvent.click(screen.getByRole("button", { name: /เมนู/ }));
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "ออกจากระบบ" }),
  );
  await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/feed"));
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/auth/logout",
    expect.objectContaining({ method: "POST" }),
  );
});
