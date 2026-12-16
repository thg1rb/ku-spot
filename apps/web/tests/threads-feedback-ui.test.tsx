// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LivePrivateThread } from "@/features/tickets/components/PrivateThread";
import { LiveRequestInfo } from "@/features/tickets/components/TicketStatusActions";
import { LiveFeedbackPanel } from "@/features/tickets/components/TicketFeedbackPanel";
import { roleLabels } from "@/features/auth/roleLabels";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import { feedbackSummary } from "@/lib/domain/analytics";
import type { TicketFeedback } from "@/lib/api/feedback";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const me = { id: "me", username: "reporter", roles: ["REPORTER"], isActive: true };
const message = {
  id: "msg",
  messageType: "USER_MESSAGE",
  images: [],
  ticketId: "id",
  authorId: "other",
  authorRole: "DEPARTMENT_STAFF",
  authorUsername: "maintenance",
  authorDepartmentId: null,
  authorDepartmentName: null,
  body: "Private question",
  createdAt: "2026-11-30T10:00:00Z",
};

it("appends the saved private reply and hides a denied thread", async () => {
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (path === "/api/v1/me") return Response.json(me);
    if (path.endsWith("/messages")) {
      expect(options.body).toBe('{"body":"Private reply","imageIds":[]}');
      return Response.json(
        { ...message, id: "reply", authorId: "me", authorRole: "REPORTER", body: "Private reply" },
        { status: 201 },
      );
    }
    if (path.includes("/other/")) return new Response(null, { status: 403 });
    return Response.json({
      ticketStatus: "WAITING_INFORMATION",
      canView: true,
      canPost: true,
      messages: [message],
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
  const ownMetadata = (await screen.findByText("คุณ", { exact: true })).parentElement!;
  expect([...ownMetadata.classList]).toEqual(
    expect.arrayContaining(["items-baseline", "text-xs", "leading-relaxed"]),
  );
  expect(ownMetadata.querySelector("time")?.className).toBe("");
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
        expect(options.body).toBeUndefined();
        return Response.json({ ticketStatus: "WAITING_INFORMATION", message }, { status: 201 });
      }
      return Response.json({
        ticketStatus: "IN_PROGRESS",
        canView: true,
        canPost: false,
        messages: [
          {
            ...message,
            id: "open",
            authorDepartmentName: "Facilities",
            messageType: "SESSION_OPENED",
            body: "",
          },
          {
            ...message,
            id: "department-open",
            messageType: "SESSION_OPENED",
            body: "",
            authorRole: "DEPARTMENT_STAFF",
          },
          {
            ...message,
            id: "reporter-marker",
            messageType: "SESSION_OPENED",
            body: "",
            authorRole: "REPORTER",
          },
          {
            ...message,
            images: [
              {
                id: "attached",
                fileName: "evidence.png",
                mimeType: "image/png",
                sizeBytes: 100,
                sortOrder: 0,
                previewUrl: "/api/v1/media/thread-images/attached",
              },
            ],
          },
          {
            ...message,
            id: "close",
            messageType: "SESSION_CLOSED",
            body: "",
            authorRole: "DEPARTMENT_STAFF",
            authorDepartmentName: "Maintenance",
          },
        ],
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
  expect(screen.getByText(/แชทส่วนตัวระหว่างผู้แจ้งและหน่วยงานที่รับผิดชอบ/)).toBeTruthy();
  expect(screen.queryByText(/และผู้ตรวจสอบ/)).toBeNull();
  expect(screen.getByText(/จะลบบทสนทนาและรูปภาพทั้งหมดอย่างถาวร/)).toBeTruthy();
  for (const label of [`Facilities เปิดการสนทนา`, "Maintenance ปิดการสนทนา"]) {
    const description = screen.getByText(label);
    const divider = description.parentElement!;
    expect([...divider.classList]).toEqual(
      expect.arrayContaining(["items-baseline", "text-xs", "leading-relaxed"]),
    );
    expect(description.className).toBe("");
    expect(divider.querySelector("time")?.className).toBe("");
  }
  expect(screen.getByText(`${roleLabels.DEPARTMENT_STAFF} เปิดการสนทนา`)).toBeTruthy();
  expect(screen.getByText(`${roleLabels.REPORTER} เปิดการสนทนา`)).toBeTruthy();
  const readerMessage = screen.getByText("Private question").closest("li")!;
  const readerMetadata = within(readerMessage).getAllByText(roleLabels.DEPARTMENT_STAFF)[0]
    .parentElement!;
  expect([...readerMetadata.classList]).toEqual(
    expect.arrayContaining(["items-baseline", "text-xs", "leading-normal"]),
  );
  const thumbnail = screen.getByRole("button", { name: "ดูรูปภาพที่ 1" });
  expect(within(thumbnail).getByRole("img").getAttribute("src")).toBe(
    "/api/v1/media/thread-images/attached",
  );
  fireEvent.click(thumbnail);
  const lightbox = screen.getByRole("dialog", { name: "รูปภาพที่ 1" });
  expect(within(lightbox).getByRole("img").getAttribute("src")).toBe(
    "/api/v1/media/thread-images/attached",
  );
  fireEvent.keyDown(lightbox, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "ขอข้อมูลเพิ่มเติม" }));
  const dialog = screen.getByRole("alertdialog");
  expect(within(dialog).queryByRole("textbox")).toBeNull();
  expect(within(dialog).getByText(/ส่งอีเมลถึงผู้แจ้ง/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "เปิดช่องทางสนทนา" }));
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
});

it.each([1, 2, 3, 4, 5])(
  "aligns %i attachments by author and keeps the lightbox in image order",
  async (count) => {
    const images = Array.from({ length: count }, (_, index) => ({
      id: `attached-${index}`,
      fileName: `evidence-${index}.png`,
      mimeType: "image/png",
      sizeBytes: 100,
      sortOrder: index,
      previewUrl: `/api/v1/media/thread-images/attached-${index}`,
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string) => {
        if (path === "/api/v1/me") return Response.json(me);
        return Response.json({
          ticketStatus: "WAITING_INFORMATION",
          canView: true,
          canPost: true,
          messages: [
            { ...message, images },
            {
              ...message,
              id: "reply",
              authorId: "me",
              authorRole: "REPORTER",
              body: "Private reply",
              images,
            },
          ],
        });
      }),
    );
    render(
      <LiveSessionProvider>
        <LivePrivateThread ticketId="id" status="WAITING_INFORMATION" />
      </LiveSessionProvider>,
    );

    const ownMessage = (await screen.findByText("Private reply")).closest("li")!;
    const readerMessage = screen.getByText("Private question").closest("li")!;
    const ownThumbnails = within(ownMessage).getAllByRole("button", { name: /ดูรูปภาพที่/ });
    const readerThumbnails = within(readerMessage).getAllByRole("button", { name: /ดูรูปภาพที่/ });
    const ownGallery = ownThumbnails[0].parentElement!.parentElement!;
    const readerGallery = readerThumbnails[0].parentElement!.parentElement!;
    expect([...ownGallery.classList]).toEqual(
      expect.arrayContaining(["flex", "flex-wrap", "justify-end", "gap-3"]),
    );
    expect(ownGallery.closest("[dir=rtl]")).toBeNull();
    expect(readerGallery.className).toBe("grid grid-cols-2 gap-3 sm:grid-cols-3");
    for (const thumbnails of [ownThumbnails, readerThumbnails]) {
      expect(
        thumbnails.map((thumbnail) => within(thumbnail).getByRole("img").getAttribute("alt")),
      ).toEqual(images.map(({ fileName }) => fileName));
      for (const thumbnail of thumbnails)
        expect(thumbnail.classList.contains("aspect-[4/3]")).toBe(true);
    }
    expect([...ownThumbnails[0].parentElement!.classList]).toEqual(
      expect.arrayContaining(["w-[calc((100%-0.75rem)/2)]", "sm:w-[calc((100%-1.5rem)/3)]"]),
    );

    fireEvent.click(ownThumbnails[count - 1]);
    const lightbox = screen.getByRole("dialog", { name: `รูปภาพที่ ${count}` });
    expect(within(lightbox).getByRole("img").getAttribute("src")).toBe(
      images[count - 1].previewUrl,
    );
    fireEvent.keyDown(lightbox, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(ownThumbnails[count - 1]);
  },
);

function stubResizeObserver() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

const ticket = {
  id: "id",
  ticketNumber: "TKT-2026-00420",
  feedbackAggregate: feedbackSummary([]),
  viewerCanSubmitFeedback: true,
  viewerFeedback: null,
};
const submitted: TicketFeedback = {
  id: "feedback",
  ticketId: ticket.id,
  ratings: {
    speed: "DISSATISFIED",
    quality: "SATISFIED",
    communication: "SATISFIED",
    overall: "SATISFIED",
  },
  reasons: { speed: ["OTHER"], quality: [], communication: [] },
  comment: "Private note",
  createdAt: message.createdAt,
  updatedAt: message.createdAt,
};
const aggregate = feedbackSummary([{ ...submitted, reporterId: "owner" }]);

function fillFeedback() {
  for (const [index, group] of screen.getAllByRole("radiogroup").entries()) {
    fireEvent.click(within(group).getByRole("radio", { name: index === 0 ? "ไม่พอใจ" : "พอใจ" }));
  }
  fireEvent.click(screen.getByRole("button", { name: "อื่นๆ" }));
  fireEvent.change(screen.getByLabelText("ความคิดเห็นเพิ่มเติม (ถ้ามี)"), { target: { value: " \n\t " } });
}

function openConfirmation() {
  fireEvent.click(screen.getByRole("button", { name: "บันทึกผลการประเมิน" }));
  return screen.getByRole("alertdialog", { name: "ยืนยันการส่งผลการประเมิน" });
}

it("confirms before posting once and immediately shows the read-only receipt", async () => {
  stubResizeObserver();
  const fetch = vi.fn(async (_path: string, options: RequestInit) => {
    expect(options.method).toBe("POST");
    expect(JSON.parse(String(options.body))).toEqual({
      ratings: submitted.ratings,
      reasons: submitted.reasons,
      comment: null,
    });
    return Response.json(
      { submission: { ...submitted, comment: null }, aggregate },
      { status: 201 },
    );
  });
  vi.stubGlobal("fetch", fetch);
  const { rerender } = render(<LiveFeedbackPanel canWriteReport ticket={ticket} />);
  expect(screen.getByText("กรุณาประเมินให้ครบทั้ง 4 ด้าน")).toBeTruthy();
  const trigger = screen.getByRole<HTMLButtonElement>("button", { name: "บันทึกผลการประเมิน" });
  expect(trigger.type).toBe("button");
  fireEvent.click(trigger);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  fillFeedback();
  const confirmation = openConfirmation();
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(within(confirmation).getByRole("button", { name: "กลับไปตรวจสอบ" }));
  expect(screen.getByRole("button", { name: "อื่นๆ" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(within(openConfirmation()).getByRole("button", { name: "ยืนยันส่งผลการประเมิน" }));
  expect(await screen.findByText("ผลการประเมินของคุณ")).toBeTruthy();
  expect(screen.getByText("ส่งแล้ว · แก้ไขไม่ได้")).toBeTruthy();
  expect(fetch).toHaveBeenCalledOnce();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "บันทึกผลการประเมิน" })).toBeNull();
  rerender(<LiveFeedbackPanel canWriteReport ticket={{ ...ticket, id: "different" }} />);
  expect(screen.getByText("ยังไม่มีการประเมิน")).toBeTruthy();
  expect(screen.queryByText("ผลการประเมินของคุณ")).toBeNull();
  expect(screen.getByText("ประเมินแล้ว 0/4 ด้าน")).toBeTruthy();
});

it("prevents native form submission and opens confirmation only for valid feedback", () => {
  stubResizeObserver();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  render(<LiveFeedbackPanel canWriteReport ticket={ticket} />);
  const trigger = screen.getByRole<HTMLButtonElement>("button", { name: "บันทึกผลการประเมิน" });
  const form = trigger.form!;

  expect(fireEvent.submit(form)).toBe(false);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();

  fillFeedback();
  expect(fireEvent.submit(form)).toBe(false);
  expect(screen.getByRole("alertdialog", { name: "ยืนยันการส่งผลการประเมิน" })).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

it("shows the owner's read-only receipt and only the summary to guests", () => {
  const { rerender } = render(
    <LiveFeedbackPanel
      canWriteReport
      ticket={{
        ...ticket,
        feedbackAggregate: aggregate,
        viewerCanSubmitFeedback: false,
        viewerFeedback: submitted,
      }}
    />,
  );
  expect(screen.getByText("100% พอใจ")).toBeTruthy();
  expect(screen.getByText("ผลการประเมินของคุณ")).toBeTruthy();
  expect(screen.getByText("Private note")).toBeTruthy();
  expect(screen.getByText("อื่นๆ")).toBeTruthy();
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  rerender(
    <LiveFeedbackPanel
      canWriteReport
      ticket={{ ...ticket, feedbackAggregate: aggregate, viewerCanSubmitFeedback: false }}
    />,
  );
  expect(screen.getByText("100% พอใจ")).toBeTruthy();
  expect(screen.queryByText("Private note")).toBeNull();
  expect(screen.queryByText("อื่นๆ")).toBeNull();
  expect(screen.queryByText("ผลการประเมินของคุณ")).toBeNull();
});

it("recovers the existing receipt after a duplicate while blocking further writes", async () => {
  stubResizeObserver();
  let reads = 0;
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (options.method === "POST") {
      return Response.json({ error: { code: "FEEDBACK_ALREADY_SUBMITTED" } }, { status: 409 });
    }
    expect(path).toBe("/api/v1/campus/tickets/" + ticket.ticketNumber);
    expect(options.cache).toBe("no-store");
    reads++;
    if (reads === 1) return new Response(null, { status: 503 });
    return Response.json({
      ...ticket,
      feedbackAggregate: aggregate,
      viewerCanSubmitFeedback: false,
      viewerFeedback: submitted,
    });
  });
  vi.stubGlobal("fetch", fetch);
  render(<LiveFeedbackPanel canWriteReport ticket={ticket} />);
  fillFeedback();
  fireEvent.click(within(openConfirmation()).getByRole("button", { name: "ยืนยันส่งผลการประเมิน" }));
  expect(await screen.findByText("คุณได้ส่งผลการประเมินสำหรับเรื่องนี้ไปแล้ว ไม่สามารถแก้ไขได้")).toBeTruthy();
  expect(screen.queryByRole("radio")).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "โหลดผลการประเมินอีกครั้ง" }));
  expect(await screen.findByText("Private note")).toBeTruthy();
  expect(fetch.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
});

it("requires operational reasons, clears hidden chips and nudges overall-only comments", () => {
  stubResizeObserver();
  render(
    <LiveFeedbackPanel
      canWriteReport
      ticket={{
        id: "new",
        ticketNumber: ticket.ticketNumber,
        feedbackAggregate: feedbackSummary([]),
        viewerCanSubmitFeedback: true,
        viewerFeedback: null,
      }}
    />,
  );
  const [speed, quality, communication, overall] = screen
    .getAllByRole("radiogroup")
    .map((group) => within(group));
  const choose = (group: typeof speed, label: string) =>
    fireEvent.click(group.getByRole("radio", { name: label }));
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "บันทึกผลการประเมิน" });
  choose(speed, "ไม่พอใจ");
  choose(quality, "พอใจ");
  choose(communication, "พอใจ");
  choose(overall, "ไม่พอใจ");
  expect(submit.disabled).toBe(true);
  expect(screen.getByText("เลือกอย่างน้อย 1 สาเหตุ")).toBeTruthy();
  expect(screen.getByText("กรุณาเลือกอย่างน้อย 1 สาเหตุในแต่ละด้านที่ไม่พอใจ")).toBeTruthy();
  expect(screen.getByRole("link", { name: "แจ้งปัญหาใหม่" })).toBeTruthy();
  const reasonGroup = screen.getByRole("group", { name: /^สาเหตุ / });
  for (const chip of within(reasonGroup).getAllByRole("button")) {
    expect([...chip.classList]).toEqual(
      expect.arrayContaining(["min-h-11", "min-w-11", "sm:min-h-9", "sm:min-w-0"]),
    );
  }
  const other = screen.getByRole("button", { name: "อื่นๆ" });
  fireEvent.click(other);
  expect(other.getAttribute("aria-pressed")).toBe("true");
  expect(submit.disabled).toBe(false);
  expect(screen.getByText(/หากสะดวก/)).toBeTruthy();
  choose(speed, "พอใจ");
  expect(screen.queryByRole("button", { name: "อื่นๆ" })).toBeNull();
  expect(screen.getByText(/หากสะดวก/)).toBeTruthy();
  expect(submit.disabled).toBe(false);
  choose(speed, "ไม่พอใจ");
  expect(screen.getByRole("button", { name: "อื่นๆ" }).getAttribute("aria-pressed")).toBe("false");
  expect(submit.disabled).toBe(true);
});

it("keeps the reader's scroll position and offers a keyboard-accessible jump to new messages", async () => {
  const stream = document.createElement("div");
  const close = vi.fn();
  vi.stubGlobal(
    "EventSource",
    class {
      constructor() {
        Object.assign(stream, { close });
        return stream;
      }
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) =>
      path === "/api/v1/me"
        ? Response.json(me)
        : Response.json({
            ticketStatus: "WAITING_INFORMATION",
            canView: true,
            canPost: true,
            messages: [message],
          }),
    ),
  );
  render(
    <LiveSessionProvider>
      <LivePrivateThread ticketId="id" status="WAITING_INFORMATION" />
    </LiveSessionProvider>,
  );
  const log = await screen.findByRole("log");
  const scrollTo = vi.fn();
  Object.defineProperties(log, {
    scrollHeight: { value: 700 },
    clientHeight: { value: 100 },
    scrollTo: { value: scrollTo },
  });
  log.scrollTop = 150;
  fireEvent.scroll(log);
  fireEvent(
    stream,
    new MessageEvent("message.created", {
      data: JSON.stringify({ ...message, id: "second", body: "Another private message" }),
    }),
  );
  const button = await screen.findByRole("button", { name: "มีข้อความใหม่ ↓" });
  expect(log.scrollTop).toBe(150);
  expect(scrollTo).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 700 }));
  expect(document.activeElement).toBe(log);
  expect(screen.queryByRole("button", { name: "มีข้อความใหม่ ↓" })).toBeNull();
});
