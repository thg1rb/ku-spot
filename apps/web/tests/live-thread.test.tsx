// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLiveThread } from "@/features/tickets/components/useLiveThread";
import type { PrivateMessage, TicketThread } from "@/lib/api/threads";

class TestSource extends EventTarget {
  static readonly CLOSED = 2;
  static readonly opened: TestSource[] = [];
  onopen?: () => void;
  onerror?: () => void;
  readyState = 0;
  close = vi.fn(() => {
    this.readyState = TestSource.CLOSED;
  });

  constructor(readonly url: string) {
    super();
    TestSource.opened.push(this);
  }

  emit(name: string, data: unknown) {
    this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data) }));
  }
}

const message: PrivateMessage = {
  id: "first",
  ticketId: "id",
  authorId: "other",
  authorRole: "DEPARTMENT_STAFF",
  authorUsername: "reviewer",
  authorDepartmentId: null,
  authorDepartmentName: null,
  messageType: "USER_MESSAGE",
  images: [],
  body: "First",
  createdAt: "2026-11-30T10:00:00.000001Z",
};

const waiting: TicketThread = {
  ticketStatus: "WAITING_INFORMATION",
  canView: true,
  canPost: true,
  messages: [message],
};

function fetchThread(snapshot = waiting) {
  const fetch = vi.fn(async () => Response.json(snapshot));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

beforeEach(() => {
  TestSource.opened.length = 0;
  vi.stubGlobal("EventSource", TestSource);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("streams ordered messages and uses the received cursor after a hidden tab pause", async () => {
  const fetch = fetchThread();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const { result, unmount } = renderHook(() => useLiveThread("id"));
  await waitFor(() => expect(TestSource.opened).toHaveLength(1));
  const source = TestSource.opened[0]!;
  expect(source.url).toMatch(/afterId=first$/);
  vi.useFakeTimers();

  const own = { ...message, id: "own", createdAt: "2026-11-30T10:00:00.000003Z" };
  const incoming = { ...message, id: "incoming", createdAt: "2026-11-30T10:00:00.000002Z" };
  act(() => {
    source.onopen?.();
    result.current.append(own);
    source.emit("message.created", incoming);
  });
  expect(result.current.connection).toBe("live");
  expect(result.current.thread?.messages.map(({ id }) => id)).toEqual(["first", "incoming", "own"]);

  hidden.mockReturnValue(true);
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(30_000);
  });
  expect(source.close).toHaveBeenCalledOnce();
  hidden.mockReturnValue(false);
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  const next = TestSource.opened[1]!;
  expect(next.url).toMatch(/afterId=incoming$/);
  act(() => next.emit("message.created", own));
  expect(result.current.thread?.messages).toHaveLength(3);
  expect(fetch).toHaveBeenCalledOnce();
  unmount();
  expect(next.close).toHaveBeenCalledOnce();
});

it.each(["IN_PROGRESS", "RESOLVED", "VOIDED", "ACCESS_REVOKED"] as const)(
  "applies terminal outcome %s and refreshes the parent",
  async (status) => {
    fetchThread();
    const changed = vi.fn();
    const { result } = renderHook(() => useLiveThread("id", changed));
    await waitFor(() => expect(TestSource.opened).toHaveLength(1));
    const source = TestSource.opened[0]!;
    const marker = { ...message, id: "closing", messageType: "SESSION_CLOSED" };
    act(() => {
      if (status === "ACCESS_REVOKED") source.emit("access.revoked", { ticketId: "id" });
      else
        source.emit("thread.state_changed", {
          ticketId: "id",
          ticketStatus: status,
          canView: status === "IN_PROGRESS",
          canPost: false,
          message: marker,
        });
    });
    if (status === "IN_PROGRESS") {
      expect(result.current.thread?.canPost).toBe(false);
      expect(result.current.thread?.messages).toContainEqual(marker);
    } else {
      expect(result.current.thread).toBeNull();
    }
    expect(source.close).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenCalledOnce();
  },
);

it("leaves read-only history disconnected", async () => {
  fetchThread({ ...waiting, ticketStatus: "IN_PROGRESS", canPost: false });
  const { result } = renderHook(() => useLiveThread("id"));
  await waitFor(() => expect(result.current.thread?.canPost).toBe(false));
  expect(TestSource.opened).toHaveLength(0);
});

it("falls back to polling and retries streaming", async () => {
  const fetch = fetchThread();
  const { result } = renderHook(() => useLiveThread("id"));
  await waitFor(() => expect(TestSource.opened).toHaveLength(1));
  vi.useFakeTimers();
  const source = TestSource.opened[0]!;
  await act(async () => {
    for (let count = 0; count < 3; count++) source.onerror?.();
  });
  expect(result.current.connection).toBe("polling");
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(async () => vi.advanceTimersByTimeAsync(63_000));
  expect(TestSource.opened).toHaveLength(2);
});
