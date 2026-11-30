// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LivePrivateThread } from "@/features/tickets/components/PrivateThread";
import { LiveRequestInfo } from "@/features/tickets/components/TicketStatusActions";
import { LiveFeedbackPanel } from "@/features/tickets/components/TicketPanels";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import type { FeedbackAggregate, TicketFeedback } from "@/lib/api/feedback";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const me = { id: "me", username: "reporter", roles: ["REPORTER"], isActive: true };
const message = {
  id: "msg",
  ticketId: "id",
  authorId: "other",
  authorRole: "REVIEWER",
  authorUsername: "reviewer",
  authorDepartmentId: null,
  authorDepartmentName: null,
  body: "Private question",
  createdAt: "2026-11-30T10:00:00Z",
};

it("posts a private reply, refreshes the thread, and hides a denied thread", async () => {
  let reply = false;
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (path === "/api/v1/me") return Response.json(me);
    if (path.endsWith("/messages")) {
      expect(options.body).toBe('{"body":"Private reply"}');
      reply = true;
      return Response.json(message, { status: 201 });
    }
    if (path.includes("/other/")) return new Response(null, { status: 403 });
    return Response.json({
      ticketStatus: "WAITING_INFORMATION",
      canView: true,
      canPost: true,
      messages: reply
        ? [message, { ...message, id: "reply", authorId: "me", body: "Private reply" }]
        : [message],
    });
  });
  vi.stubGlobal("fetch", fetch);
  const view = (ticketId: string) => (
    <LiveSessionProvider>
      <LivePrivateThread ticketId={ticketId} status="WAITING_INFORMATION" />
    </LiveSessionProvider>
  );
  const { rerender } = render(view("id"));
  expect(await screen.findByText("Private question")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("ข้อความตอบกลับ"), { target: { value: "Private reply" } });
  fireEvent.click(screen.getByRole("button", { name: "ส่ง" }));
  expect(await screen.findByText("Private reply")).toBeTruthy();
  rerender(view("other"));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith("/api/v1/tickets/other/thread", expect.anything()),
  );
  expect(screen.queryByRole("log")).toBeNull();
});

it("shows read-only history and submits a request through the workspace dialog", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, options: RequestInit) => {
      if (path === "/api/v1/me") return Response.json(me);
      if (path.endsWith("/request-info")) {
        expect(options.body).toBe('{"body":"Please clarify"}');
        return Response.json({ ticketStatus: "WAITING_INFORMATION", message }, { status: 201 });
      }
      return Response.json({
        ticketStatus: "IN_PROGRESS",
        canView: true,
        canPost: false,
        messages: [message],
      });
    }),
  );
  const reload = vi.fn();
  render(
    <LiveSessionProvider>
      <LivePrivateThread ticketId="id" status="IN_PROGRESS" />
      <LiveRequestInfo
        ticket={{ id: "id", status: "IN_PROGRESS" }}
        disabled={false}
        reload={reload}
      />
    </LiveSessionProvider>,
  );
  expect(await screen.findByText("Private question")).toBeTruthy();
  expect(screen.queryByLabelText("ข้อความตอบกลับ")).toBeNull();
  expect(screen.getByText(/อ่านอย่างเดียว/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "ขอข้อมูลเพิ่มเติม" }));
  fireEvent.change(screen.getByLabelText("คำถามถึงผู้แจ้ง (ส่วนตัว)"), {
    target: { value: "Please clarify" },
  });
  fireEvent.click(screen.getByRole("button", { name: "ยืนยัน" }));
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
});

it("shows public aggregates and prefills private feedback only for eligible viewers", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const aggregate: FeedbackAggregate = {
    count: 1,
    average: 4,
    dimensions: { speed: 4, quality: 4, communication: 4, overall: 4 },
  };
  const submission: TicketFeedback = {
    id: "feedback",
    ticketId: "id",
    ratings: { speed: 4, quality: 4, communication: 4, overall: 4 },
    comment: "Private note",
    createdAt: message.createdAt,
    updatedAt: message.createdAt,
  };
  const fetch = vi.fn(async (_path: string, options: RequestInit) => {
    expect(JSON.parse(String(options.body))).toEqual({
      ratings: submission.ratings,
      comment: "Updated private note",
    });
    return Response.json({
      submission: { ...submission, comment: "Updated private note" },
      aggregate: { ...aggregate, average: 4.5 },
    });
  });
  vi.stubGlobal("fetch", fetch);
  const { rerender } = render(
    <LiveFeedbackPanel
      ticket={{
        id: "id",
        feedbackAggregate: aggregate,
        viewerCanSubmitFeedback: false,
        viewerFeedback: null,
      }}
    />,
  );
  expect(screen.getByText("4.0 / 5.0")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  rerender(
    <LiveFeedbackPanel
      ticket={{
        id: "id",
        feedbackAggregate: aggregate,
        viewerCanSubmitFeedback: true,
        viewerFeedback: submission,
      }}
    />,
  );
  const comment = screen.getByLabelText("ความคิดเห็นเพิ่มเติม (ถ้ามี)");
  expect((comment as HTMLTextAreaElement).value).toBe("Private note");
  fireEvent.change(comment, { target: { value: "  Updated private note  " } });
  fireEvent.click(screen.getByRole("button", { name: "บันทึกคะแนนประเมิน" }));
  expect(await screen.findByText("4.5 / 5.0")).toBeTruthy();

  // Switching tickets must reset local saved state and form inputs cleanly.
  rerender(
    <LiveFeedbackPanel
      ticket={{
        id: "other-ticket",
        feedbackAggregate: {
          count: 0,
          average: null,
          dimensions: { speed: null, quality: null, communication: null, overall: null },
        },
        viewerCanSubmitFeedback: true,
        viewerFeedback: null,
      }}
    />,
  );
  expect(screen.getByText("— / 5.0")).toBeTruthy();
  expect((screen.getByLabelText("ความคิดเห็นเพิ่มเติม (ถ้ามี)") as HTMLTextAreaElement).value).toBe("");
});

it("trims whitespace-only feedback comments to null before sending", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const aggregate: FeedbackAggregate = {
    count: 1,
    average: 4,
    dimensions: { speed: 4, quality: 4, communication: 4, overall: 4 },
  };
  const submission: TicketFeedback = {
    id: "feedback",
    ticketId: "id",
    ratings: { speed: 4, quality: 4, communication: 4, overall: 4 },
    comment: "Old note",
    createdAt: message.createdAt,
    updatedAt: message.createdAt,
  };
  const fetch = vi.fn(async (_path: string, options: RequestInit) => {
    expect(JSON.parse(String(options.body))).toEqual({
      ratings: submission.ratings,
      comment: null,
    });
    return Response.json({
      submission: { ...submission, comment: null },
      aggregate,
    });
  });
  vi.stubGlobal("fetch", fetch);
  render(
    <LiveFeedbackPanel
      ticket={{
        id: "id",
        feedbackAggregate: aggregate,
        viewerCanSubmitFeedback: true,
        viewerFeedback: submission,
      }}
    />,
  );
  fireEvent.change(screen.getByLabelText("ความคิดเห็นเพิ่มเติม (ถ้ามี)"), {
    target: { value: "   \n\t  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "บันทึกคะแนนประเมิน" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
});
