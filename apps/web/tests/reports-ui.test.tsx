// @vitest-environment jsdom

import { bangkhen, sriracha } from "./campus-fixtures";
import { selectOption } from "./select-option";

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LiveSessionProvider } from "@/features/auth/LiveSession";
import CreateReportScreen from "@/features/reports/screens/CreateReportScreen";
import EditPendingReportScreen from "@/features/reports/screens/EditPendingReportScreen";
import MyReportsScreen from "@/features/reports/screens/MyReportsScreen";
import type { ReportDetail, ReportImageAttachment } from "@/lib/api/reports";
import type { CampusLocation, ReportLocation } from "@/types/domain";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  success: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
}));
vi.mock("sonner", () => ({ toast: { success: mocks.success } }));
vi.mock("@/features/map", () => ({
  CampusMapPicker: ({
    locations,
    onChange,
  }: {
    locations: CampusLocation[];
    onChange: (location: ReportLocation) => void;
  }) =>
    locations.map(({ id, name, lat, lng }) => (
      <button
        key={id}
        type="button"
        onClick={() => onChange({ locationId: id, locationName: name, lat, lng })}
      >
        {name}
      </button>
    )),
}));

const number = "RPT-2026-00001";
const reportURL = "/api/v1/reports/report-id";
const timestamp = "2026-11-28T00:00:00Z";
const location = {
  locationId: "location-id",
  locationName: "Campus Gate",
  detailNote: "หน้าลิฟต์",
  lat: 13.85,
  lng: 100.56,
};
const image: ReportImageAttachment = {
  id: "image-id",
  fileName: "photo.png",
  mimeType: "image/png",
  sizeBytes: 12,
  sortOrder: 0,
  previewUrl: "/api/v1/media/report-images/image-id",
};
const pending: ReportDetail = {
  id: "report-id",
  reportNumber: number,
  reporterId: "reporter",
  status: "PENDING_REVIEW",
  version: 1,
  title: "Broken walkway",
  description: "Broken walkway near gate",
  location,
  images: [image],
  aiGeneratedTitle: null,
  requestedTargetTicketId: null,
  ticketId: null,
  ticketNumber: null,
  rejectionReason: null,
  reviewedBy: null,
  reviewedAt: null,
  createdAt: timestamp,
  submittedAt: timestamp,
  updatedAt: timestamp,
  cancelledAt: null,
  latestAiRun: null,
};

function open(element: ReactNode) {
  return render(<LiveSessionProvider>{element}</LiveSessionProvider>);
}

function installFetch(
  handle: (path: string, options: RequestInit) => Response | Promise<Response>,
  roles = ["REPORTER"],
  campuses = [] as (typeof bangkhen)[],
) {
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (path === "/api/v1/me")
      return Response.json({
        id: "reporter",
        username: "reporter",
        roles,
        isActive: true,
      });
    if (path === "/api/v1/campus/master-data")
      return Response.json({
        campuses,
        categories: [],
        departments: [],
        locations: [
          {
            id: location.locationId,
            name: location.locationName,
            lat: location.lat,
            lng: location.lng,
            isActive: true,
          },
        ],
      });
    return handle(path, options);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function list(items: ReportDetail[], page = 1, total = items.length) {
  return Response.json({
    items,
    pagination: { page, pageSize: 25, totalItems: total, totalPages: Math.ceil(total / 25) },
    counts: { total: 42, draft: 1, pendingReview: 1, confirmed: 30, rejected: 5, cancelled: 5 },
  });
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("stages an original image in development and saves its returned ID on a new draft", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const stage = Promise.withResolvers<Response>();
  const fetch = installFetch((path, options) => {
    if (path === "/api/v1/media/report-images") {
      expect(options.body).toBeInstanceOf(FormData);
      expect((options.body as FormData).get("file")).toMatchObject({
        name: "original.png",
        size: 8,
      });
      return stage.promise;
    }
    expect(path).toBe("/api/v1/reports/drafts");
    expect(JSON.parse(options.body as string)).toMatchObject({
      imageIds: ["image-id"],
      locationId: "location-id",
      locationDetailNote: null,
      title: "Draft title",
      description: "Draft notes",
    });
    return Response.json({ ...pending, status: "DRAFT", reportNumber: null }, { status: 201 });
  });
  open(<CreateReportScreen />);
  fireEvent.click(await screen.findByRole("button", { name: "Campus Gate" }));
  expect(screen.queryByText("เพิ่มรูปตัวอย่างจำลอง")).toBeNull();
  fireEvent.change(screen.getByLabelText("หัวข้อรายงาน"), { target: { value: "Draft title" } });
  fireEvent.change(screen.getByLabelText("รายละเอียดปัญหา"), { target: { value: "Draft notes" } });
  fireEvent.change(screen.getByLabelText("รูปภาพประกอบ"), {
    target: { files: [new File(["original"], "original.png", { type: "image/png" })] },
  });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "บันทึกฉบับร่าง" }).disabled).toBe(true);
  stage.resolve(
    Response.json({ ...image, imageId: image.id, expiresAt: timestamp }, { status: 201 }),
  );
  await screen.findByText("แนบแล้ว 1 / 5 ภาพ");
  expect(screen.getByAltText(image.fileName).getAttribute("src")).toBe(image.previewUrl);
  fireEvent.click(screen.getByRole("button", { name: "บันทึกฉบับร่าง" }));
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/my-reports"));
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/reports/drafts",
    expect.objectContaining({ method: "POST" }),
  );
});

it("loads, updates, and submits a saved live draft with server attachment IDs", async () => {
  const draft = { ...pending, status: "DRAFT", reportNumber: null };
  const fetch = installFetch((path, options) => {
    if (path === reportURL) return Response.json(draft);
    expect([reportURL + "/draft", reportURL + "/submit"]).toContain(path);
    expect(JSON.parse(options.body as string)).toMatchObject({
      imageIds: ["image-id"],
      title: "Broken walkway",
      locationName: "Campus Gate",
      locationDetailNote: "หน้าลิฟต์",
    });
    return Response.json(path.endsWith("/draft") ? draft : pending);
  });
  const first = open(<CreateReportScreen draftId="report-id" />);
  await screen.findByRole("button", { name: "Campus Gate" });
  expect(screen.getByDisplayValue("Broken walkway")).toBeTruthy();
  expect(screen.getByDisplayValue("Broken walkway near gate")).toBeTruthy();
  expect(screen.getByText("หมายเหตุสถานที่เดิมที่บันทึกไว้: หน้าลิฟต์")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "บันทึกฉบับร่าง" }));
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledTimes(1));
  first.unmount();
  open(<CreateReportScreen draftId="report-id" />);
  fireEvent.click(await screen.findByRole("button", { name: "Campus Gate" }));
  fireEvent.click(screen.getByRole("button", { name: "ส่งรายงาน" }));
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledTimes(2));
  expect(fetch).toHaveBeenCalledWith(
    reportURL + "/draft",
    expect.objectContaining({ method: "PATCH" }),
  );
  expect(fetch).toHaveBeenCalledWith(
    reportURL + "/submit",
    expect.objectContaining({ method: "POST" }),
  );
});

it("renders the pending report edit loading skeleton and cohesive header", async () => {
  const pendingLookup = Promise.withResolvers<Response>();
  installFetch((path) => {
    if (path === "/api/v1/my-reports?reportNumber=" + number) return pendingLookup.promise;
    return Response.json(pending);
  });
  open(<EditPendingReportScreen reportNumber={number} />);
  expect(await screen.findByText("กำลังโหลดข้อมูลรายงาน…")).toBeTruthy();
  pendingLookup.resolve(list([pending]));
  expect(await screen.findByRole("heading", { name: "แก้ไขรายงานที่รอตรวจสอบ" })).toBeTruthy();
  expect(screen.getByText(number + " · เวอร์ชัน 1")).toBeTruthy();
  expect(screen.getByRole("link", { name: "กลับรายงานของฉัน" }).getAttribute("href")).toBe(
    "/my-reports",
  );
});

it("renders the create report loading skeleton for target ticket and flat header", async () => {
  const pendingTicket = Promise.withResolvers<Response>();
  installFetch((path) => {
    if (path.startsWith("/api/v1/campus/tickets/")) return pendingTicket.promise;
    return Response.json(pending);
  });
  open(<CreateReportScreen targetId="TKT-2026-00001" />);
  expect(await screen.findByText("กำลังโหลดแบบฟอร์มแจ้งปัญหา…")).toBeTruthy();
  pendingTicket.resolve(
    Response.json({
      id: "ticket-1",
      ticketNumber: "TKT-2026-00001",
      title: "Broken walkway",
      summary: "Broken walkway",
      status: "IN_PROGRESS",
      severity: "HIGH",
      categoryId: "cat",
      categoryName: "Infrastructure",
      location,
      departments: [],
      reportCount: 1,
      affectedCount: 0,
      thumbnailUrl: null,
      confirmedAt: timestamp,
      resolvedAt: null,
      resolutionSummary: null,
      category: { id: "cat", name: "Infrastructure" },
      reports: [],
      viewerHasMarkedAffected: false,
      viewerCanManageAsReviewer: false,
      viewerCanOperateAsDepartment: false,
      feedbackAggregate: null,
      viewerCanSubmitFeedback: false,
      viewerFeedback: null,
      publicActivities: [],
    }),
  );
  expect(await screen.findByRole("heading", { name: "แจ้งปัญหาใหม่" })).toBeTruthy();
  expect(
    screen.getByText("ทีมผู้ตรวจสอบส่วนกลางจะตรวจสอบรายงานและส่งเรื่องให้หน่วยงานที่รับผิดชอบ"),
  ).toBeTruthy();
});

it.each([undefined, "TKT-2026-00001"])(
  "submits a new report without a location note (target %s)",
  async (targetId) => {
    installFetch((path, options) => {
      if (path.startsWith("/api/v1/campus/tickets/")) {
        return Response.json({ id: "ticket-id", status: "IN_PROGRESS", location });
      }
      if (path === "/api/v1/media/report-images") {
        return Response.json(
          { ...image, imageId: image.id, expiresAt: timestamp },
          { status: 201 },
        );
      }
      expect(path).toBe("/api/v1/reports");
      const body = JSON.parse(options.body as string);
      expect(body.requestedTargetTicketId).toBe(targetId ? "ticket-id" : undefined);
      expect(body).toMatchObject({
        locationName: "Campus Gate",
        locationDetailNote: null,
        imageIds: [image.id],
      });
      return Response.json(pending, { status: 201 });
    });
    open(<CreateReportScreen targetId={targetId} />);
    const picker = await screen.findByRole("button", { name: "Campus Gate" });
    if (!targetId) fireEvent.click(picker);
    expect(screen.queryByText(/หมายเหตุสถานที่เดิมที่บันทึกไว้/)).toBeNull();
    fireEvent.change(screen.getByLabelText("หัวข้อรายงาน"), { target: { value: "Ticket report" } });
    fireEvent.change(screen.getByLabelText("รายละเอียดปัญหา"), {
      target: { value: "Ticket details" },
    });
    fireEvent.change(screen.getByLabelText("รูปภาพประกอบ"), {
      target: { files: [new File(["original"], "original.png", { type: "image/png" })] },
    });
    await screen.findByText("แนบแล้ว 1 / 5 ภาพ");
    fireEvent.click(screen.getByRole("button", { name: "ส่งรายงาน" }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/my-reports"));
  },
);

it("looks up a pending edit by report number, reports transition errors, and saves an incremented version", async () => {
  let attempts = 0;
  installFetch((path, options) => {
    if (path === "/api/v1/my-reports?reportNumber=" + number) return list([pending]);
    if (path === "/api/v1/media/report-images") {
      return Response.json(
        { ...image, imageId: "new-image-id", expiresAt: timestamp },
        { status: 201 },
      );
    }
    expect(path).toBe(reportURL);
    if (options.method !== "PATCH") return Response.json(pending);
    expect(JSON.parse(options.body as string)).toMatchObject({
      title: "Updated title",
      description: "Updated",
      locationDetailNote: "หน้าลิฟต์",
      imageIds: [image.id, "new-image-id"],
    });
    if (++attempts === 1)
      return Response.json({ error: { code: "TRANSITION_FORBIDDEN" } }, { status: 409 });
    return Response.json({
      ...pending,
      title: "Updated title",
      description: "Updated",
      version: 2,
    });
  });
  open(<EditPendingReportScreen reportNumber={number} />);
  await screen.findByText(number + " · เวอร์ชัน 1");
  await screen.findByRole("button", { name: "Campus Gate" });
  expect(screen.getByText("หมายเหตุสถานที่เดิมที่บันทึกไว้: หน้าลิฟต์")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("หัวข้อรายงาน"), { target: { value: "Updated title" } });
  fireEvent.change(screen.getByLabelText("รายละเอียดปัญหา"), { target: { value: "Updated" } });
  fireEvent.change(screen.getByLabelText("รูปภาพประกอบ"), {
    target: { files: [new File(["another photo"], "another.png", { type: "image/png" })] },
  });
  await screen.findByText("แนบแล้ว 2 / 5 ภาพ");
  fireEvent.click(screen.getByRole("button", { name: "บันทึกการแก้ไข" }));
  expect(await screen.findByText(/สถานะรายงานเปลี่ยนแล้ว/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "บันทึกการแก้ไข" }));
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/my-reports"));
});

it("includes the saved location note when rephrasing a pending report", async () => {
  installFetch((path, options) => {
    if (path === "/api/v1/my-reports?reportNumber=" + number) return list([pending]);
    if (path === reportURL) return Response.json(pending);
    expect(path).toBe("/api/v1/reports/rephrase");
    expect(JSON.parse(options.body as string)).toMatchObject({
      locationName: "Campus Gate",
      locationDetailNote: "หน้าลิฟต์",
    });
    return Response.json({ title: "Damaged walkway", description: "Walkway damage near the gate" });
  });
  open(<EditPendingReportScreen reportNumber={number} />);
  fireEvent.click(await screen.findByRole("button", { name: /ให้ AI ช่วยเรียบเรียง/ }));
  expect(await screen.findByDisplayValue("Damaged walkway")).toBeTruthy();
});

it("uses server counts, debounced search and pagination, then refreshes after cancellation", async () => {
  let cancelled = false;
  const fetch = installFetch((path, options) => {
    if (path === reportURL + "/cancel") {
      expect(options.method).toBe("POST");
      expect(options.body).toBe("{}");
      cancelled = true;
      return Response.json({ ...pending, status: "CANCELLED" });
    }
    const query = new URL(path, "http://localhost").searchParams;
    const page = Number(query.get("page"));
    if (cancelled && query.get("status") === "PENDING_REVIEW") return list([], page);
    return list(
      [
        {
          ...pending,
          version: 2,
          status: cancelled ? "CANCELLED" : "PENDING_REVIEW",
          cancelledAt: cancelled ? timestamp : null,
        },
      ],
      page,
      26,
    );
  });
  open(<MyReportsScreen />);
  await screen.findByText("Broken walkway");
  expect(screen.getByText("42")).toBeTruthy();
  expect(screen.getByText(/เวอร์ชัน 2/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "หน้าถัดไป" }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith("/api/v1/my-reports?page=2&pageSize=25", expect.anything()),
  );
  fireEvent.change(screen.getByRole("searchbox", { name: "ค้นหารายงาน" }), {
    target: { value: "gate" },
  });
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/my-reports?page=1&pageSize=25&q=gate",
      expect.anything(),
    ),
  );
  const status = screen.getByRole("combobox", { name: "สถานะรายงาน" });
  fireEvent.keyDown(status, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "รอการตรวจสอบ" }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/my-reports?page=1&pageSize=25&q=gate&status=PENDING_REVIEW",
      expect.anything(),
    ),
  );
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "ยกเลิกรายงาน" }).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "ยกเลิกรายงาน" }));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "ยืนยันยกเลิกรายงาน" }));
  await screen.findByText("ไม่พบรายงานที่ตรงกับตัวกรอง");
  fireEvent.click(screen.getByRole("button", { name: "ล้างตัวกรอง" }));
  await screen.findByText(/ยกเลิกเมื่อ/);
  expect(screen.queryByRole("button", { name: "ยกเลิกรายงาน" })).toBeNull();
});

it("keeps the form usable when staging rejects an image", async () => {
  installFetch((path) => {
    expect(path).toBe("/api/v1/media/report-images");
    return Response.json({ error: { code: "INVALID_MEDIA_FORMAT" } }, { status: 400 });
  });
  open(<CreateReportScreen />);
  await screen.findByRole("button", { name: "Campus Gate" });
  fireEvent.change(screen.getByLabelText("รูปภาพประกอบ"), {
    target: { files: [new File(["invalid"], "broken.png", { type: "image/png" })] },
  });
  expect(await screen.findByText(/ไฟล์ภาพใช้ไม่ได้/)).toBeTruthy();
  expect(screen.getByText("แนบแล้ว 0 / 5 ภาพ")).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "บันทึกฉบับร่าง" }).disabled).toBe(
    false,
  );
});

it("requires a report title before submitting in live mode", async () => {
  const fetch = installFetch(() => {
    throw new Error("should not submit without title");
  });
  open(<CreateReportScreen />);
  fireEvent.click(await screen.findByRole("button", { name: "Campus Gate" }));
  fireEvent.change(screen.getByLabelText("รายละเอียดปัญหา"), {
    target: { value: "Description without title" },
  });
  fireEvent.click(screen.getByRole("button", { name: "ส่งรายงาน" }));
  expect(await screen.findByText("กรุณากรอกหัวข้อรายงาน")).toBeTruthy();
  expect(fetch).not.toHaveBeenCalledWith("/api/v1/reports", expect.anything());
});

it("shows loading state during AI rephrase, re-sends original raw text on retry, confirms AI processing, and allows undo", async () => {
  const first = Promise.withResolvers<Response>();
  const second = Promise.withResolvers<Response>();
  let calls = 0;
  installFetch((path, options) => {
    expect(path).toBe("/api/v1/reports/rephrase");
    expect(options.method).toBe("POST");
    expect(JSON.parse(options.body as string)).toMatchObject({
      title: "ไฟดับ",
      description: "ทางเดินมืดมาก",
      locationName: "Campus Gate",
      locationDetailNote: null,
      lat: 13.85,
      lng: 100.56,
    });
    return ++calls === 1 ? first.promise : second.promise;
  });
  open(<CreateReportScreen />);
  fireEvent.click(await screen.findByRole("button", { name: "Campus Gate" }));
  const rephraseButton = screen.getByRole<HTMLButtonElement>("button", {
    name: /ให้ AI ช่วยเรียบเรียง/,
  });
  expect(rephraseButton.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("หัวข้อรายงาน"), { target: { value: "ไฟดับ" } });
  fireEvent.change(screen.getByLabelText("รายละเอียดปัญหา"), { target: { value: "ทางเดินมืดมาก" } });
  expect(rephraseButton.disabled).toBe(false);

  fireEvent.click(rephraseButton);
  expect(await screen.findByText("AI กำลังเรียบเรียงข้อความ…")).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>("หัวข้อรายงาน").disabled).toBe(true);
  expect(screen.getByLabelText<HTMLTextAreaElement>("รายละเอียดปัญหา").disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "ส่งรายงาน" }).disabled).toBe(true);

  first.resolve(
    Response.json({
      title: "ไฟส่องสว่างทางเดินบริเวณ Campus Gate ดับ",
      description: "พบไฟส่องสว่างบริเวณทางเดิน Campus Gate ดับ ทำให้พื้นที่มืดและอาจเกิดอันตราย",
    }),
  );
  expect(
    await screen.findByText(/ข้อความหัวข้อและรายละเอียดถูกประมวลผลโดย AI กรุณาตรวจสอบความถูกต้องอีกครั้ง/),
  ).toBeTruthy();
  expect(screen.getByText("หัวข้อที่อัปเดต")).toBeTruthy();
  expect(screen.getByText("รายละเอียดที่อัปเดต")).toBeTruthy();
  expect(screen.getByRole("button", { name: /แก้ไขข้อความด้านบน/ })).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>("หัวข้อรายงาน").value).toBe(
    "ไฟส่องสว่างทางเดินบริเวณ Campus Gate ดับ",
  );
  expect(screen.getByLabelText<HTMLTextAreaElement>("รายละเอียดปัญหา").value).toBe(
    "พบไฟส่องสว่างบริเวณทางเดิน Campus Gate ดับ ทำให้พื้นที่มืดและอาจเกิดอันตราย",
  );

  // Clicking rephrase again without manual edits must still send the original raw title/description.
  fireEvent.click(screen.getByRole("button", { name: /ให้ AI ช่วยเรียบเรียง/ }));
  second.resolve(
    Response.json({
      title: "ไฟทางเดิน Campus Gate ดับ (เวอร์ชัน 2)",
      description: "ไฟทางเดินบริเวณ Campus Gate ดับหลายดวง ช่วงค่ำมืดมาก",
    }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText<HTMLInputElement>("หัวข้อรายงาน").value).toBe(
      "ไฟทางเดิน Campus Gate ดับ (เวอร์ชัน 2)",
    ),
  );
  expect(calls).toBe(2);

  fireEvent.click(screen.getByRole("button", { name: /ใช้ข้อความเดิม/ }));
  expect(screen.getByLabelText<HTMLInputElement>("หัวข้อรายงาน").value).toBe("ไฟดับ");
  expect(screen.getByLabelText<HTMLTextAreaElement>("รายละเอียดปัญหา").value).toBe("ทางเดินมืดมาก");
});

it("keeps original text intact when AI rephrase is unavailable", async () => {
  installFetch((path) => {
    expect(path).toBe("/api/v1/reports/rephrase");
    return Response.json({ error: { code: "SERVICE_UNAVAILABLE" } }, { status: 503 });
  });
  open(<CreateReportScreen />);
  await screen.findByRole("button", { name: "Campus Gate" });
  fireEvent.change(screen.getByLabelText("หัวข้อรายงาน"), { target: { value: "ท่อน้ำรั่ว" } });
  fireEvent.change(screen.getByLabelText("รายละเอียดปัญหา"), {
    target: { value: "น้ำซึมหน้าห้องน้ำชั้น 2" },
  });
  fireEvent.click(screen.getByRole("button", { name: /ให้ AI ช่วยเรียบเรียง/ }));
  expect(await screen.findByText(/ระบบ AI ไม่พร้อมใช้งานชั่วคราว/)).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>("หัวข้อรายงาน").value).toBe("ท่อน้ำรั่ว");
  expect(screen.getByLabelText<HTMLTextAreaElement>("รายละเอียดปัญหา").value).toBe(
    "น้ำซึมหน้าห้องน้ำชั้น 2",
  );
});

it("links confirmed live reports to their server-provided ticket number", async () => {
  const ticketNumber = "TKT-2026-00002";
  installFetch((path) => {
    expect(path).toMatch(/^\/api\/v1\/my-reports/);
    return list([{ ...pending, status: "CONFIRMED", ticketId: "ticket", ticketNumber }]);
  });
  open(<MyReportsScreen />);
  const link = await screen.findByRole("link", { name: `ดูเรื่อง ${ticketNumber}` });
  expect(link.getAttribute("href")).toBe(`/tickets/${ticketNumber}`);
});

it("renders the my-reports loading skeleton, flat header, and status counts", async () => {
  const pendingList = Promise.withResolvers<Response>();
  installFetch(() => pendingList.promise);
  open(<MyReportsScreen />);
  expect(await screen.findByText("กำลังโหลดรายงานของฉัน…")).toBeTruthy();
  pendingList.resolve(list([pending]));
  expect(await screen.findByRole("heading", { name: "รายงานของฉัน" })).toBeTruthy();
  expect(screen.getByText("มหาวิทยาลัยเกษตรศาสตร์")).toBeTruthy();
  expect(screen.getByRole("link", { name: /แจ้งปัญหา/ }).getAttribute("href")).toBe("/reports/new");
  expect(screen.getByText("รอตรวจสอบ")).toBeTruthy();
  expect(screen.getByText("42")).toBeTruthy();
  expect(screen.getByText("30")).toBeTruthy();
});

it("shows the rejection reason on the authenticated My Reports destination", async () => {
  installFetch((path) => {
    expect(path).toMatch(/^\/api\/v1\/my-reports/);
    return list([{ ...pending, status: "REJECTED", rejectionReason: "อยู่นอกขอบเขต" }]);
  });
  open(<MyReportsScreen />);
  expect(await screen.findByText("เหตุผลการปฏิเสธ · อยู่นอกขอบเขต")).toBeTruthy();
  expect(screen.queryByRole("link", { name: /ดูเรื่อง/ })).toBeNull();
});

it("requires Google sign-in before a development guest can create a report", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const fetch = vi.fn(async () =>
    Response.json({ error: { code: "UNAUTHENTICATED" } }, { status: 401 }),
  );
  vi.stubGlobal("fetch", fetch);
  open(<CreateReportScreen />);
  expect(await screen.findByText("กรุณาเข้าสู่ระบบเพื่อดำเนินการ")).toBeTruthy();
  expect(screen.queryByLabelText("หัวข้อรายงาน")).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

const duplicateLabel = "คัดลอกเป็นฉบับร่างใหม่";
const copyingLabel = "กำลังคัดลอก…";
const rejectedSource = { ...pending, id: "rejected-id", status: "REJECTED" } satisfies ReportDetail;
const cancelledSource = {
  ...pending,
  id: "cancelled-id",
  status: "CANCELLED",
  cancelledAt: timestamp,
} satisfies ReportDetail;
const copiedImage = {
  ...image,
  id: "cloned-image",
  previewUrl: "/api/v1/media/report-images/cloned-image",
};
const duplicatedDraft = {
  ...pending,
  id: "new-draft-id",
  status: "DRAFT",
  reportNumber: null,
  submittedAt: null,
  images: [copiedImage],
} satisfies ReportDetail;

it.each([true, false])(
  "shows duplicate only on eligible writable cards (canWrite=%s)",
  async (canWrite) => {
    installFetch(
      () =>
        list([
          rejectedSource,
          cancelledSource,
          pending,
          { ...duplicatedDraft, id: "existing-draft" },
          { ...pending, id: "confirmed-id", status: "CONFIRMED" },
        ]),
      [canWrite ? "REPORTER" : "REVIEWER"],
    );
    open(<MyReportsScreen />);
    await screen.findByRole("heading", { name: "รายงานของฉัน" });
    const cards = screen.getAllByRole("listitem");
    expect(cards).toHaveLength(5);
    cards.forEach((card, index) => {
      expect(Boolean(within(card).queryByRole("button", { name: duplicateLabel }))).toBe(
        canWrite && index < 2,
      );
    });
  },
);

it("submits one duplicate request, navigates, and allows removing the copied image", async () => {
  const copying = Promise.withResolvers<Response>();
  const path = "/api/v1/reports/rejected-id/duplicate-draft";
  const draftPath = "/api/v1/reports/new-draft-id";
  const fetch = installFetch((url, options) => {
    if (url === path) return copying.promise;
    if (url === draftPath) return Response.json(duplicatedDraft);
    if (url === draftPath + "/draft") {
      expect(JSON.parse(options.body as string)).toMatchObject({
        imageIds: [],
        locationId: location.locationId,
        locationDetailNote: location.detailNote,
        lat: location.lat,
        lng: location.lng,
      });
      return Response.json({ ...duplicatedDraft, images: [] });
    }
    return list([rejectedSource, cancelledSource, pending]);
  });
  const listView = open(<MyReportsScreen />);
  const [first, second] = await screen.findAllByRole("button", { name: duplicateLabel });
  fireEvent.click(first);
  fireEvent.click(first);
  fireEvent.click(second);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: copyingLabel }).disabled).toBe(true);
  expect((second as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "ยกเลิกรายงาน" }).disabled).toBe(
    true,
  );
  expect(fetch.mock.calls.filter(([url]) => url === path)).toHaveLength(1);
  expect(fetch).toHaveBeenCalledWith(path, expect.objectContaining({ method: "POST", body: "{}" }));
  copying.resolve(Response.json(duplicatedDraft, { status: 201 }));
  await waitFor(() =>
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/reports/new?draftId=new-draft-id"),
  );
  expect(mocks.success).toHaveBeenCalledWith("คัดลอกข้อมูลและรูปภาพเป็นฉบับร่างใหม่แล้ว");
  listView.unmount();

  open(<CreateReportScreen draftId={duplicatedDraft.id} />);
  expect(await screen.findByDisplayValue(duplicatedDraft.title)).toBeTruthy();
  expect(screen.getByDisplayValue(duplicatedDraft.description)).toBeTruthy();
  expect(screen.getByText("หมายเหตุสถานที่เดิมที่บันทึกไว้: หน้าลิฟต์")).toBeTruthy();
  expect(screen.getByRole("img", { name: copiedImage.fileName }).getAttribute("src")).toBe(
    copiedImage.previewUrl,
  );
  fireEvent.click(screen.getByRole("button", { name: "ลบรูปภาพที่ 1" }));
  fireEvent.click(screen.getByRole("button", { name: "บันทึกฉบับร่าง" }));
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledTimes(1));
});

it.each([
  [404, "NOT_FOUND", "ไม่พบรายงานนี้ กรุณาตรวจสอบรายการรายงานของฉัน"],
  [409, "TRANSITION_FORBIDDEN", "สถานะรายงานเปลี่ยนแล้ว กรุณาตรวจสอบสถานะล่าสุดในรายงานของฉัน"],
  [503, "SERVICE_UNAVAILABLE", "ไม่สามารถดำเนินการกับรายงานได้ กรุณาลองอีกครั้ง"],
])("shows an inline duplicate error for HTTP %s", async (status, code, message) => {
  installFetch((path) =>
    path.endsWith("/duplicate-draft")
      ? Response.json({ error: { code } }, { status })
      : list([cancelledSource]),
  );
  open(<MyReportsScreen />);
  fireEvent.click(await screen.findByRole("button", { name: duplicateLabel }));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: duplicateLabel }).disabled).toBe(
    false,
  );
  expect(mocks.push).not.toHaveBeenCalled();
});

it("disables duplication during cancellation and the resulting list refresh", async () => {
  const cancelling = Promise.withResolvers<Response>();
  const refreshing = Promise.withResolvers<Response>();
  let requests = 0;
  installFetch((path) => {
    if (path.endsWith("/cancel")) return cancelling.promise;
    return requests++ === 0 ? list([cancelledSource, pending]) : refreshing.promise;
  });
  open(<MyReportsScreen />);
  fireEvent.click(await screen.findByRole("button", { name: "ยกเลิกรายงาน" }));
  fireEvent.click(await screen.findByRole("button", { name: "ยืนยันยกเลิกรายงาน" }));
  expect(screen.getByRole<HTMLButtonElement>("button", { name: duplicateLabel }).disabled).toBe(
    true,
  );
  cancelling.resolve(Response.json(cancelledSource));
  await screen.findByText("กำลังอัปเดตรายงาน…");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: duplicateLabel }).disabled).toBe(
    true,
  );
  refreshing.resolve(list([cancelledSource]));
  await waitFor(() => {
    expect(screen.getByRole<HTMLButtonElement>("button", { name: duplicateLabel }).disabled).toBe(
      false,
    );
  });
});

it("integrates campus in My Reports filters and clears it", async () => {
  const fetch = installFetch(() => list([]), ["REPORTER"], [bangkhen, sriracha]);
  open(<MyReportsScreen />);
  const bar = within(await screen.findByRole("region", { name: "ตัวกรองค้นหารายงาน" }));
  await selectOption(await bar.findByRole("combobox", { name: "วิทยาเขต" }), sriracha.nameTh);
  await waitFor(() => expect(fetch.mock.calls.at(-1)?.[0]).toContain("campusId=src"));
  fireEvent.click(bar.getByRole("button", { name: "ล้างตัวกรอง" }));
  await waitFor(() => expect(fetch.mock.calls.at(-1)?.[0]).not.toContain("campusId"));
});
