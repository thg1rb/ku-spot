import { afterEach, expect, it, vi } from "vitest";
import {
  completeDepartmentWork,
  getDepartmentTicket,
  listDepartmentTickets,
  recordDepartmentAction,
  resumeTicket,
  startTicket,
  undoDepartmentCompletion,
} from "@/lib/api/department";
import { activityImagePreviewUrl, uploadActivityImage } from "@/lib/api/media";

afterEach(() => vi.unstubAllGlobals());

it("uses workspace reads and the five Ticket commands", async () => {
  const fetch = vi
    .fn<(path: string, options: RequestInit) => Promise<Response>>()
    .mockImplementation(async () => Response.json({ autoResolved: true }));
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  await listDepartmentTickets({ group: "resolved", pageSize: 100, q: "Gate" }, signal);
  await listDepartmentTickets({ group: "active", myCompletion: "pending" }, signal);
  await getDepartmentTicket("TKT/1", signal);
  await startTicket("id");
  await resumeTicket("id");
  await recordDepartmentAction("id", { summary: "Checked", evidenceImageIds: ["image"] });
  await expect(completeDepartmentWork("id")).resolves.toMatchObject({ autoResolved: true });
  await undoDepartmentCompletion("id", { reason: "Inspect again" });
  expect(fetch.mock.calls.map(([path, request]) => [path, request.method, request.body])).toEqual([
    ["/api/v1/department/tickets?group=resolved&pageSize=100&q=Gate", undefined, undefined],
    ["/api/v1/department/tickets?group=active&myCompletion=pending", undefined, undefined],
    ["/api/v1/department/tickets/TKT%2F1", undefined, undefined],
    ["/api/v1/tickets/id/start", "POST", undefined],
    ["/api/v1/tickets/id/resume", "POST", undefined],
    ["/api/v1/tickets/id/actions", "POST", '{"summary":"Checked","evidenceImageIds":["image"]}'],
    ["/api/v1/tickets/id/departments/complete", "POST", "{}"],
    ["/api/v1/tickets/id/departments/undo-complete", "POST", '{"reason":"Inspect again"}'],
  ]);
});

it("uploads evidence as multipart and uses a same-origin preview", async () => {
  const fetch = vi
    .fn<(path: string, options: RequestInit) => Promise<Response>>()
    .mockImplementation(async () => Response.json({ imageId: "image" }));
  vi.stubGlobal("fetch", fetch);
  const file = new File(["content"], "photo.png", { type: "image/png" });
  const signal = new AbortController().signal;
  await expect(uploadActivityImage(file, signal)).resolves.toMatchObject({ imageId: "image" });
  const [[path, options]] = fetch.mock.calls;
  expect(path).toBe("/api/v1/media/activity-images");
  expect(options.method).toBe("POST");
  expect(options.signal).toBe(signal);
  expect((options.body as FormData).get("file")).toBe(file);
  expect(activityImagePreviewUrl("a/b")).toBe("/api/v1/media/activity-images/a%2Fb");
});
