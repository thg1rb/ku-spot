import { afterEach, expect, it, vi } from "vitest";
import { getTicketThread, requestAdditionalInfo, postThreadMessage } from "@/lib/api/threads";
import { upsertTicketFeedback, type FeedbackInput } from "@/lib/api/feedback";

afterEach(() => vi.unstubAllGlobals());

it("uses cookie authentication and encoded identifiers for thread and feedback commands", async () => {
  const fetch = vi.fn<(path: string, options: RequestInit) => Promise<Response>>(async () =>
    Response.json({}),
  );
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  const input: FeedbackInput = { ratings: { speed: 1, quality: 2, communication: 4, overall: 5 } };
  await getTicketThread("id/1", signal);
  await requestAdditionalInfo("id/1", "question");
  await postThreadMessage("id/1", "reply");
  await upsertTicketFeedback("id/1", input);
  expect(fetch.mock.calls.map(([path, options]) => [path, options.method, options.body])).toEqual([
    ["/api/v1/tickets/id%2F1/thread", undefined, undefined],
    ["/api/v1/tickets/id%2F1/thread/request-info", "POST", '{"body":"question"}'],
    ["/api/v1/tickets/id%2F1/thread/messages", "POST", '{"body":"reply"}'],
    ["/api/v1/tickets/id%2F1/feedback", "PUT", JSON.stringify(input)],
  ]);
  expect(fetch.mock.calls[0][1]).toMatchObject({
    signal,
    credentials: "include",
    cache: "no-store",
  });
});
