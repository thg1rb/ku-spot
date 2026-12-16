// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AppShell } from "@/components/shared/AppShell";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import { apiFetch } from "@/lib/api/client";
import type { Role } from "@/types/domain";

const navigation = vi.hoisted(() => ({ path: "/feed", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.path,
  useRouter: () => ({ replace: navigation.replace }),
}));

function openShell(roles?: Role[], initialStatus?: number) {
  const fetch = vi.fn(async (path: string) => {
    if (path === "/api/v1/auth/logout") return new Response(null, { status: 204 });
    expect(path).toBe("/api/v1/me");
    if (initialStatus) {
      const status = initialStatus;
      initialStatus = undefined;
      return Response.json({ error: { code: "SERVICE_UNAVAILABLE" } }, { status });
    }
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
  window.history.replaceState(null, "", "/");
  navigation.replace.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([
  "/",
  "/feed",
  "/map",
  "/tickets/TKT-2026-00001?tab=details#thread",
  "/tickets/TKT-2026-00001?tab=details#feedback",
])("gates %s before campus content mounts", async (url) => {
  vi.stubGlobal("BroadcastChannel", undefined);
  window.history.replaceState(null, "", url);
  navigation.path = window.location.pathname;
  const fetch = openShell();
  expect(screen.getByRole("status")).toBeTruthy();
  expect(screen.queryByText("Route content")).toBeNull();
  expect(screen.queryByRole("banner")).toBeNull();
  await waitFor(() =>
    expect(navigation.replace).toHaveBeenCalledWith(
      url === "/" ? "/login" : "/login?next=" + encodeURIComponent(url),
    ),
  );
  expect(screen.queryByText("Route content")).toBeNull();
  expect(screen.queryByRole("banner")).toBeNull();
  expect(fetch.mock.calls.map(([path]) => path)).toEqual(["/api/v1/me"]);
});

it.each<{ role: Role; links: string[]; canReport: boolean }>([
  { role: "REPORTER", links: ["รายงานของฉัน"], canReport: true },
  { role: "REVIEWER", links: ["คิวตรวจสอบ"], canReport: false },
  { role: "DEPARTMENT_STAFF", links: ["งานหน่วยงาน", "สถิติหน่วยงาน"], canReport: false },
  { role: "ADMINISTRATOR", links: [], canReport: false },
])("renders live desktop and mobile navigation for $role", async ({ role, links, canReport }) => {
  openShell([role]);
  await screen.findByRole("banner");
  for (const name of links) expect(screen.getByRole("link", { name })).toBeTruthy();
  expect(!!screen.queryByRole("link", { name: "แจ้งปัญหา" })).toBe(canReport);
  if (role === "ADMINISTRATOR") {
    fireEvent.keyDown(screen.getByRole("button", { name: "ผู้ดูแลระบบ" }), { key: "ArrowDown" });
    const menu = within(await screen.findByRole("menu"));
    for (const name of ["ประเภทปัญหา", "วิทยาเขต", "ปรับแต่ง AI"]) {
      expect(menu.getByRole("menuitem", { name })).toBeTruthy();
    }
    fireEvent.keyDown(menu.getByRole("menuitem", { name: "วิทยาเขต" }), { key: "Escape" });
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

it("revokes the session before routing to login", async () => {
  const fetch = openShell(["REPORTER"]);
  await screen.findByRole("link", { name: "แจ้งปัญหา" });
  fireEvent.click(screen.getByRole("button", { name: /เมนู/ }));
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "ออกจากระบบ" }),
  );
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login"));
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/auth/logout",
    expect.objectContaining({ method: "POST" }),
  );
});

it("redirects to login when another tab logs out", async () => {
  const channel = { onmessage: vi.fn<(event: MessageEvent) => void>(), close: vi.fn() };
  vi.stubGlobal("BroadcastChannel", function () {
    return channel;
  });
  openShell(["REPORTER"]);
  await screen.findByRole("banner");
  act(() => channel.onmessage(new MessageEvent("message", { data: "logout" })));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login"));
  expect(screen.queryByText("Route content")).toBeNull();
});

it("revalidates an expired session and preserves the current deep link", async () => {
  const url = "/tickets/TKT-2026-00001?tab=details#feedback";
  window.history.replaceState(null, "", url);
  navigation.path = window.location.pathname;
  const fetch = openShell(["REPORTER"]);
  await screen.findByRole("banner");
  fetch.mockImplementation(async () =>
    Response.json({ error: { code: "UNAUTHENTICATED" } }, { status: 401 }),
  );
  await expect(apiFetch("/campus/tickets")).rejects.toMatchObject({ status: 401 });
  await waitFor(() =>
    expect(navigation.replace).toHaveBeenCalledWith("/login?next=" + encodeURIComponent(url)),
  );
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    "/api/v1/me",
    "/api/v1/campus/tickets",
    "/api/v1/me",
  ]);
  expect(screen.queryByText("Route content")).toBeNull();
});

it("keeps campus content gated during an outage and retries session verification", async () => {
  vi.stubGlobal("BroadcastChannel", undefined);
  openShell(["REPORTER"], 503);
  await screen.findByRole("alert");
  expect(screen.queryByRole("banner")).toBeNull();
  expect(screen.queryByText("Route content")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "ลองอีกครั้ง" }));
  await screen.findByRole("banner");
  expect(screen.getByText("Route content")).toBeTruthy();
});

it.each([
  {
    role: "ADMINISTRATOR",
    expected: [
      "/admin",
      "/admin/users",
      "/admin/categories",
      "/admin/campuses",
      "/admin/ai-tuning",
    ],
  },
  {
    role: "CAMPUS_ADMINISTRATOR",
    expected: ["/admin", "/admin/users", "/admin/departments", "/admin/locations"],
  },
] satisfies { role: Role; expected: string[] }[])(
  "shows only authorized admin links for $role",
  async ({ role, expected }) => {
    openShell([role]);
    await screen.findByRole("banner");
    fireEvent.click(screen.getByRole("button", { name: /เมนู/ }));
    const mobile = within(await screen.findByRole("dialog"));
    const links = mobile.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links.filter((href) => href?.startsWith("/admin")).sort()).toEqual(expected.sort());
  },
);

it("keeps personal history accessible for a Reviewer without Reporter access", async () => {
  openShell(["REVIEWER"]);
  expect(await screen.findByRole("link", { name: "รายงานของฉัน" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "แจ้งปัญหา" })).toBeNull();
});
