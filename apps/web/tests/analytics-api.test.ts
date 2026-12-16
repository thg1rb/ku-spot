import { afterEach, expect, it, vi } from "vitest";
import { getAdminAnalytics, getDepartmentAnalytics } from "@/lib/api/analytics";

afterEach(() => vi.unstubAllGlobals());

it("preserves cancellation and encodes system filters without adding a department scope", async () => {
  const fetch = vi.fn<(path: string, options: RequestInit) => Promise<Response>>(async () =>
    Response.json({}),
  );
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  await getDepartmentAnalytics("30d", signal);
  await getAdminAnalytics({ period: "7d", departmentQ: "Road & Gate" }, signal);
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    "/api/v1/department/analytics?period=30d",
    "/api/v1/admin/analytics?period=7d&departmentQ=Road+%26+Gate",
  ]);
  for (const [, options] of fetch.mock.calls) {
    expect(options).toMatchObject({ signal, credentials: "include", cache: "no-store" });
  }
});
