import { afterEach, expect, it, vi } from "vitest";
import { proxyAPI } from "@/lib/api/proxy";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("forwards the stream and replay inputs and uses downstream cancellation", async () => {
  vi.stubEnv("API_BASE_URL", "http://127.0.0.1:8080");
  const abort = new AbortController();
  const request = new Request("http://localhost/api/v1/tickets/id/thread/events?afterId=old", {
    headers: {
      accept: "text/event-stream",
      cookie: "session=test",
      "last-event-id": "latest",
      "x-request-id": "thread-test",
    },
    signal: abort.signal,
  });
  const bytes = new TextEncoder().encode(": keepalive\n\n");
  const upstream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
    },
  });
  const fetch = vi.fn(async (_url: URL, options: RequestInit) => {
    expect(options.signal).toBe(request.signal);
    return new Response(upstream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  });
  vi.stubGlobal("fetch", fetch);
  const response = await proxyAPI(request, ["tickets", "id", "thread", "events"], true);
  expect(fetch.mock.calls[0]?.[0].search).toBe("?afterId=old");
  const headers = new Headers(fetch.mock.calls[0]?.[1].headers);
  expect(headers.get("Last-Event-ID")).toBe("latest");
  expect(headers.get("Cookie")).toBe("session=test");
  expect(headers.get("Accept")).toBe("text/event-stream");
  expect(headers.get("X-Request-Id")).toBe("thread-test");
  expect(response.headers.get("X-Accel-Buffering")).toBe("no");
  const body = response.body!.getReader();
  expect(await body.read()).toEqual({ done: false, value: bytes });
  abort.abort();
  expect(fetch.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  await body.cancel();
});
